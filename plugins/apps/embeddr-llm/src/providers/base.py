"""
Base provider types and protocol for LLM providers.

All providers must implement the LLMProvider protocol.
"""

from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Literal

logger = logging.getLogger("embeddr.plugins.llm.providers")


class LLMGenerationCancelled(RuntimeError):
    """Raised when an in-flight generation is cancelled by the user."""


@dataclass
class LLMProviderConfig:
    """Configuration for a single LLM provider."""

    id: str
    """Unique slug identifier, e.g. 'lm-studio', 'openrouter', 'openai'."""

    name: str
    """Human-readable display name."""

    kind: str = "openai_compat"
    """Provider type. Currently: 'openai_compat'. Future: 'anthropic', 'ollama_native'."""

    base_url: str = ""
    """API base URL, e.g. 'http://localhost:1234/v1' or 'https://openrouter.ai/api/v1'."""

    api_key: str = ""
    """API key. Empty string for local providers that don't require auth."""

    default_model: str = ""
    """Default model ID for this provider."""

    enabled: bool = True
    """Whether this provider is available for use."""

    supports_tools: bool = True
    """Whether this provider supports function/tool calling."""

    supports_streaming: bool = False
    """Whether this provider supports streaming responses."""

    max_context_tokens: int = 0
    """Max context window size. 0 = unknown/use model default."""

    extra_headers: Dict[str, str] = field(default_factory=dict)
    """Additional HTTP headers (e.g. OpenRouter requires HTTP-Referer)."""

    extra_params: Dict[str, Any] = field(default_factory=dict)
    """Additional provider-specific parameters passed to API calls."""

    def to_dict(self) -> Dict[str, Any]:
        """Serialize to dict, safe for JSON storage."""
        return {
            "id": self.id,
            "name": self.name,
            "kind": self.kind,
            "base_url": self.base_url,
            "api_key": self.api_key,
            "default_model": self.default_model,
            "enabled": self.enabled,
            "supports_tools": self.supports_tools,
            "supports_streaming": self.supports_streaming,
            "max_context_tokens": self.max_context_tokens,
            "extra_headers": self.extra_headers,
            "extra_params": self.extra_params,
        }

    def to_safe_dict(self) -> Dict[str, Any]:
        """Serialize with API key redacted."""
        d = self.to_dict()
        if d.get("api_key"):
            d["api_key"] = "***"
        return d

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "LLMProviderConfig":
        """Deserialize from dict."""
        return cls(
            id=data.get("id", ""),
            name=data.get("name", ""),
            kind=data.get("kind", "openai_compat"),
            base_url=data.get("base_url", ""),
            api_key=data.get("api_key", ""),
            default_model=data.get("default_model", ""),
            enabled=data.get("enabled", True),
            supports_tools=data.get("supports_tools", True),
            supports_streaming=data.get("supports_streaming", False),
            max_context_tokens=data.get("max_context_tokens", 0),
            extra_headers=data.get("extra_headers", {}),
            extra_params=data.get("extra_params", {}),
        )


@dataclass
class ChatMessage:
    """A single message in a chat conversation."""

    role: Literal["system", "user", "assistant", "tool"]
    content: Optional[str] = None
    name: Optional[str] = None
    tool_calls: Optional[List[Dict[str, Any]]] = None
    tool_call_id: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        d: Dict[str, Any] = {"role": self.role}
        if self.content is not None:
            d["content"] = self.content
        if self.name is not None:
            d["name"] = self.name
        if self.tool_calls is not None:
            d["tool_calls"] = self.tool_calls
        if self.tool_call_id is not None:
            d["tool_call_id"] = self.tool_call_id
        return d


@dataclass
class ToolDefinition:
    """An OpenAI-compatible tool/function definition."""

    name: str
    description: str
    parameters: Dict[str, Any]

    def to_openai_tool(self) -> Dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }


@dataclass
class ChatStreamDelta:
    """Incremental streamed chat output."""

    content_delta: str = ""
    content: str = ""
    thought_delta: str = ""
    thought: str = ""
    tool_calls: Optional[List[Dict[str, Any]]] = None
    ready_tool_calls: Optional[List[Dict[str, Any]]] = None
    finish_reason: Optional[str] = None
    model: Optional[str] = None
    usage: Optional[Dict[str, int]] = None


@dataclass
class ChatResponse:
    """Response from a chat completion."""

    content: Optional[str] = None
    thought: Optional[str] = None
    tool_calls: Optional[List[Dict[str, Any]]] = None
    finish_reason: Optional[str] = None
    model: Optional[str] = None
    usage: Optional[Dict[str, int]] = None
    raw: Optional[Any] = None

    @property
    def has_tool_calls(self) -> bool:
        return bool(self.tool_calls)


class LLMProvider(ABC):
    """
    Abstract base class for LLM providers.

    All providers must implement chat() and list_models().
    """

    def __init__(self, config: LLMProviderConfig):
        self.config = config

    @property
    def id(self) -> str:
        return self.config.id

    @property
    def name(self) -> str:
        return self.config.name

    @property
    def supports_tools(self) -> bool:
        return self.config.supports_tools

    @abstractmethod
    def chat(
        self,
        messages: List[Dict[str, Any]],
        model: Optional[str] = None,
        tools: Optional[List[Dict[str, Any]]] = None,
        temperature: float = 0.7,
        max_tokens: int = 4096,
        stream_handler: Optional[Callable[[Dict[str, Any]], None]] = None,
        cancel_checker: Optional[Callable[[], bool]] = None,
        **kwargs: Any,
    ) -> ChatResponse:
        """
        Send a chat completion request.

        Args:
            messages: List of message dicts (OpenAI format).
            model: Model ID. Uses provider default if None.
            tools: OpenAI-format tool definitions.
            temperature: Sampling temperature.
            max_tokens: Max tokens in response.
            stream_handler: Optional callback for incremental streamed deltas.
            cancel_checker: Optional callback that returns True when the
                current generation should stop early.

        Returns:
            ChatResponse with content and/or tool calls.
        """
        ...

    @abstractmethod
    def list_models(self) -> List[Dict[str, Any]]:
        """
        List available models from this provider.

        Returns:
            List of model info dicts with at least 'id' field.
        """
        ...

    def health_check(self) -> bool:
        """
        Quick connectivity/health check.

        Returns:
            True if provider is reachable and working.
        """
        try:
            models = self.list_models()
            return len(models) > 0
        except Exception:
            return False
