"""Shared helpers for extracting and normalizing tool calls from model output.

Providers that speak OpenAI-compatible JSON put tool calls on a structured
field (``message.tool_calls``). Smaller / open-source models — Gemma and
friends — commonly emit tool calls inline in the ``content`` stream as JSON
wrapped in marker tags or fenced code blocks. This module implements a
tolerant, provider-agnostic scraper and a helper to strip the emitted text
from the visible content once parsed.

Recognized formats (in order of specificity):

1. ``<tool_call>{ ... }</tool_call>``
2. ``<|tool_call|>{ ... }`` (and ``<|tool_call|>\\n{...}``)
3. ``` ```tool_code ... ``` ``` — Gemma 3's canonical tool fence
4. ``` ```json { ... "name": ..., "arguments": ... } ``` ```

Each extracted JSON blob must at minimum contain a ``name`` field and an
``arguments`` field (either a dict or a JSON string). We normalize everything
into the canonical OpenAI shape::

    {
        "id": "call_xxxx",
        "type": "function",
        "function": {"name": "<tool>", "arguments": "<json-string>"},
    }
"""
from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

# Markers that introduce a tool-call JSON object. For each marker we locate
# the JSON by walking forward and balancing braces rather than relying on
# regex — the lazy `{.*?}` trick gets confused by nested objects (e.g.
# empty `arguments: {}` inside a larger object).
_CALL_MARKERS: list[str] = [
    "<tool_call>",
    "<|tool_call|>",
    "```tool_code",
]

# Gemma 4 structured-call syntax: <|tool_call>call:name{args}<tool_call|>
# where string values are wrapped in <|"|> markers. We match everything up
# to the closing <tool_call|> tag (non-greedy), then split name / args
# manually — args may contain literal `<` inside <|"|> string delimiters,
# which a stricter regex would choke on.
_GEMMA4_CALL_RE = re.compile(
    r"<\|tool_call>(?P<body>.*?)<tool_call\|>",
    re.DOTALL,
)
_GEMMA4_NAME_RE = re.compile(
    r"^\s*call:(?P<name>[A-Za-z_][A-Za-z0-9_\-.]*)\s*\{(?P<args>.*)\}\s*$",
    re.DOTALL,
)
_GEMMA4_STRING_RE = re.compile(r"<\|\"\|>(?P<val>.*?)<\|\"\|>", re.DOTALL)

# Gemma 4 reasoning channel: <|channel>thought ... <channel|>
_GEMMA4_THOUGHT_RE = re.compile(
    r"<\|channel>\s*thought\s*(?P<thought>.*?)<channel\|>",
    re.DOTALL,
)


def _extract_balanced_json(text: str, start: int) -> Optional[tuple[int, int]]:
    """Return (start, end) indices of the first balanced JSON object at/after start."""
    i = text.find("{", start)
    if i < 0:
        return None
    depth = 0
    in_str = False
    esc = False
    for j in range(i, len(text)):
        ch = text[j]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return (i, j + 1)
    return None


def _find_spans(content: str) -> List[tuple[int, int, str]]:
    """Locate all tool-call JSON spans.

    Returns a list of (start, end, blob) tuples where [start:end] is the
    full span to strip (marker + JSON + optional closing tag/fence) and
    blob is the JSON payload ready for parsing.
    """
    spans: List[tuple[int, int, str]] = []

    # Marker-prefixed calls: scan for each marker, then walk braces to find JSON
    for marker in _CALL_MARKERS:
        idx = 0
        while True:
            at = content.find(marker, idx)
            if at < 0:
                break
            span = _extract_balanced_json(content, at + len(marker))
            if not span:
                idx = at + len(marker)
                continue
            json_start, json_end = span
            # Closing tag if present
            close_end = json_end
            if marker == "<tool_call>":
                tail = content.find("</tool_call>", json_end)
                if 0 <= tail < json_end + 16:
                    close_end = tail + len("</tool_call>")
            elif marker == "```tool_code":
                tail = content.find("```", json_end)
                if 0 <= tail < json_end + 16:
                    close_end = tail + len("```")
            spans.append((at, close_end, content[json_start:json_end]))
            idx = close_end

    # Generic ```json { ... "name" ... "arguments" ... } ``` fence
    for m in re.finditer(r"```json\s*", content):
        span = _extract_balanced_json(content, m.end())
        if not span:
            continue
        json_start, json_end = span
        blob = content[json_start:json_end]
        if '"name"' not in blob or ('"arguments"' not in blob and '"args"' not in blob):
            continue
        tail = content.find("```", json_end)
        close_end = tail + 3 if 0 <= tail < json_end + 16 else json_end
        spans.append((m.start(), close_end, blob))

    return spans


