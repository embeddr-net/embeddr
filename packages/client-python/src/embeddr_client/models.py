"""Typed models for the embeddr-server API.

These mirror the canonical schema and response types from the Go server.
They are Pydantic models — validated, serializable, and documented.
"""
from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Optional, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class PaginatedResponse(BaseModel, Generic[T]):
    """Standard paginated list response."""
    items: list[T] = Field(default_factory=list)
    total: int = 0
    limit: int = 50
    offset: int = 0


class Artifact(BaseModel):
    """Core artifact entity."""
    id: str
    created_at: str
    type_name: str
    base_type_name: str = "artifact"
    uri: Optional[str] = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    override_capabilities: list[str] = Field(default_factory=list)
    owner_user_id: Optional[str] = None
    owner_operator_id: Optional[str] = None


class ArtifactType(BaseModel):
    """Artifact type definition."""
    name: str
    parent_name: Optional[str] = None
    description: Optional[str] = None
    default_capabilities: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ArtifactBlob(BaseModel):
    """File storage record for an artifact."""
    id: str
    artifact_id: str
    storage_backend: str = "local"
    path: str
    sha256: Optional[str] = None
    size: Optional[int] = None
    content_type: Optional[str] = None
    created_at: str


class ArtifactFeature(BaseModel):
    """Structured feature/component attached to an artifact by a plugin."""
    id: str
    artifact_id: str
    feature_type: str
    name: str
    producer_plugin: Optional[str] = None
    producer_version: Optional[str] = None
    schema_version: Optional[str] = None
    content_hash: Optional[str] = None
    storage_kind: str = "json"
    storage_ref: str = "{}"
    model_name: Optional[str] = None
    space: Optional[str] = None
    vector_dim: Optional[int] = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class ArtifactPreview(BaseModel):
    """Preview/thumbnail for an artifact."""
    id: str
    artifact_id: str
    preview_type: str
    mime_type: str
    uri: str
    width: Optional[int] = None
    height: Optional[int] = None
    plugin_name: Optional[str] = None
    created_at: str


class Execution(BaseModel):
    """Job execution record."""
    id: str
    job_type: str
    plugin_name: str
    status: str = "pending"
    resource_class: str = "cpu"
    priority: int = 0
    progress: int = 0
    message: str = ""
    trigger: str = "user"
    inputs: dict[str, Any] = Field(default_factory=dict)
    outputs: Optional[dict[str, Any]] = None
    primary_artifact_id: Optional[str] = None
    parent_execution_id: Optional[str] = None
    operator_id: Optional[str] = None
    tags: dict[str, Any] = Field(default_factory=dict)
    created_at: str
    started_at: Optional[str] = None
    finished_at: Optional[str] = None
    error: Optional[str] = None


class ExecutionEvent(BaseModel):
    """Append-only execution log entry."""
    id: str
    execution_id: str
    event_type: str
    level: str = "info"
    message: str = ""
    payload: Optional[dict[str, Any]] = None
    created_at: str


class Relation(BaseModel):
    """Semantic edge between two artifacts."""
    id: str
    source_id: str
    target_id: str
    relation_type: str
    source_namespace: str = "user"
    weight: Optional[float] = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class RelationType(BaseModel):
    """Relation type definition."""
    name: str
    family: str = "other"
    inverse: Optional[str] = None
    is_transitive: bool = False
    is_structural: bool = False
    description: str = ""
    registered_by: str = "core"


class LotusCapability(BaseModel):
    """Lotus capability registration."""
    id: str
    kind: str = "action"
    plugin: Optional[str] = None
    description: Optional[str] = None
    instructions: Optional[str] = None
    inputs: dict[str, Any] = Field(default_factory=dict)
    outputs: dict[str, Any] = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)
    resource_class: Optional[str] = None
    petal: Optional[str] = None


class AuthSession(BaseModel):
    """Current auth session info."""
    auth_mode: str
    auth_enabled: bool
    user: Optional[dict[str, Any]] = None
    operator: Optional[dict[str, Any]] = None
    client_key: Optional[dict[str, Any]] = None
    permissions: list[str] = Field(default_factory=list)
