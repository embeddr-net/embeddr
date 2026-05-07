"""Pydantic models for ComfyUI plugin — config, endpoints, workflows, execution."""
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import AliasChoices, BaseModel, Field, model_validator


ComfySelectionMode = Literal[
    "active",
    "round_robin",
    "random",
    "least_queue",
    "least_busy",
]

ComfyBackendType = Literal["local", "cloud"]

COMFY_CLOUD_URL = "https://cloud.comfy.org"


# ── Config ──────────────────────────────────────────────────────

class ComfyEndpointConfig(BaseModel):
    label: str = ""
    url: str = ""
    backend_type: ComfyBackendType = "local"
    api_key: Optional[str] = None
    use_workflows: bool = True
    workflow_dir: str = "workflows"


class ComfyConfig(BaseModel):
    endpoints: List[ComfyEndpointConfig] = Field(default_factory=list)
    active_endpoint: Optional[str] = None
    selection_mode: ComfySelectionMode = "active"


# ── Endpoint Management Inputs ──────────────────────────────────

class RegisterEndpointInput(BaseModel):
    name: str = Field(..., description="Display name for the ComfyUI endpoint")
    url: Optional[str] = Field(
        default=None,
        description="Base URL for ComfyUI instance (defaults to cloud URL when backend_type is 'cloud')",
    )
    backend_type: ComfyBackendType = Field(
        default="local",
        description="Backend type: 'local' for self-hosted ComfyUI, 'cloud' for ComfyUI Cloud",
    )
    api_key: Optional[str] = Field(
        default=None,
        description="API key for ComfyUI Cloud (required when backend_type is 'cloud')",
    )
    set_active: bool = Field(True, description="Make this endpoint active")
    use_workflows: bool = Field(
        True,
        description="Allow importing workflow files from this endpoint",
    )
    workflow_dir: Optional[str] = Field(
        "workflows",
        description="ComfyUI userdata directory used for workflow sync",
    )

    @model_validator(mode="after")
    def _validate_cloud(self):
        if self.backend_type == "cloud":
            if not self.api_key:
                raise ValueError("api_key is required for cloud endpoints")
            if not self.url:
                self.url = COMFY_CLOUD_URL
        elif not self.url:
            raise ValueError("url is required for local endpoints")
        return self


# ── Workflow Inputs ─────────────────────────────────────────────

class SaveWorkflowInput(BaseModel):
    name: str = Field(..., description="Workflow name")
    description: Optional[str] = Field(None, description="Workflow description")
    payload: Dict[str, Any] = Field(..., description="Workflow JSON payload")


class GetWorkflowInput(BaseModel):
    workflow_id: str = Field(
        ...,
        description="Workflow artifact ID (UUID)",
        validation_alias=AliasChoices("workflow_id", "id"),
    )
    exposure_mask: Optional[int] = Field(
        None, description="Optional exposure mask for filtering inputs"
    )
    include_payload: Optional[bool] = Field(
        default=False,
        description="Include full workflow payload in response",
    )


class ListWorkflowsInput(BaseModel):
    pass


class UpdateWorkflowInput(BaseModel):
    id: str = Field(..., description="Workflow artifact ID")
    name: Optional[str] = Field(None, description="Workflow name")
    description: Optional[str] = Field(None, description="Workflow description")
    payload: Optional[Dict[str, Any]] = Field(
        None, description="Workflow JSON payload"
    )


class UpdateWorkflowInterfaceInput(BaseModel):
    id: str = Field(..., description="Workflow artifact ID (UUID)")
    exposed_inputs: Optional[List[Dict[str, Any]]] = Field(
        None, description="Exposed input definitions"
    )
    transports: Optional[Dict[str, bool]] = Field(
        None,
        description="Transport-level toggles: which transports can access this workflow. "
        "Keys: 'zen' (quick runner), 'panel' (full UI), 'mcp' (AI/LLM tool calling), 'api' (REST API)",
    )


class DeleteWorkflowInput(BaseModel):
    id: str = Field(..., description="Workflow artifact ID")


class ResolveWorkflowInputsInput(BaseModel):
    workflow_id: str = Field(
        ...,
        description="Workflow artifact ID (UUID)",
        validation_alias=AliasChoices("workflow_id", "id"),
    )


class RunWorkflowInput(BaseModel):
    workflow_id: Optional[str] = Field(
        default=None,
        description="Workflow artifact ID (UUID)",
        validation_alias=AliasChoices("workflow_id", "id"),
    )
    workflow_name: Optional[str] = Field(
        default=None,
        description="Workflow display name (fallback selector when workflow_id is omitted)",
    )
    inputs: Dict[str, Any] = Field(
        default_factory=dict,
        description=(
            "Workflow inputs keyed by exposed label, stable alias, or node.port. "
            "Examples: {'Prompt': 'a cat'}, {'width': 1024}, {'12.height': 768}."
        ),
    )
    client_id: Optional[str] = Field(None, description="ComfyUI client ID")
    endpoint_key: Optional[str] = Field(
        None, description="Endpoint label to target a specific ComfyUI instance"
    )
    endpoint_strategy: Optional[ComfySelectionMode] = Field(
        default=None, description="Override endpoint selection strategy"
    )
    wait_for_completion: bool = Field(
        default=True,
        description="Wait for completion and return outputs including artifact IDs. Set to False to queue without waiting.",
    )

    @model_validator(mode="after")
    def _require_workflow_selector(self):
        if not (self.workflow_id or self.workflow_name):
            raise ValueError("workflow_id or workflow_name is required")
        return self


class RunWorkflowsBatchInput(BaseModel):
    """Run multiple workflows in parallel and wait for all results."""
    workflows: List[Dict[str, Any]] = Field(
        ...,
        description=(
            "List of workflow specs. Each item must have 'workflow_id' (UUID) "
            "and optionally 'inputs' dict keyed by exposed label, alias, or node.port. "
            "Use list_workflows to discover IDs. Example: "
            '[{"workflow_id": "<uuid>", "inputs": {"Prompt": "a cat", "width": 1024}}, '
            '{"workflow_id": "<uuid>", "inputs": {"Prompt": "a dog", "12.height": 768}}]'
        ),
    )
    wait_for_completion: bool = Field(
        default=True,
        description="Wait for all workflows to complete and return results. Set False to queue all and return immediately.",
    )
    endpoint_strategy: Optional[ComfySelectionMode] = Field(
        default=None, description="Override endpoint selection strategy for all workflows"
    )


class CancelRunsInput(BaseModel):
    endpoint_key: Optional[str] = Field(
        default=None,
        description="Optional endpoint label to target a specific ComfyUI instance",
    )
    endpoint_strategy: Optional[ComfySelectionMode] = Field(
        default=None,
        description="Optional endpoint selection strategy when endpoint_key is not provided",
    )
    clear_pending: bool = Field(
        default=True,
        description="Clear pending queued jobs",
    )
    interrupt_active: bool = Field(
        default=False,
        description="Interrupt currently running job",
    )
    prompt_ids: List[str] = Field(
        default_factory=list,
        description="Optional specific prompt IDs to cancel from queue",
    )
