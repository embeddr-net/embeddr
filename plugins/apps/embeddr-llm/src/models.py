from __future__ import annotations

from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


# ── Plugin config model ────────────────────────────────────────


class LLMProviderConfigModel(BaseModel):
    """Single provider entry within plugin config."""
    id: str = Field(..., description="Unique provider slug")
    name: str = Field(..., description="Display name")
    kind: str = Field("openai_compat", description="Provider type")
    base_url: str = Field("", description="API base URL")
    api_key: str = Field("", description="API key")
    default_model: str = Field("", description="Default model ID")
    enabled: bool = Field(True, description="Whether provider is active")
    supports_tools: bool = Field(True, description="Supports function calling")
    supports_streaming: bool = Field(False, description="Supports streaming")
    max_context_tokens: int = Field(0, description="Max context window")
    extra_headers: Dict[str, str] = Field(
        default_factory=dict, description="Additional HTTP headers")
    extra_params: Dict[str, Any] = Field(
        default_factory=dict, description="Extra API parameters")


class LLMConfig(BaseModel):
    """Plugin-level configuration stored on the server."""
    providers: List[LLMProviderConfigModel] = Field(default_factory=list)
    active_provider_id: Optional[str] = None


# ── Capability input/output models ─────────────────────────────


class LLMRespondInput(BaseModel):
    """Input for the llm.respond job."""
    prompt: str = Field(..., description="User prompt")
    chat_id: Optional[str] = Field(
        None, description="Conversation artifact id")
    goal: Optional[str] = Field(
        None,
        description="Optional persistent goal for autonomous looping",
    )
    autonomous_loop: bool = Field(
        False,
        description="Keep taking additional steps toward the goal until completion or max_turns",
    )
    goal_placement: Optional[str] = Field(
        "append",
        description="Where to inject the goal contract in the system prompt: prepend|append",
    )
    keep_recent_messages: Optional[int] = Field(
        None,
        description="If set, only keep this many recent chat messages in the live context window",
    )
    loop_continue_prompt: Optional[str] = Field(
        None,
        description="Optional custom instruction injected between autonomous loop turns",
    )
    context_mode: Optional[str] = Field(
        None, description="Context mode (standard|research)")
    system_prompt: Optional[str] = Field(
        None, description="Optional system prompt override text")
    system_prompt_artifact_id: Optional[str] = Field(
        None, description="Artifact id for a stored system prompt")
    system_prompt_mode: Optional[str] = Field(
        None,
        description="System prompt composition mode: append_base|replace_base",
    )
    model: Optional[str] = Field(None, description="Model name override")
    provider_id: Optional[str] = Field(
        None, description="Provider ID to use (uses active provider if not set)")
    params: Dict[str, Any] = Field(
        default_factory=dict, description="Model params")
    max_turns: Optional[int] = Field(
        None,
        description="Max tool-call turns before stopping. Set null or <=0 for unlimited turns.",
    )
    spaces: List[str] = Field(
        default_factory=lambda: ["default"], description="Embedding spaces")


class LLMRespondOutput(BaseModel):
    status: str = Field(..., description="Execution status")
    chat_id: Optional[str] = Field(
        None, description="Conversation artifact id")
    response_text: str = Field(
        default="", description="Assistant response text")
    turns_used: int = Field(0, description="How many model turns were used")
    goal_completed: bool = Field(
        False,
        description="Whether the autonomous goal loop reported completion",
    )
    error: Optional[str] = Field(None, description="Error message if failed")


class LLMContextPreviewInput(BaseModel):
    """Input for previewing compiled LLM context usage."""
    prompt: str = Field("", description="Pending user prompt text")
    chat_id: Optional[str] = Field(
        None, description="Conversation artifact id")
    goal: Optional[str] = Field(None)
    autonomous_loop: bool = Field(False)
    goal_placement: Optional[str] = Field("append")
    context_mode: Optional[str] = Field(None)
    system_prompt: Optional[str] = Field(None)
    system_prompt_artifact_id: Optional[str] = Field(None)
    system_prompt_mode: Optional[str] = Field(None)
    model: Optional[str] = Field(None)
    provider_id: Optional[str] = Field(None)
    params: Dict[str, Any] = Field(default_factory=dict)
    keep_recent_messages: Optional[int] = Field(None)
    preserve_recent_messages: int = Field(8)


class LLMCompactChatInput(BaseModel):
    """Input for compacting a chat conversation."""
    provider_id: Optional[str] = Field(None)
    model: Optional[str] = Field(None)
    context_mode: Optional[str] = Field(None)
    system_prompt_artifact_id: Optional[str] = Field(None)
    params: Dict[str, Any] = Field(default_factory=dict)
    preserve_recent_messages: int = Field(8)
    max_summary_tokens: int = Field(384)
