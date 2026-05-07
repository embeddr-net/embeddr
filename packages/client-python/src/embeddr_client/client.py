"""Embeddr Python Client — structured, typed API access.

Architecture mirrors client-typescript:
    client.artifacts.list()
    client.artifacts.get(id)
    client.lotus.invoke(cap_id, inputs)
    client.security.whoami()
    client.executions.create(...)
"""
from __future__ import annotations

import logging
from typing import Any, Optional

import httpx

from embeddr_client.models import (
    Artifact,
    ArtifactBlob,
    ArtifactFeature,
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

logger = logging.getLogger("embeddr.client")


def _resolve_api_base(server_url: str) -> str:
    """Resolve canonical API base from server URL."""
    url = server_url.rstrip("/")
    if url.endswith("/api/v1"):
        return url
    # Strip any existing /api suffix
    import re
    url = re.sub(r"/api(/v\d+)?$", "", url)
    return f"{url}/api/v1"


class EmbeddrClient:
    """Typed Python client for embeddr-server.

    All API methods are organized into namespaced groups matching the
    server's route structure. Each method returns typed Pydantic models.

    Args:
        server_url: Server base URL (e.g. "http://localhost:8003")
        api_key: Optional API key for authentication
        timeout: Request timeout in seconds (default 30)
    """

    def __init__(
        self,
        server_url: str,
        api_key: Optional[str] = None,
        timeout: float = 30.0,
    ):
        self.base_url = _resolve_api_base(server_url)
        self.server_url = server_url.rstrip("/").removesuffix("/api/v1").removesuffix("/api")
        self._api_key = api_key
        self._http = httpx.Client(
            base_url=self.base_url,
            timeout=timeout,
            headers=self._auth_headers(),
        )

        # Namespaced API groups
        self.artifacts = _ArtifactAPI(self)
        self.types = _TypeAPI(self)
        self.features = _FeatureAPI(self)
        self.executions = _ExecutionAPI(self)
        self.relations = _RelationAPI(self)
        self.lotus = _LotusAPI(self)
        self.security = _SecurityAPI(self)
        self.system = _SystemAPI(self)
        self.events = _EventAPI(self)

    def _auth_headers(self) -> dict[str, str]:
        if self._api_key:
            return {"X-API-Key": self._api_key}
        return {}

    def set_api_key(self, key: str) -> None:
        """Update the API key for subsequent requests."""
        self._api_key = key
        self._http.headers.update(self._auth_headers())

    def _get(self, path: str, **params: Any) -> Any:
        """GET request, returns parsed JSON."""
        resp = self._http.get(path, params={k: v for k, v in params.items() if v is not None})
        resp.raise_for_status()
        return resp.json()

    def _post(self, path: str, json: Any = None) -> Any:
        """POST request, returns parsed JSON."""
        resp = self._http.post(path, json=json)
        resp.raise_for_status()
        return resp.json()

    def _put(self, path: str, json: Any = None) -> Any:
        """PUT request, returns parsed JSON."""
        resp = self._http.put(path, json=json)
        resp.raise_for_status()
        return resp.json()

    def _delete(self, path: str) -> Any:
        """DELETE request, returns parsed JSON."""
        resp = self._http.delete(path)
        resp.raise_for_status()
        return resp.json()

    def _get_raw(self, path: str) -> httpx.Response:
        """GET request, returns raw response (for file downloads)."""
        resp = self._http.get(path)
        resp.raise_for_status()
        return resp

    def close(self) -> None:
        """Close the HTTP client."""
        self._http.close()

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()


# ── Namespaced API groups ────────────────────────────────────────


class _ArtifactAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def list(
        self,
        limit: int = 50,
        offset: int = 0,
        type_name: Optional[str] = None,
        q: Optional[str] = None,
    ) -> PaginatedResponse[Artifact]:
        data = self._c._get("/artifacts", limit=limit, offset=offset, type_name=type_name, q=q)
        return PaginatedResponse[Artifact](
            items=[Artifact(**a) for a in data.get("items", [])],
            total=data.get("total", 0),
            limit=data.get("limit", limit),
            offset=data.get("offset", offset),
        )

    def get(self, artifact_id: str) -> Artifact:
        data = self._c._get(f"/artifacts/{artifact_id}")
        return Artifact(**data)

    def create(
        self,
        type_name: str,
        metadata: Optional[dict[str, Any]] = None,
        uri: Optional[str] = None,
        operator_id: Optional[str] = None,
    ) -> dict[str, Any]:
        return self._c._post("/artifacts", json={
            "type_name": type_name,
            "metadata_json": metadata or {},
            "uri": uri,
            "operator_id": operator_id,
        })

    def update_metadata(self, artifact_id: str, metadata: dict[str, Any]) -> dict[str, Any]:
        return self._c._put(f"/artifacts/{artifact_id}/metadata", json={"metadata": metadata})

    def delete(self, artifact_id: str) -> dict[str, Any]:
        return self._c._delete(f"/artifacts/{artifact_id}")

    def get_relations(self, artifact_id: str) -> list[Relation]:
        data = self._c._get(f"/artifacts/{artifact_id}/relations")
        if isinstance(data, list):
            return [Relation(**r) for r in data]
        return []

    def get_previews(self, artifact_id: str) -> list[ArtifactPreview]:
        data = self._c._get(f"/artifacts/{artifact_id}/previews")
        if isinstance(data, list):
            return [ArtifactPreview(**p) for p in data]
        return []

    def get_blob(self, artifact_id: str) -> httpx.Response:
        return self._c._get_raw(f"/artifacts/{artifact_id}/blob")

    def content_url(self, artifact_id: str) -> str:
        return f"{self._c.base_url}/artifacts/{artifact_id}/content"


class _TypeAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def list(self) -> list[ArtifactType]:
        data = self._c._get("/types")
        return [ArtifactType(**t) for t in data]

    def get(self, name: str) -> ArtifactType:
        return ArtifactType(**self._c._get(f"/types/{name}"))

    def create(
        self,
        name: str,
        parent_name: Optional[str] = None,
        description: Optional[str] = None,
        capabilities: Optional[list[str]] = None,
    ) -> dict[str, Any]:
        return self._c._post("/types", json={
            "name": name,
            "parent_name": parent_name,
            "description": description,
            "capabilities": capabilities or [],
        })


class _ExecutionAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def list(self, limit: int = 50, offset: int = 0, status: Optional[str] = None) -> list[Execution]:
        data = self._c._get("/executions", limit=limit, offset=offset, status=status)
        if isinstance(data, list):
            return [Execution(**e) for e in data]
        return []

    def get(self, execution_id: str) -> Execution:
        return Execution(**self._c._get(f"/executions/{execution_id}"))

    def create(
        self,
        job_type: str,
        plugin_name: str,
        inputs: Optional[dict[str, Any]] = None,
        resource_class: str = "cpu",
        primary_artifact_id: Optional[str] = None,
    ) -> dict[str, Any]:
        return self._c._post("/executions", json={
            "job_type": job_type,
            "plugin_name": plugin_name,
            "inputs": inputs or {},
            "resource_class": resource_class,
            "primary_artifact_id": primary_artifact_id,
        })

    def update_progress(self, execution_id: str, progress: int, message: str = "") -> dict[str, Any]:
        return self._c._post(f"/executions/{execution_id}/progress", json={
            "progress": progress,
            "message": message,
        })

    def update_status(self, execution_id: str, status: str, error: str = "", outputs: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        body: dict[str, Any] = {"status": status}
        if error:
            body["error"] = error
        if outputs:
            body["outputs"] = outputs
        return self._c._post(f"/executions/{execution_id}/status", json=body)

    def log(self, execution_id: str, event_type: str, message: str, level: str = "info") -> dict[str, Any]:
        return self._c._post(f"/executions/{execution_id}/log", json={
            "event_type": event_type,
            "message": message,
            "level": level,
        })


class _FeatureAPI:
    """CRUD for artifact features (ECS components)."""

    def __init__(self, client: EmbeddrClient):
        self._c = client

    def list(self, artifact_id: str) -> list[ArtifactFeature]:
        data = self._c._get(f"/artifacts/{artifact_id}/features")
        if isinstance(data, list):
            return [ArtifactFeature(**f) for f in data]
        return []

    def get(self, artifact_id: str, feature_type: str, name: str) -> Optional[ArtifactFeature]:
        features = self.list(artifact_id)
        for f in features:
            if f.feature_type == feature_type and f.name == name:
                return f
        return None

    def attach(
        self,
        artifact_id: str,
        feature_type: str,
        name: str,
        data: Optional[dict[str, Any]] = None,
        producer_plugin: str = "",
        producer_version: str = "",
        schema_version: str = "",
    ) -> dict[str, Any]:
        return self._c._post(f"/artifacts/{artifact_id}/features", json={
            "feature_type": feature_type,
            "name": name,
            "producer_plugin": producer_plugin,
            "producer_version": producer_version,
            "schema_version": schema_version,
            "storage_kind": "json",
            "storage_ref": data or {},       # Go handler expects object, not string
            "metadata_json": data or {},
        })

    def delete(self, artifact_id: str, feature_id: str) -> dict[str, Any]:
        return self._c._delete(f"/artifacts/{artifact_id}/features/{feature_id}")


class _RelationAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def create(
        self,
        source_id: str,
        target_id: str,
        relation_type: str,
        source_namespace: str = "user",
        weight: Optional[float] = None,
        metadata: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        return self._c._post("/relations", json={
            "source_id": source_id,
            "target_id": target_id,
            "relation_type": relation_type,
            "source_namespace": source_namespace,
            "weight": weight,
            "metadata": metadata,
        })

    def list_types(self) -> list[RelationType]:
        data = self._c._get("/relations/types")
        if isinstance(data, list):
            return [RelationType(**t) for t in data]
        return []


class _LotusAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def list(self, kind: Optional[str] = None, plugin: Optional[str] = None, limit: int = 500) -> PaginatedResponse[LotusCapability]:
        data = self._c._get("/lotus/list", kind=kind, plugin=plugin, limit=limit)
        return PaginatedResponse[LotusCapability](
            items=[LotusCapability(**c) for c in data.get("items", [])],
            total=data.get("total", 0),
        )

    def invoke(self, cap_id: str, inputs: Optional[dict[str, Any]] = None) -> dict[str, Any]:
        return self._c._post(f"/lotus/{cap_id}", json=inputs or {})


class _SecurityAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def overview(self) -> dict[str, Any]:
        return self._c._get("/security/overview")

    def whoami(self) -> AuthSession:
        return AuthSession(**self._c._get("/security/whoami"))

    def bootstrap(self, username: str, password: str, display_name: str = "") -> dict[str, Any]:
        return self._c._post("/security/bootstrap", json={
            "username": username,
            "password": password,
            "display_name": display_name,
        })

    def login(self, username: str, password: str) -> dict[str, Any]:
        return self._c._post("/security/login", json={
            "username": username,
            "password": password,
        })


class _SystemAPI:
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def info(self) -> dict[str, Any]:
        return self._c._get("/system/info")

    def health(self) -> dict[str, Any]:
        # Health is at server root, not under /api/v1
        resp = httpx.get(f"{self._c.server_url}/health")
        resp.raise_for_status()
        return resp.json()


class _EventAPI:
    """Internal API for petals to emit events."""
    def __init__(self, client: EmbeddrClient):
        self._c = client

    def emit(self, event_type: str, payload: Optional[dict[str, Any]] = None, source: str = "petal") -> dict[str, Any]:
        return self._c._post("/events", json={
            "event_type": event_type,
            "source": source,
            "payload": payload or {},
        })
