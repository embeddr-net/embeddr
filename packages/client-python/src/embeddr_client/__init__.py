"""Embeddr Python Client — typed SDK for the embeddr-server API.

Mirrors @embeddr/client-typescript for Python consumers.
Used by petals, CLI tools, scripts, Reasonr, and any Python code
that needs to interact with an embeddr-server instance.

Usage:
    from embeddr_client import EmbeddrClient

    client = EmbeddrClient("http://localhost:8003")
    artifacts = client.artifacts.list(limit=10)
    for a in artifacts.items:
        print(a.id, a.type_name, a.metadata_json.get("title"))
"""

from embeddr_client.client import EmbeddrClient
from embeddr_client.models import (
    Artifact,
    ArtifactBlob,
    ArtifactPreview,
    ArtifactType,
    AuthSession,
    Execution,
    ExecutionEvent,
    LotusCapability,
    PaginatedResponse,
    Relation,
    RelationType,
)

__all__ = [
    "EmbeddrClient",
    "Artifact",
    "ArtifactBlob",
    "ArtifactPreview",
    "ArtifactType",
    "AuthSession",
    "Execution",
    "ExecutionEvent",
    "LotusCapability",
    "PaginatedResponse",
    "Relation",
    "RelationType",
]
