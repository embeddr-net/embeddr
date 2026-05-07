"""
OpenAI-compatible provider implementation.

Covers: OpenAI, LM Studio, OpenRouter, Ollama (OpenAI compat mode),
vLLM, text-generation-webui, LocalAI, and any other OpenAI API-compatible server.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional

from .base import (
    LLMGenerationCancelled,
    LLMProvider,
    LLMProviderConfig,
    ChatResponse,
    ChatStreamDelta,
)
from .tool_call_extraction import (
    extract_reasoning,
    parse_inline_tool_calls,
    strip_inline_tool_calls,
)

logger = logging.getLogger("embeddr.plugins.llm.providers.openai_compat")
INVALID_N_KEEP_RE = re.compile(
    r"n_keep\s*\((?P<n_keep>\d+)\)\s*>=\s*n_ctx\s*\((?P<n_ctx>\d+)\)",
    re.IGNORECASE,
)

def _build_strict_mode_tool_hint(tools: List[Dict[str, Any]]) -> str:
    """Render a text description of available tools for strict-template models.

    Models like Gemma can't receive the OpenAI `tools` request field — their
    chat templates don't carry it. Instead we describe the tools as text and
    instruct the model to emit `<tool_call>` blocks, which the response
    parser will scrape back into canonical tool calls.
    """
    if not tools:
        return ""

    lines: List[str] = [
        "You have access to the following tools. When you need to call one, "
        "emit a single fenced block exactly like this and nothing else on "
        "the line:",
        "<tool_call>{\"name\": \"<tool_name>\", \"arguments\": {<json-args>}}</tool_call>",
        "",
        "If no tool is needed, reply normally. Available tools:",
    ]
    for tool in tools:
        if not isinstance(tool, dict):
            continue
        fn = tool.get("function") if isinstance(tool.get("function"), dict) else tool
        name = str(fn.get("name") or "").strip()
        if not name:
            continue
        desc = str(fn.get("description") or "").strip()
        params = fn.get("parameters")
        try:
            params_str = json.dumps(params) if params else "{}"
        except (TypeError, ValueError):
            params_str = "{}"
        lines.append(f"- {name}: {desc or '(no description)'}")
        lines.append(f"  parameters: {params_str}")
    return "\n".join(lines)


try:
    from openai import OpenAI
except ImportError:
    OpenAI = None  # type: ignore


class OpenAICompatProvider(LLMProvider):
    """
    Provider for any OpenAI-compatible API endpoint.

    This covers the vast majority of LLM providers since most expose
    an OpenAI-compatible chat completions endpoint.
    """

    def __init__(self, config: LLMProviderConfig):
        super().__init__(config)
        self._client: Optional[Any] = None

    @staticmethod
    def _is_strict_template_mode(
        effective_model: str,
        extra_params: Optional[Dict[str, Any]],
    ) -> bool:
        """Opt-in only. Modern runtimes (LM Studio, Ollama, vLLM) apply the
        correct chat template server-side for Gemma 3+, Qwen, etc. Blindly
        forcing strict mode based on the model name strips tools from the
        request and breaks tool calling on models that actually support it.
        Users with legacy templates can still opt in via
        ``extra_params.strict_alternating_roles``.
        """
        params = extra_params or {}
        raw = params.get("strict_alternating_roles")
        if isinstance(raw, bool):
            return raw
        if isinstance(raw, str):
            return raw.strip().lower() in {"1", "true", "yes", "on", "y"}
        return False

    @staticmethod
    def _normalize_strict_messages(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """
        Normalize messages for strict chat templates (e.g., some Gemma templates).

        Rules:
        - Collapse system messages into first user message
        - Drop tool/tool_calls roles from request history
        - Keep only user/assistant roles
        - Merge consecutive same-role messages
        - Ensure first role is user
        """
        system_chunks: List[str] = []
        linear: List[Dict[str, str]] = []

        for msg in messages:
            role = str(msg.get("role") or "").strip().lower()
            content = str(msg.get("content") or "").strip()

            if role == "system":
                if content:
                    system_chunks.append(content)
                continue

            if role not in {"user", "assistant"}:
                continue

            if not content and role == "assistant":
                # Avoid empty assistant messages that can break templates.
                continue

            if linear and linear[-1]["role"] == role:
                prev = linear[-1].get("content", "")
                linear[-1]["content"] = "\n".join(
                    [c for c in [prev, content] if c]
                ).strip()
                continue

            linear.append({"role": role, "content": content})

        if not linear:
            # Preserve system instruction as a user message if needed.
            merged_system = "\n\n".join(
                [s for s in system_chunks if s]).strip()
            if merged_system:
                return [{"role": "user", "content": merged_system}]
            return []

        # Ensure first message is user
        if linear[0]["role"] != "user":
            linear[0]["role"] = "user"

        # Fold system chunks into first user message
        if system_chunks:
            sys_text = "\n\n".join([s for s in system_chunks if s]).strip()
            if sys_text:
                first = linear[0].get("content", "")
                linear[0]["content"] = "\n\n".join(
                    [c for c in [sys_text, first] if c]
                ).strip()

        return linear

    @staticmethod
    def _coerce_int(value: Any) -> Optional[int]:
        if isinstance(value, bool):
            return int(value)
        if isinstance(value, int):
            return value
        if isinstance(value, float) and value.is_integer():
            return int(value)
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return None
            try:
                return int(raw)
            except ValueError:
                return None
        return None

    @classmethod
    def _extract_invalid_n_keep_limits(
        cls,
        error: Exception,
    ) -> Optional[Dict[str, int]]:
        match = INVALID_N_KEEP_RE.search(str(error))
        if not match:
            return None
        n_keep = cls._coerce_int(match.group("n_keep"))
        n_ctx = cls._coerce_int(match.group("n_ctx"))
        if n_keep is None or n_ctx is None or n_ctx <= 0:
            return None
        return {"n_keep": n_keep, "n_ctx": n_ctx}

    def _resolve_context_limit(self, request_kwargs: Dict[str, Any]) -> Optional[int]:
        for key in ("n_ctx", "num_ctx", "context_window"):
            value = self._coerce_int(request_kwargs.get(key))
            if value is not None and value > 0:
                return value

        configured = self._coerce_int(self.config.max_context_tokens)
        if configured is not None and configured > 0:
            return configured
        return None

    def _sanitize_request_kwargs(self, request_kwargs: Dict[str, Any]) -> Dict[str, Any]:
        sanitized = dict(request_kwargs)
        n_keep = self._coerce_int(sanitized.get("n_keep"))
        context_limit = self._resolve_context_limit(sanitized)

        if (
            n_keep is not None
            and n_keep >= 0
            and context_limit is not None
            and n_keep >= context_limit
        ):
            sanitized.pop("n_keep", None)
            logger.warning(
                "Dropping invalid n_keep=%s for provider %s because it exceeds context_limit=%s",
                n_keep,
                self.config.id,
                context_limit,
            )

        return sanitized

    @staticmethod
    def _to_dict(value: Any) -> Dict[str, Any]:
        if value is None:
            return {}
        if isinstance(value, dict):
            return value

        to_dict = getattr(value, "to_dict", None)
        if callable(to_dict):
            try:
                raw = to_dict()
            except TypeError:
                raw = None
            if isinstance(raw, dict):
                return raw

        model_dump = getattr(value, "model_dump", None)
        if callable(model_dump):
            try:
                raw = model_dump(
                    by_alias=True,
                    exclude_unset=False,
                    exclude_none=False,
                )
            except TypeError:
                raw = None
            if isinstance(raw, dict):
                return raw

        raw = getattr(value, "__dict__", None)
        return raw if isinstance(raw, dict) else {}

    @classmethod
    def _coerce_text(cls, value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, str):
            return value
        if isinstance(value, (int, float, bool)):
            return str(value)
        if isinstance(value, list):
            parts = [cls._coerce_text(item) for item in value]
            return "".join(part for part in parts if part)
        if isinstance(value, dict):
            for key in ("text", "content", "value", "delta"):
                if key in value:
                    text = cls._coerce_text(value.get(key))
                    if text:
                        return text
            return ""
        return str(value)

    @classmethod
    def _extract_content_text(cls, value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, str):
            return value

        raw = cls._to_dict(value)
        if raw:
            return cls._coerce_text(raw.get("content"))

        return cls._coerce_text(getattr(value, "content", None))

    @classmethod
    def _extract_reasoning_text(cls, value: Any) -> str:
        raw = cls._to_dict(value)
        if not raw:
            raw = {
                "reasoning_content": getattr(value, "reasoning_content", None),
                "reasoning": getattr(value, "reasoning", None),
                "thinking": getattr(value, "thinking", None),
            }

        for key in ("reasoning_content", "reasoning", "thinking"):
            text = cls._coerce_text(raw.get(key))
            if text:
                return text

        return ""

    @classmethod
    def _parse_tool_calls(cls, tool_calls: Any) -> Optional[List[Dict[str, Any]]]:
        if not tool_calls:
            return None

        parsed: List[Dict[str, Any]] = []
        for tool_call in tool_calls:
            raw = cls._to_dict(tool_call)
            fn = cls._to_dict(raw.get("function"))
            fn_name = str(fn.get("name") or "").strip()
            if not fn_name:
                continue
            raw_args = fn.get("arguments")
            fn_args = (
                raw_args
                if isinstance(raw_args, str) and raw_args.strip()
                else "{}"
            )
            parsed.append({
                "id": raw.get("id"),
                "type": raw.get("type") or "function",
                "function": {
                    "name": fn_name,
                    "arguments": fn_args,
                },
            })

        return parsed or None

    @classmethod
    def _merge_stream_tool_calls(
        cls,
        aggregate: Dict[int, Dict[str, Any]],
        delta_tool_calls: Any,
    ) -> None:
        if not delta_tool_calls:
            return

        for tool_call in delta_tool_calls:
            raw = cls._to_dict(tool_call)
            index = cls._coerce_int(raw.get("index")) or 0
            existing = aggregate.setdefault(
                index,
                {
                    "id": "",
                    "type": "function",
                    "function": {"name": "", "arguments": ""},
                },
            )

            if raw.get("id"):
                existing["id"] = raw["id"]
            if raw.get("type"):
                existing["type"] = raw["type"]

            fn = cls._to_dict(raw.get("function"))
            incoming_name = cls._coerce_text(fn.get("name"))
            if incoming_name:
                current_name = str(existing["function"].get("name") or "")
                if not current_name:
                    existing["function"]["name"] = incoming_name
                elif current_name != incoming_name and not current_name.endswith(incoming_name):
                    existing["function"]["name"] = f"{current_name}{incoming_name}"

            incoming_args = cls._coerce_text(fn.get("arguments"))
            if incoming_args:
                current_args = str(existing["function"].get("arguments") or "")
                if not current_args:
                    existing["function"]["arguments"] = incoming_args
                elif not current_args.endswith(incoming_args):
                    existing["function"]["arguments"] = f"{current_args}{incoming_args}"

    @classmethod
    def _finalize_stream_tool_calls(
        cls,
        aggregate: Dict[int, Dict[str, Any]],
    ) -> Optional[List[Dict[str, Any]]]:
        finalized: List[Dict[str, Any]] = []
        for index in sorted(aggregate.keys()):
            tool_call = aggregate[index]
            fn = cls._to_dict(tool_call.get("function"))
            fn_name = str(fn.get("name") or "").strip()
            if not fn_name:
                continue
            fn_args = cls._coerce_text(fn.get("arguments")) or "{}"
            finalized.append({
                "id": tool_call.get("id") or None,
                "type": tool_call.get("type") or "function",
                "function": {
                    "name": fn_name,
                    "arguments": fn_args,
                },
            })
        return finalized or None

    @classmethod
    def _collect_ready_stream_tool_calls(
        cls,
        aggregate: Dict[int, Dict[str, Any]],
        emitted_indexes: set[int],
        *,
        finished: bool,
    ) -> Optional[List[Dict[str, Any]]]:
        if not aggregate:
            return None

        ready: List[Dict[str, Any]] = []
        highest_index = max(aggregate.keys()) if aggregate else -1
        for index in sorted(aggregate.keys()):
            if index in emitted_indexes:
                continue
            if not finished and index >= highest_index:
                continue

            finalized = cls._finalize_stream_tool_calls({index: aggregate[index]}) or []
            if not finalized:
                continue
            candidate = finalized[0]
            raw_args = str(candidate.get("function", {}).get("arguments") or "{}")
            try:
                parsed_args = json.loads(raw_args)
            except Exception:
                continue
            if not isinstance(parsed_args, dict):
                continue

            emitted_indexes.add(index)
            ready.append(candidate)

        return ready or None

    @staticmethod
    def _parse_usage(usage_obj: Any) -> Optional[Dict[str, int]]:
        if not usage_obj:
            return None

        prompt_tokens = getattr(usage_obj, "prompt_tokens", None)
        completion_tokens = getattr(usage_obj, "completion_tokens", None)
        total_tokens = getattr(usage_obj, "total_tokens", None)
        if prompt_tokens is None and isinstance(usage_obj, dict):
            prompt_tokens = usage_obj.get("prompt_tokens")
            completion_tokens = usage_obj.get("completion_tokens")
            total_tokens = usage_obj.get("total_tokens")

        usage: Dict[str, int] = {}
        if isinstance(prompt_tokens, int):
            usage["prompt_tokens"] = prompt_tokens
        if isinstance(completion_tokens, int):
            usage["completion_tokens"] = completion_tokens
        if isinstance(total_tokens, int):
            usage["total_tokens"] = total_tokens
        return usage or None

    def _maybe_retry_without_n_keep(
        self,
        client: Any,
        request_kwargs: Dict[str, Any],
        error: Exception,
    ) -> Optional[Any]:
        limits = self._extract_invalid_n_keep_limits(error)
        if not limits or "n_keep" not in request_kwargs:
            return None

        retry_kwargs = dict(request_kwargs)
        retry_kwargs.pop("n_keep", None)

        logger.warning(
            "Retrying provider %s chat request without n_keep after backend rejected n_keep=%s for n_ctx=%s",
            self.config.id,
            limits["n_keep"],
            limits["n_ctx"],
        )
        return client.chat.completions.create(**retry_kwargs)

    def _get_client(self) -> Any:
        """Lazily create and cache the OpenAI client."""
        if self._client is not None:
            return self._client

        if OpenAI is None:
            raise ImportError(
                "openai package is required for OpenAI-compatible providers. "
                "Install with: pip install openai"
            )

        kwargs: Dict[str, Any] = {
            "base_url": (self.config.base_url or "").strip() or None,
            "api_key": self.config.api_key or "not-needed",
        }

        # Apply extra headers if configured (e.g. OpenRouter site headers)
        if self.config.extra_headers:
            kwargs["default_headers"] = self.config.extra_headers

        self._client = OpenAI(**kwargs)
        return self._client

    def chat(
        self,
        messages: List[Dict[str, Any]],
        model: Optional[str] = None,
        tools: Optional[List[Dict[str, Any]]] = None,
        temperature: float = 0.7,
        max_tokens: int = 4096,
        stream_handler: Optional[Any] = None,
        cancel_checker: Optional[Any] = None,
        **kwargs: Any,
    ) -> ChatResponse:
        """Send a chat completion request via OpenAI-compatible API."""
        if cancel_checker and cancel_checker():
            raise LLMGenerationCancelled("Stopped by user.")

        client = self._get_client()
        effective_model = model or self.config.default_model or "default"
        use_streaming = bool(kwargs.pop("stream", False))

        strict_mode = self._is_strict_template_mode(
            effective_model,
            self.config.extra_params,
        )
        request_messages = (
            self._normalize_strict_messages(messages)
            if strict_mode
            else messages
        )

        # In strict mode the OpenAI `tools` field is dropped (Gemma and
        # similar chat templates don't grok it). But the model can still
        # perform tool use if we teach it the schema inline and instruct
        # it to emit `<tool_call>` blocks — the response parser has a
        # fallback that scrapes those blocks into canonical tool calls.
        if strict_mode and tools and self.config.supports_tools and request_messages:
            hint = _build_strict_mode_tool_hint(tools)
            if hint:
                first = request_messages[0]
                if first.get("role") == "user":
                    first_content = str(first.get("content") or "")
                    request_messages = [
                        {
                            "role": "user",
                            "content": (hint + "\n\n" + first_content).strip(),
                        },
                        *request_messages[1:],
                    ]

        request_kwargs: Dict[str, Any] = {
            "model": effective_model,
            "messages": request_messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }

        # Only pass tools if provider supports them and tools are provided
        if tools and self.config.supports_tools and not strict_mode:
            request_kwargs["tools"] = tools

        # Merge any extra params from config
        if self.config.extra_params:
            request_kwargs.update(self.config.extra_params)

        # Merge any call-specific kwargs
        request_kwargs.update(kwargs)
        if use_streaming:
            request_kwargs["stream"] = True
        request_kwargs = self._sanitize_request_kwargs(request_kwargs)

        logger.debug(
            "Chat request to %s model=%s messages=%d tools=%d strict_mode=%s",
            self.config.base_url,
            effective_model,
            len(request_messages),
            len(tools) if tools else 0,
            strict_mode,
        )

        try:
            response = client.chat.completions.create(**request_kwargs)
        except Exception as e:
            try:
                retry_response = self._maybe_retry_without_n_keep(
                    client,
                    request_kwargs,
                    e,
                )
            except Exception as retry_error:
                logger.error(
                    "Chat request failed for provider %s after removing invalid n_keep: %s",
                    self.config.id,
                    str(retry_error),
                )
                raise retry_error

            if retry_response is not None:
                response = retry_response
            else:
                logger.error(
                    "Chat request failed for provider %s: %s",
                    self.config.id,
                    str(e),
                )
                raise

        if use_streaming:
            content_parts: List[str] = []
            thought_parts: List[str] = []
            tool_call_state: Dict[int, Dict[str, Any]] = {}
            emitted_ready_tool_indexes: set[int] = set()
            finish_reason: Optional[str] = None
            usage: Optional[Dict[str, int]] = None
            response_model: Optional[str] = None

            for chunk in response:
                if cancel_checker and cancel_checker():
                    try:
                        close = getattr(response, "close", None)
                        if callable(close):
                            close()
                    except Exception:
                        logger.debug("Failed to close streaming response on cancel", exc_info=True)
                    raise LLMGenerationCancelled("Stopped by user.")

                response_model = getattr(chunk, "model", None) or response_model
                chunk_usage = self._parse_usage(getattr(chunk, "usage", None))
                if chunk_usage:
                    usage = chunk_usage

                if not getattr(chunk, "choices", None):
                    continue

                for choice in chunk.choices:
                    delta = getattr(choice, "delta", None)
                    if delta is None:
                        continue

                    content_delta = self._extract_content_text(delta)
                    thought_delta = self._extract_reasoning_text(delta)
                    if content_delta:
                        content_parts.append(content_delta)
                    if thought_delta:
                        thought_parts.append(thought_delta)

                    self._merge_stream_tool_calls(
                        tool_call_state,
                        getattr(delta, "tool_calls", None),
                    )
                    if getattr(choice, "finish_reason", None):
                        finish_reason = choice.finish_reason

                    ready_tool_calls = self._collect_ready_stream_tool_calls(
                        tool_call_state,
                        emitted_ready_tool_indexes,
                        finished=bool(getattr(choice, "finish_reason", None)),
                    )

                    if stream_handler and (
                        content_delta
                        or thought_delta
                        or getattr(delta, "tool_calls", None)
                        or getattr(choice, "finish_reason", None)
                        or ready_tool_calls
                    ):
                        stream_handler(
                            ChatStreamDelta(
                                content_delta=content_delta,
                                content="".join(content_parts),
                                thought_delta=thought_delta,
                                thought="".join(thought_parts),
                                tool_calls=self._finalize_stream_tool_calls(
                                    tool_call_state,
                                ),
                                ready_tool_calls=ready_tool_calls,
                                finish_reason=getattr(choice, "finish_reason", None),
                                model=response_model or effective_model,
                                usage=usage,
                            ).__dict__
                        )

            streamed_content = "".join(content_parts)
            structured_tool_calls = self._finalize_stream_tool_calls(tool_call_state)

            # Same inline fallback as non-streaming — Gemma-style models
            # may emit tool calls as text inside the streamed content
            # rather than on the structured tool_calls field.
            final_tool_calls = structured_tool_calls
            final_content = streamed_content
            if not structured_tool_calls:
                inline = parse_inline_tool_calls(streamed_content)
                if inline:
                    final_tool_calls = inline
                    final_content = strip_inline_tool_calls(streamed_content)

            # Pull Gemma 4 <|channel>thought blocks out of visible content
            streamed_thought = "".join(thought_parts) or None
            channel_thought = None
            if "<|channel>" in final_content:
                final_content, channel_thought = extract_reasoning(final_content)

            return ChatResponse(
                content=final_content,
                thought=streamed_thought or channel_thought,
                tool_calls=final_tool_calls,
                finish_reason=finish_reason,
                model=response_model or effective_model,
                usage=usage,
                raw=response,
            )

        # Parse response
        choice = response.choices[0] if response.choices else None
        if not choice:
            return ChatResponse(content="", finish_reason="error", raw=response)

        message = choice.message
        tool_calls = self._parse_tool_calls(getattr(message, "tool_calls", None))
        usage = self._parse_usage(getattr(response, "usage", None))

        content_text = self._extract_content_text(message)
        structured_thought = self._extract_reasoning_text(message) or None

        # Fallback: models like Gemma that aren't wired to the OpenAI
        # tool_calls field often emit tool invocations inline as JSON (or
        # native tokens like <|tool_call>call:name{...}<tool_call|>). Scrape
        # them so downstream tool execution still works, and remove the
        # scraped blocks from the visible message so users don't see raw
        # tokens in the chat.
        if not tool_calls:
            inline = parse_inline_tool_calls(content_text)
            if inline:
                tool_calls = inline
                content_text = strip_inline_tool_calls(content_text)

        # Gemma 4 reasoning channel: <|channel>thought ... <channel|>
        # Pull this out of content and surface it as the `thought` field
        # (same slot structured providers use for chain-of-thought).
        inline_thought = None
        if "<|channel>" in content_text:
            content_text, inline_thought = extract_reasoning(content_text)

        return ChatResponse(
            content=content_text,
            thought=structured_thought or inline_thought,
            tool_calls=tool_calls,
            finish_reason=choice.finish_reason,
            model=response.model,
            usage=usage,
            raw=response,
        )

    def list_models(self) -> List[Dict[str, Any]]:
        """List models from the OpenAI-compatible endpoint."""
        try:
            client = self._get_client()
            response = client.models.list()
            models = []
            for m in response.data:
                models.append({
                    "id": m.id,
                    "object": "model",
                    "owned_by": getattr(m, "owned_by", "unknown"),
                    "provider_id": self.config.id,
                    "provider_name": self.config.name,
                })
            return models
        except Exception as e:
            # Some providers (e.g. OpenRouter) return model data that the
            # openai SDK's Pydantic models can't parse.  Fall back to a raw
            # HTTP GET so we still surface the model list.
            logger.debug(
                "SDK model listing failed for %s (%s), trying raw HTTP fallback",
                self.config.id, e,
            )
            try:
                return self._list_models_raw()
            except Exception as e2:
                logger.warning(
                    "Failed to list models for provider %s: %s",
                    self.config.id, e2,
                )
                return []

    def _list_models_raw(self) -> List[Dict[str, Any]]:
        """Raw HTTP fallback for listing models when the SDK parser fails."""
        import httpx

        base = (self.config.base_url or "").rstrip("/ ")
        url = f"{base}/models"
        headers: Dict[str, str] = {"Accept": "application/json"}
        if self.config.api_key:
            headers["Authorization"] = f"Bearer {self.config.api_key}"
        if self.config.extra_headers:
            headers.update(self.config.extra_headers)

        resp = httpx.get(url, headers=headers, timeout=15.0)
        resp.raise_for_status()
        body = resp.json()

        models = []
        for m in body.get("data", []):
            model_id = m.get("id") or m.get("name") or ""
            if not model_id:
                continue
            models.append({
                "id": model_id,
                "object": "model",
                "owned_by": m.get("owned_by", "unknown"),
                "provider_id": self.config.id,
                "provider_name": self.config.name,
            })
        return models

    def health_check(self) -> bool:
        """Check if the provider endpoint is reachable."""
        try:
            client = self._get_client()
            client.models.list()
            return True
        except Exception as e:
            logger.debug("Health check failed for %s: %s", self.config.id, e)
            return False