def _parse_gemma4_call(name: str, raw_args: str) -> Optional[Dict[str, Any]]:
    """Parse Gemma 4 ``param:<|"|>value<|"|>`` argument syntax into a dict.

    Supports string values (wrapped in ``<|"|>``) and bare literals
    (numbers, true/false/null). Returns a canonical OpenAI tool call.
    """
    args: Dict[str, Any] = {}
    parts = raw_args.split(",")
    for part in parts:
        if ":" not in part:
            continue
        key, _, value = part.partition(":")
        key = key.strip()
        value = value.strip()
        if not key:
            continue
        # String wrapped in <|"|>...<|"|>
        str_match = _GEMMA4_STRING_RE.match(value)
        if str_match:
            args[key] = str_match.group("val")
            continue
        # Bare literals
        if value in ("true", "false"):
            args[key] = value == "true"
        elif value == "null":
            args[key] = None
        else:
            try:
                args[key] = int(value) if "." not in value else float(value)
            except ValueError:
                args[key] = value  # fall back to raw string

    return {
        "id": f"call_{abs(hash(name + json.dumps(args, sort_keys=True))) % 100000:05d}",
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(args)},
    }


def parse_inline_tool_calls(content: str) -> Optional[List[Dict[str, Any]]]:
    """Scan ``content`` for inline tool calls. Returns None if none found."""
    if not content:
        return None

    seen: set[str] = set()
    calls: List[Dict[str, Any]] = []

    # Gemma 4 native token syntax (if it leaked through)
    for match in _GEMMA4_CALL_RE.finditer(content):
        key = match.group(0)
        if key in seen:
            continue
        seen.add(key)
        inner = _GEMMA4_NAME_RE.match(match.group("body"))
        if not inner:
            continue
        call = _parse_gemma4_call(inner.group("name"), inner.group("args"))
        if call:
            calls.append(call)

    # Generic JSON-wrapped shapes
    for _, _, blob in _find_spans(content):
        if blob in seen:
            continue
        seen.add(blob)
        try:
            data = json.loads(blob)
        except (json.JSONDecodeError, TypeError):
            continue
        call = _normalize_call(data)
        if call:
            calls.append(call)

    return calls or None


def extract_reasoning(content: str) -> tuple[str, Optional[str]]:
    """Pull Gemma 4 ``<|channel>thought ... <channel|>`` blocks out of content.

    Returns ``(visible_content, thought)``. Thought is None if no channel
    block was present. Content is returned with the channel block removed.
    """
    if not content:
        return content, None

    thoughts: List[str] = []

    def collect(m: re.Match) -> str:
        thoughts.append(m.group("thought").strip())
        return ""

    out = _GEMMA4_THOUGHT_RE.sub(collect, content).strip()
    thought = "\n\n".join([t for t in thoughts if t]) or None
    return out, thought


def strip_inline_tool_calls(content: str) -> str:
    """Remove matched tool-call markers/blocks from ``content``."""
    if not content:
        return content

    # Gemma 4 native syntax first
    out = _GEMMA4_CALL_RE.sub("", content)

    spans = _find_spans(out)
    if spans:
        # Remove from the end so earlier indices stay valid
        for start, end, _ in sorted(spans, key=lambda s: s[0], reverse=True):
            out = out[:start] + out[end:]
    return out.strip()


def _normalize_call(data: Any) -> Optional[Dict[str, Any]]:
    """Coerce an arbitrary dict-shape tool call into OpenAI canonical form."""
    if not isinstance(data, dict):
        return None

    # Unwrap nested shapes in order: function_call > function > flat
    if isinstance(data.get("function_call"), dict):
        inner = data["function_call"]
    elif isinstance(data.get("function"), dict):
        inner = data["function"]
    else:
        inner = data

    name = str(inner.get("name") or "").strip()
    # Different models use different argument keys
    args = (
        inner.get("arguments")
        if "arguments" in inner
        else inner.get("args")
        if "args" in inner
        else inner.get("parameters")
    )

    if not name:
        return None

    if isinstance(args, dict):
        args_str = json.dumps(args)
    elif isinstance(args, str) and args.strip():
        args_str = args
    else:
        args_str = "{}"

    # Prefer an upstream id if provided, otherwise synthesize a stable one
    call_id = str(data.get("id") or f"call_{abs(hash(name + args_str)) % 100000:05d}")

    return {
        "id": call_id,
        "type": "function",
        "function": {"name": name, "arguments": args_str},
    }
