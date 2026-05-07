"""Bidirectional UUID ↔ short-alias layer for LLM conversations.

Why: LLMs tokenize UUIDs into ~24 unpredictable tokens and frequently
mis-copy them across turns. This module sits between the tool layer and
the model, rewriting UUIDs as stable short aliases on the way IN (tool
results → context) and resolving aliases back to UUIDs on the way OUT
(model tool calls → tool execution).

Alias format: ``@N`` where N is an integer (``@1``, ``@2``, ...).
- Prefix is rare in tool-result payloads, easy to detect
- Usually 1-2 tokens on common tokenizers
- Survives JSON round-trips; no quoting surprises

Persistence: one map per conversation, stored on the chat artifact's
metadata as ``alias_map: {forward: {...}, reverse: {...}}``. Survives
server restarts and is stable across turns so ``@5`` on turn 10 means
the same thing as ``@5`` on turn 2.

Hallucination: if the model cites ``@999`` that was never assigned, we
leave it as-is. The tool call receives the literal string ``@999`` and
will fail with its own "not found" error, which gives the model a clear
signal to retry with a real alias.
"""
from __future__ import annotations

import re
from typing import Any, Dict, Optional

_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)
# Matches the explicit @[artifact:UUID] syntax used in user messages and
# system prompts. The entire pattern is replaced with the alias so the LLM
# (and stored messages) never contain the verbose wrapper.
_ARTIFACT_REF_RE = re.compile(
    r"@\[artifact:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]",
    re.IGNORECASE,
)
_ALIAS_RE = re.compile(r"@(\d+)\b")


class UUIDAliasMap:
    """Keeps a bidirectional UUID ↔ alias mapping for a conversation."""

    __slots__ = ("_forward", "_reverse", "_dirty")

    def __init__(
        self,
        *,
        forward: Optional[Dict[str, str]] = None,
        reverse: Optional[Dict[str, str]] = None,
    ) -> None:
        self._forward: Dict[str, str] = dict(forward or {})
        self._reverse: Dict[str, str] = dict(reverse or {})
        self._dirty = False

    @property
    def dirty(self) -> bool:
        """True if the map was mutated since the last to_dict()."""
        return self._dirty

    def alias_for(self, uuid_str: str) -> str:
        """Return the alias for a UUID, assigning a new one if unseen."""
        canonical = uuid_str.lower()
        existing = self._forward.get(canonical)
        if existing:
            return existing
        alias = f"@{len(self._forward) + 1}"
        self._forward[canonical] = alias
        self._reverse[alias] = canonical
        self._dirty = True
        return alias

    def resolve(self, alias: str) -> Optional[str]:
        """Return the UUID for an alias, or None if unknown."""
        return self._reverse.get(alias)

    def encode(self, value: Any) -> Any:
        """Recursively replace UUIDs with aliases in strings/dicts/lists."""
        if isinstance(value, str):
            # First strip @[artifact:UUID] wrappers — replace the entire
            # pattern (not just the inner UUID) with the alias so stored
            # messages are clean `@N` tokens.
            value = _ARTIFACT_REF_RE.sub(
                lambda m: self.alias_for(m.group(1)), value,
            )
            # Then handle remaining bare UUIDs.
            return _UUID_RE.sub(lambda m: self.alias_for(m.group(0)), value)
        if isinstance(value, dict):
            return {k: self.encode(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.encode(v) for v in value]
        if isinstance(value, tuple):
            return tuple(self.encode(v) for v in value)
        return value

    def decode(self, value: Any) -> Any:
        """Recursively replace known aliases with UUIDs."""
        if isinstance(value, str):
            def _sub(match: re.Match) -> str:
                hit = self.resolve(match.group(0))
                return hit if hit else match.group(0)
            return _ALIAS_RE.sub(_sub, value)
        if isinstance(value, dict):
            return {k: self.decode(v) for k, v in value.items()}
        if isinstance(value, list):
            return [self.decode(v) for v in value]
        if isinstance(value, tuple):
            return tuple(self.decode(v) for v in value)
        return value

    def to_dict(self) -> Dict[str, Any]:
        """Serialize to a JSON-safe dict. Clears dirty flag."""
        self._dirty = False
        return {
            "forward": dict(self._forward),
            "reverse": dict(self._reverse),
        }

    def stats(self) -> Dict[str, int]:
        """Small summary for diagnostic logging."""
        return {"size": len(self._forward)}

    @classmethod
    def from_dict(cls, data: Optional[Dict[str, Any]]) -> "UUIDAliasMap":
        if not isinstance(data, dict):
            return cls()
        return cls(
            forward=data.get("forward") or {},
            reverse=data.get("reverse") or {},
        )


# System prompt fragment the LLM sees once per conversation (via runtime
# prompt composer). Explains the alias scheme so the model knows it can
# reference ``@N`` style identifiers in tool arguments without quoting.
ALIAS_SYSTEM_HINT = (
    "IDs in tool results are presented as short aliases like `@1`, `@2`. "
    "Use those aliases verbatim when passing IDs back to tool calls — do "
    "not expand them. If an alias you've seen no longer resolves, call "
    "list_* or get_* again to refresh."
)
