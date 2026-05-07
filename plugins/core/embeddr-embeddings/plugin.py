from typing import List, Optional, Any, Dict, Callable, Literal
import logging
import time
from uuid import UUID
import typer
from fastapi import FastAPI, APIRouter, BackgroundTasks, Depends
from sqlmodel import Session, select, col
from sqlalchemy import func, or_
from pydantic import BaseModel, field_validator
import base64
import requests
from urllib.parse import urlparse

from embeddr_core import lotus
from embeddr_core.plugin_interface import (
    EmbeddrPlugin,
    PluginIntent,
    PluginAction,
    PluginContext,
    EmbeddrEvent
)
from embeddr_core.plugin_utils import brand_capabilities
from embeddr_core.models.artifact import Artifact, ArtifactPreview
from embeddr_core.models.artifact_embedding import ArtifactEmbedding
from embeddr_core.models.artifact_blob import ArtifactBlob
from embeddr_core.models.artifact_type import ArtifactType
from embeddr_core.services.feature_refs import upsert_feature_ref, build_feature_name
from embeddr.db.session import get_session, get_engine
from embeddr.services.uri_resolver import resolve_uri
from embeddr_core.execution import JobContext
from embeddr.core.execution_spine import ExecutionSpine
from embeddr_core.models.lotus import LotusCapability, LotusKind, LotusSlot
from embeddr_core.services.config_service import resolve_plugin_config
from embeddr.services.storage import storage_service
import random
import os

logger = logging.getLogger(__name__)

LOGO_URL = "/embeddr-embeddings/static/assets/logo.ico"
DEFAULT_EMBEDDING_MODEL = "openai/clip-vit-base-patch32"


def _download_remote_bytes(url: str, timeout_s: int = 30, max_bytes: int = 25 * 1024 * 1024) -> Optional[bytes]:
    try:
        with requests.get(url, stream=True, timeout=timeout_s) as resp:
            resp.raise_for_status()
            data = bytearray()
            for chunk in resp.iter_content(chunk_size=1024 * 64):
                if not chunk:
                    continue
                data.extend(chunk)
                if len(data) > max_bytes:
                    logger.warning(
                        "Remote download exceeded max_bytes for %s", url)
                    return None
            return bytes(data)
    except Exception as exc:
        logger.warning(
            "Failed to download remote content for %s: %s", url, exc)
        return None


def _collect_descendant_type_names_lower(session: Session, roots: set[str]) -> set[str]:
    rows = session.exec(select(ArtifactType)).all()
    children_by_parent: Dict[str, set[str]] = {}
    for row in rows:
        name = str(row.name or "").strip().lower()
        parent = str(row.parent_name or "").strip().lower()
        if not name:
            continue
        if parent:
            children_by_parent.setdefault(parent, set()).add(name)

    out = {str(root).strip().lower() for root in roots if root}
    stack = list(out)
    while stack:
        current = stack.pop()
        for child in children_by_parent.get(current, set()):
            if child in out:
                continue
            out.add(child)
            stack.append(child)
    return out


def _build_type_capability_map_lower(session: Session) -> Dict[str, set[str]]:
    rows = session.exec(select(ArtifactType)).all()
    out: Dict[str, set[str]] = {}
    for row in rows:
        key = str(row.name or "").strip().lower()
        if not key:
            continue
        try:
            caps = {str(cap).strip().lower()
                    for cap in row.resolve_capabilities(session)}
        except Exception:
            caps = {str(cap).strip().lower()
                    for cap in (row.default_capabilities or [])}
        out[key] = caps
    return out


def _artifact_media_kind(
    artifact: Artifact,
    *,
    vision_types: set[str],
    type_caps: Dict[str, set[str]],
) -> Optional[str]:
    type_name = str(artifact.type_name or "").strip().lower()
    base_name = str(artifact.base_type_name or "").strip().lower()
    caps = type_caps.get(type_name, set())
    base_caps = type_caps.get(base_name, set())
    effective_caps = caps | base_caps

    if type_name in {"video"} or base_name in {"video"}:
        return "video"
    if type_name in {"image", "image:comfy"} or base_name in {"image"}:
        return "image"

    # --- Text-based artifacts (memory sessions, notes, documents) ---
    if base_name == "text" or type_name.startswith("text:"):
        return "text"
    if {"embeddable:text", "text"} & effective_caps:
        return "text"

    if type_name in vision_types or base_name in vision_types:
        if "video" in effective_caps:
            return "video"
        return "image"

    if {"video", "embeddable:video"} & effective_caps:
        return "video"
    if {"image", "embeddable:vision", "vision"} & effective_caps:
        return "image"

    return None


class EmbeddingRequest(BaseModel):
    artifact_ids: List[str]
    model_name: Optional[str] = None
    plugin_name: str = "embeddr-embeddings"
    force: bool = False
    queue_batch_size: int = 50


class EmbeddingBackfillRequest(BaseModel):
    model_name: Optional[str] = None
    limit: int = 10000
    types: Optional[List[str]] = None
    force: bool = False
    queue_batch_size: int = 50


class EmbeddingsConfig(BaseModel):
    auto_load: bool = False
    default_model: str = DEFAULT_EMBEDDING_MODEL
    provider: Literal["local", "remote", "disabled"] = "local"
    remote_url: Optional[str] = None
    remote_endpoint: Optional[str] = None
    remote_timeout_s: int = 120
    remote_video_mode: Literal["bytes", "path"] = "bytes"
    auto_batch_size: int = 16
    auto_batch_wait_s: float = 2.0

    @field_validator("provider", mode="before")
    @classmethod
    def _normalize_provider(cls, value: Any) -> str:
        if value is None:
            return "local"
        normalized = str(value).strip().lower()
        if normalized not in {"local", "remote", "disabled"}:
            return "local"
        return normalized

    @field_validator("remote_video_mode", mode="before")
    @classmethod
    def _normalize_video_mode(cls, value: Any) -> str:
        if value is None:
            return "bytes"
        return str(value).strip().lower()


class EmbeddingsPlugin(EmbeddrPlugin):
    def __init__(self):
        self.bus = None
        self.config = {
            "auto_load": False,
            "default_model": DEFAULT_EMBEDDING_MODEL,
            "provider": "local",
            "remote_url": None,
            "remote_endpoint": None,
            "remote_timeout_s": 120,
            "remote_video_mode": "bytes",
            "auto_batch_size": 16,
            "auto_batch_wait_s": 2.0,
        }

    @property
    def name(self) -> str:
        return "embeddr-embeddings"

    @property
    def version(self) -> str:
        return "0.1.0"

    @property
    def intents(self) -> List[PluginIntent]:
        return [
            PluginIntent.REGISTER_API,
            PluginIntent.EVENT_LISTENER,  # Kept for emitting events
            PluginIntent.REGISTER_CLI,
            PluginIntent.DATABASE_ACCESS,
            PluginIntent.EXECUTION_HANDLER
        ]

    def register_lotus(self) -> List[LotusCapability]:
        return brand_capabilities(
            [
                lotus.Config(
                    id=f"{self.name}.config",
                    title="Embeddings Configuration",
                    description="Configure embeddings provider and remote service.",
                    plugin=self.name,
                    version=self.version,
                    tags=["embeddings", "configuration"],
                    input={
                        "model": "embeddr_plugins.embeddr_embeddings.plugin:EmbeddingsConfig",
                        "schema": EmbeddingsConfig.model_json_schema(),
                        "ui": {
                            "order": [
                                "provider", "remote_url", "remote_endpoint",
                                "remote_timeout_s", "remote_video_mode",
                                "default_model", "auto_load",
                                "auto_batch_size", "auto_batch_wait_s",
                            ],
                            "widgets": {
                                "provider": "select",
                                "remote_url": "text",
                                "remote_endpoint": "text",
                                "remote_timeout_s": "number",
                                "remote_video_mode": "select",
                                "default_model": "text",
                                "auto_load": "checkbox",
                                "auto_batch_size": "number",
                                "auto_batch_wait_s": "number",
                            },
                            "options": {
                                "provider": [
                                    {"label": "Local", "value": "local"},
                                    {"label": "Remote", "value": "remote"},
                                    {"label": "Disabled", "value": "disabled"},
                                ],
                                "remote_video_mode": [
                                    {"label": "Bytes", "value": "bytes"},
                                    {"label": "Path", "value": "path"},
                                ],
                            },
                        },
                        "defaults": EmbeddingsConfig().model_dump(),
                    },
                ),
                lotus.Feature(
                    id="features.embeddings.generate",
                    title="Generate Embeddings",
                    description="Generate embeddings for artifact ids.",
                    plugin=self.name,
                    version=self.version,
                    tags=["features", "embeddings", "ingest", "feature.generator"],
                    action="generate_embedding",
                    job_type="features.embeddings.generate",
                    expose={"lotus": True, "api": True, "mcp": False, "cli": True},
                    exec={"mode": "async", "emit_events": False,
                          "batch_size": 16, "batch_wait_s": 2.0},
                    input={
                        "model": "embeddr_plugins.embeddr_embeddings.plugin:EmbeddingRequest",
                        "schema": EmbeddingRequest.model_json_schema(),
                    },
                    data={"priority": 20, "resource_class": "gpu"},
                    slot=LotusSlot.FEATURE_GENERATOR,
                ),
                lotus.Feature(
                    id="features.embeddings.backfill",
                    title="Backfill Missing Embeddings",
                    description="Queue embeddings for artifacts missing embeddings for a model.",
                    plugin=self.name,
                    version=self.version,
                    tags=["features", "embeddings", "ingest", "feature.generator"],
                    action="queue_missing_embeddings",
                    job_type="features.embeddings.generate",
                    expose={"lotus": True, "api": True, "mcp": False, "cli": True},
                    exec={"mode": "async", "emit_events": False,
                          "batch_size": 16, "batch_wait_s": 2.0},
                    input={
                        "model": "embeddr_plugins.embeddr_embeddings.plugin:EmbeddingBackfillRequest",
                        "schema": EmbeddingBackfillRequest.model_json_schema(),
                    },
                    data={"priority": 10, "resource_class": "gpu"},
                    slot=LotusSlot.FEATURE_GENERATOR,
                ),
            ],
            icon_url=LOGO_URL,
            badge="Embeddings",
        )

    def on_load(self, context: Optional[PluginContext] = None) -> None:
        ExecutionSpine.register_handler(
            "features.embeddings.generate", embedding_job_handler)
        ExecutionSpine.register_handler(
            "generate_embedding", embedding_job_handler)
        ExecutionSpine.register_handler(
            "queue_missing_embeddings", queue_missing_embeddings_job_handler)
        ExecutionSpine.register_handler(
            "features.embeddings.backfill", queue_missing_embeddings_job_handler)

    def on_startup(self, context: Optional[PluginContext] = None) -> None:
        self.on_load(context)

    def execute(self, action_name: str, execution_id: Any, inputs: Dict[str, Any], context: Optional[PluginContext] = None) -> Dict[str, Any]:
        if action_name == "generate_embedding":
            # Support batched inputs
            artifact_ids = inputs.get("artifact_ids") or []
            if not artifact_ids and inputs.get("artifact_id"):
                artifact_ids = [inputs.get("artifact_id")]

            clean_ids = [str(uid) for uid in artifact_ids]
            if not clean_ids:
                return {"error": "Missing artifact_id(s)"}

            # Resolve config from the execution/session (Lotus-style) and apply overrides
            self._load_runtime_config()
            if context is not None and hasattr(context, "session"):
                self._load_runtime_config_from_session(context.session)
            else:
                with Session(get_engine()) as sess:
                    self._load_runtime_config_from_session(sess)
            self._apply_runtime_overrides(inputs)

            model_name = inputs.get("model_name") or self.config.get(
                "default_model", DEFAULT_EMBEDDING_MODEL)
            force = bool(inputs.get("force", True))
            batch_size = int(inputs.get("batch_size") or 4)

            self._process_embeddings(
                clean_ids,
                model_name=model_name,
                force_recompute=force,
                batch_size=batch_size,
                job_context=context if hasattr(context, "log") else None,
            )
            return {"status": "completed", "count": len(clean_ids)}

        elif action_name == "generate_all":
            model_name = self.config.get(
                "default_model", DEFAULT_EMBEDDING_MODEL)
            limit = inputs.get("limit", 1000)

            with Session(get_engine()) as session:
                stmt = select(Artifact.id).join(ArtifactEmbedding, isouter=True).where(
                    ArtifactEmbedding.id == None).limit(limit)
                ids = session.exec(stmt).all()
                # Convert UUID to str
                clean_ids = [str(uid) for uid in ids]

                if not clean_ids:
                    return {"message": "No missing embeddings found."}

                self._process_embeddings(
                    clean_ids,
                    model_name=model_name,
                    force_recompute=False,
                    batch_size=4
                )
                return {"status": "completed", "count": len(clean_ids)}

        elif action_name == "queue_missing_embeddings":
            self._load_runtime_config()
            if context is not None and hasattr(context, "session"):
                self._load_runtime_config_from_session(context.session)
            else:
                with Session(get_engine()) as sess:
                    self._load_runtime_config_from_session(sess)
            self._apply_runtime_overrides(inputs)

            model_name = inputs.get("model_name") or self.config.get(
                "default_model", DEFAULT_EMBEDDING_MODEL)
            limit = int(inputs.get("limit") or 10000)
            requested_types = inputs.get("types") or ["image", "video"]
            requested_types_lc = {
                str(t).strip().lower() for t in requested_types if str(t).strip()
            }
            force = bool(inputs.get("force", False))
            queue_batch_size = int(inputs.get("queue_batch_size") or 50)

            session = getattr(context, "session",
                              None) if context is not None else None

            if session is None:
                with Session(get_engine()) as session:
                    expanded_types_lc = _collect_descendant_type_names_lower(
                        session, requested_types_lc)
                    if force:
                        stmt = select(Artifact.id).where(
                            or_(
                                func.lower(Artifact.type_name).in_(
                                    list(expanded_types_lc)),
                                func.lower(Artifact.base_type_name).in_(
                                    list(expanded_types_lc)),
                            )
                        ).limit(limit)
                    else:
                        stmt = (
                            select(Artifact.id)
                            .join(
                                ArtifactEmbedding,
                                (ArtifactEmbedding.artifact_id == Artifact.id)
                                & (ArtifactEmbedding.model_name == model_name),
                                isouter=True,
                            )
                            .where(
                                or_(
                                    func.lower(Artifact.type_name).in_(
                                        list(expanded_types_lc)),
                                    func.lower(Artifact.base_type_name).in_(
                                        list(expanded_types_lc)),
                                )
                            )
                            .where(ArtifactEmbedding.id == None)
                            .limit(limit)
                        )
                    ids = session.exec(stmt).all()
                    clean_ids = [str(uid) for uid in ids]
            else:
                expanded_types_lc = _collect_descendant_type_names_lower(
                    session, requested_types_lc)
                if force:
                    stmt = select(Artifact.id).where(
                        or_(
                            func.lower(Artifact.type_name).in_(
                                list(expanded_types_lc)),
                            func.lower(Artifact.base_type_name).in_(
                                list(expanded_types_lc)),
                        )
                    ).limit(limit)
                else:
                    stmt = (
                        select(Artifact.id)
                        .join(
                            ArtifactEmbedding,
                            (ArtifactEmbedding.artifact_id == Artifact.id)
                            & (ArtifactEmbedding.model_name == model_name),
                            isouter=True,
                        )
                        .where(
                            or_(
                                func.lower(Artifact.type_name).in_(
                                    list(expanded_types_lc)),
                                func.lower(Artifact.base_type_name).in_(
                                    list(expanded_types_lc)),
                            )
                        )
                        .where(ArtifactEmbedding.id == None)
                        .limit(limit)
                    )
                ids = session.exec(stmt).all()
                clean_ids = [str(uid) for uid in ids]

            if not clean_ids:
                return {"status": "noop", "message": "No missing embeddings found."}

            job_ids = []
            if session is None:
                with Session(get_engine()) as session:
                    for i in range(0, len(clean_ids), queue_batch_size):
                        chunk = clean_ids[i:i + queue_batch_size]
                        res = self._dispatch_lotus_action(
                            session=session,
                            action_name="features.embeddings.generate",
                            inputs={
                                "artifact_ids": chunk,
                                "model_name": model_name,
                                "force": force,
                                "batch_size": 4,
                            },
                        )
                        if res and res.get("execution_id"):
                            job_ids.append(str(res.get("execution_id")))
            else:
                for i in range(0, len(clean_ids), queue_batch_size):
                    chunk = clean_ids[i:i + queue_batch_size]
                    res = self._dispatch_lotus_action(
                        session=session,
                        action_name="features.embeddings.generate",
                        inputs={
                            "artifact_ids": chunk,
                            "model_name": model_name,
                            "force": force,
                            "batch_size": 4,
                        },
                    )
                    if res and res.get("execution_id"):
                        job_ids.append(str(res.get("execution_id")))

            return {
                "status": "queued",
                "count": len(clean_ids),
                "jobs": job_ids,
            }

        return super().execute(action_name, execution_id, inputs, context)

    def _dispatch_lotus_action(
        self,
        *,
        session: Session,
        action_name: str,
        inputs: Dict[str, Any],
        parent_execution_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        from embeddr.api.v1.lotus_service import lotus_dispatch_action
        from uuid import uuid4

        clean_inputs = {k: v for k, v in (
            inputs or {}).items() if v is not None}
        base_config = {
            k: self.config.get(k)
            for k in [
                "provider",
                "remote_url",
                "remote_timeout_s",
                "remote_video_mode",
                "default_model",
            ]
            if self.config.get(k) is not None
        }
        try:
            cfg = resolve_plugin_config(
                session=session,
                plugin_name=self.name,
                scope="global",
                scope_id=None,
                config_id=f"{self.name}.config",
            )
            if not cfg:
                cfg = resolve_plugin_config(
                    session=session,
                    plugin_name=self.name,
                    scope="global",
                    scope_id=None,
                    config_id=None,
                )
            if isinstance(cfg, dict) and cfg:
                clean_inputs = {**cfg, **base_config, **clean_inputs}
            elif base_config:
                clean_inputs = {**base_config, **clean_inputs}
        except Exception as exc:
            logger.warning(
                "EmbeddingsPlugin dispatch config load failed: %s", exc)

        logger.info(
            "EmbeddingsPlugin dispatch action=%s inputs.provider=%s inputs.remote_url=%s inputs.model=%s",
            action_name,
            clean_inputs.get("provider"),
            clean_inputs.get("remote_url"),
            clean_inputs.get("model_name") or clean_inputs.get(
                "default_model"),
        )

        return lotus_dispatch_action(
            result_id=f"{self.name}:{action_name}:{uuid4()}",
            plugin_name=self.name,
            action_name=action_name,
            inputs=clean_inputs,
            session=session,
            parent_execution_id=parent_execution_id,
        )

    def _apply_runtime_overrides(self, inputs: Dict[str, Any]) -> None:
        if not isinstance(inputs, dict):
            return
        for key in [
            "provider",
            "remote_url",
            "remote_timeout_s",
            "remote_video_mode",
            "default_model",
            "auto_batch_size",
            "auto_batch_wait_s",
        ]:
            if key in inputs and inputs.get(key) is not None:
                self.config[key] = inputs.get(key)

        # Lotus may merge config defaults into inputs; re-apply env so runtime
        # container configuration remains authoritative.
        self._apply_env_overrides()

        logger.info(
            "EmbeddingsPlugin applied overrides provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s default_model=%s",
            self.config.get("provider"),
            self.config.get("remote_url"),
            self.config.get("remote_timeout_s"),
            self.config.get("remote_video_mode"),
            self.config.get("default_model"),
        )

    def _load_runtime_config_from_session(self, session: Session) -> None:
        try:
            bind_url = None
            try:
                bind = session.get_bind()
                bind_url = str(getattr(bind, "url", None))
            except Exception:
                bind_url = None

            cfg = resolve_plugin_config(
                session=session,
                plugin_name=self.name,
                scope="global",
                scope_id=None,
                config_id=f"{self.name}.config",
            )
            if not cfg:
                cfg = resolve_plugin_config(
                    session=session,
                    plugin_name=self.name,
                    scope="global",
                    scope_id=None,
                    config_id=None,
                )
            if isinstance(cfg, dict) and cfg:
                self.config.update(cfg)
                logger.info(
                    "EmbeddingsPlugin loaded config (session) db=%s provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s default_model=%s",
                    bind_url,
                    self.config.get("provider"),
                    self.config.get("remote_url"),
                    self.config.get("remote_timeout_s"),
                    self.config.get("remote_video_mode"),
                    self.config.get("default_model"),
                )
        except Exception as exc:
            logger.warning(
                "EmbeddingsPlugin session config load failed: %s", exc)

    @property
    def actions(self) -> List[PluginAction]:
        return [
            PluginAction(
                name="generate_embedding",
                label="Generate Embedding (Batch)",
                description="Generate embeddings for specific artifacts.",
                inputs=["artifact_ids", "model_name",
                        "force", "queue_batch_size"],
                outputs=["count"],
                tier="core"
            ),
            PluginAction(
                name="queue_missing_embeddings",
                label="Queue Missing Embeddings",
                description="Queue jobs for artifacts missing embeddings for a model.",
                inputs=["model_name", "types", "limit",
                        "force", "queue_batch_size"],
                outputs=["count", "jobs"],
                requires_confirmation=True,
                tier="admin"
            ),
            PluginAction(
                name="generate_all",
                label="Generate All Embeddings",
                description="Scan all artifacts and generate missing embeddings.",
                command_args="embeddr-embeddings generate --all",
                requires_confirmation=True,
                tier="admin"
            )
        ]
        for cap in caps:
            data = cap.data or {}
            if isinstance(data, dict):
                ui = data.setdefault("ui", {})
                if isinstance(ui, dict):
                    ui.setdefault("iconUrl", LOGO_URL)
                    ui.setdefault("badge", "Embeddings")
                cap.data = data
        return caps

    def get_config_schema(self) -> Dict[str, Any]:
        return {
            "auto_load": {
                "type": "boolean",
                "default": False,
                "label": "Auto-load on startup"
            },
            "default_model": {
                "type": "string",
                "default": DEFAULT_EMBEDDING_MODEL,
                "label": "Default Embedding Model"
            },
            "provider": {
                "type": "string",
                "default": "local",
                "label": "Embedding Provider (local|remote)"
            },
            "remote_url": {
                "type": "string",
                "default": None,
                "label": "Remote Embedding Service URL"
            },
            "remote_endpoint": {
                "type": "string",
                "default": None,
                "label": "Remote Embedding Endpoint (optional)"
            },
            "remote_timeout_s": {
                "type": "number",
                "default": 120,
                "label": "Remote Timeout (seconds)"
            },
            "remote_video_mode": {
                "type": "string",
                "default": "bytes",
                "label": "Remote Video Mode (bytes|path)"
            },
            "auto_batch_size": {
                "type": "number",
                "default": 16,
                "label": "Auto-analysis batch size"
            },
            "auto_batch_wait_s": {
                "type": "number",
                "default": 2.0,
                "label": "Auto-analysis batch wait (seconds)"
            }
        }

    def get_config(self) -> Dict[str, Any]:
        return self.config

    def update_config(self, config: Dict[str, Any]) -> None:
        self.config.update(config)

    def _get_qwen_model(self):
        """
        Robustly loads the sibling qwen_model.py module.
        """
        try:
            # 1. Try relative import (standard if package loader works)
            from . import qwen_model
            # Development check: if module is stale (missing new attributes), reload it
            if not hasattr(qwen_model, "get_image_embeddings_batch"):
                import importlib
                logger.warning(
                    f"Reloading stale qwen_model (from relative import) for {self.name}...")
                importlib.reload(qwen_model)
            return qwen_model
        except (ImportError, ValueError):
            # 2. Try absolute path-based import (fallback)
            import sys
            import importlib.util
            import os

            # Check if already in sys.modules under a safe name
            safe_name = self.name.replace("-", "_").replace(".", "_")
            full_name = f"embeddr_plugins.{safe_name}.qwen_model"

            if full_name in sys.modules:
                mod = sys.modules[full_name]
                # Development check: if module is stale (missing new attributes), reload it
                if not hasattr(mod, "get_image_embeddings_batch"):
                    import importlib
                    logger.warning(f"Reloading stale module {full_name}...")
                    importlib.reload(mod)
                return mod

            current_dir = os.path.dirname(os.path.abspath(__file__))
            model_path = os.path.join(current_dir, "qwen_model.py")

            # Use full name if possible to maintain hierarchy
            spec = importlib.util.spec_from_file_location(
                full_name, model_path)
            qwen_model = importlib.util.module_from_spec(spec)
            sys.modules[full_name] = qwen_model
            spec.loader.exec_module(qwen_model)
            return qwen_model

    def _apply_env_overrides(self) -> None:
        env_provider = os.environ.get("EMBEDDR_EMBEDDINGS_PROVIDER")
        env_remote_url = os.environ.get("EMBEDDR_EMBEDDINGS_REMOTE_URL")
        env_remote_endpoint = os.environ.get(
            "EMBEDDR_EMBEDDINGS_REMOTE_ENDPOINT")
        env_timeout = os.environ.get("EMBEDDR_EMBEDDINGS_REMOTE_TIMEOUT_S")
        env_video_mode = os.environ.get("EMBEDDR_EMBEDDINGS_REMOTE_VIDEO_MODE")
        env_force_remote = os.environ.get("EMBEDDR_EMBEDDINGS_FORCE_REMOTE")
        env_default_model = os.environ.get("EMBEDDR_EMBEDDINGS_DEFAULT_MODEL")
        env_auto_load = os.environ.get("EMBEDDR_EMBEDDINGS_AUTO_LOAD")

        if env_provider:
            self.config["provider"] = env_provider
        if env_remote_url:
            self.config["remote_url"] = env_remote_url
        if env_remote_endpoint:
            self.config["remote_endpoint"] = env_remote_endpoint
        if env_timeout:
            try:
                self.config["remote_timeout_s"] = int(env_timeout)
            except Exception:
                pass
        if env_video_mode:
            self.config["remote_video_mode"] = env_video_mode
        if env_force_remote and env_force_remote.lower() in {"1", "true", "yes"}:
            self.config["provider"] = "remote"
        if env_default_model:
            self.config["default_model"] = env_default_model
        elif not self.config.get("default_model"):
            self.config["default_model"] = DEFAULT_EMBEDDING_MODEL
        if env_auto_load:
            self.config["auto_load"] = env_auto_load.lower() in {
                "1", "true", "yes", "y"
            }

    def _load_runtime_config(self) -> None:
        try:
            with Session(get_engine()) as sess:
                cfg = resolve_plugin_config(
                    session=sess,
                    plugin_name=self.name,
                    scope="global",
                    scope_id=None,
                    config_id=f"{self.name}.config",
                )
                if not cfg:
                    cfg = resolve_plugin_config(
                        session=sess,
                        plugin_name=self.name,
                        scope="global",
                        scope_id=None,
                        config_id=None,
                    )
            if cfg:
                self.config.update(cfg)
                logger.info(
                    "EmbeddingsPlugin loaded config (engine) provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s default_model=%s",
                    self.config.get("provider"),
                    self.config.get("remote_url"),
                    self.config.get("remote_timeout_s"),
                    self.config.get("remote_video_mode"),
                    self.config.get("default_model"),
                )
        except Exception as exc:
            logger.warning("EmbeddingsPlugin config load failed: %s", exc)

        # Env overrides to force runtime values when persisted config is stale.
        self._apply_env_overrides()

        logger.info(
            "EmbeddingsPlugin env overrides provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s default_model=%s",
            self.config.get("provider"),
            self.config.get("remote_url"),
            self.config.get("remote_timeout_s"),
            self.config.get("remote_video_mode"),
            self.config.get("default_model"),
        )

    def on_load(self, context: Optional[PluginContext] = None) -> None:
        self._load_runtime_config()

        provider = (self.config.get("provider") or "local").lower()
        logger.info(
            "EmbeddingsPlugin on_load called. provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s default_model=%s auto_load=%s",
            provider,
            self.config.get("remote_url"),
            self.config.get("remote_timeout_s"),
            self.config.get("remote_video_mode"),
            self.config.get("default_model"),
            self.config.get("auto_load"),
        )

        # Handlers for Lotus actions are registered centrally by plugin_loader.

        # Initialize resource tracking
        if context and context.resources and provider == "local":
            try:
                # Use robust loader
                qwen_model = self._get_qwen_model()
                qwen_model.initialize_resource_tracking(context.resources)
                logger.info("EmbeddingsPlugin initialized resource tracking.")
            except Exception as e:
                logger.error(
                    f"Failed to initialize qwen_model resource tracking: {e}")
        elif context and context.resources and provider == "remote":
            logger.info(
                "EmbeddingsPlugin skipping local model resource tracking (remote provider).")
        elif context and context.resources and provider == "disabled":
            logger.info(
                "EmbeddingsPlugin disabled: skipping local model resource tracking.")

        if context and context.bus:
            self.bus = context.bus
            logger.info("EmbeddingsPlugin connected to EventBus")

        # Use the capability registry to ensure only one embedding provider patches the core
        already_registered = False
        import embeddr_core.services.embedding as core_embedding
        if context and hasattr(context, "capability_registry"):
            reg = context.capability_registry
            logger.info(
                f"EmbeddingsPlugin capability registry keys: {list(reg.keys())}")
            # Check if any other plugin has already registered as an embedding provider
            if getattr(core_embedding.get_text_embedding, "_embeddr_provider", None):
                already_registered = True
                logger.info(
                    f"EmbeddingsPlugin existing embedding provider: {getattr(core_embedding.get_text_embedding, '_embeddr_provider', None)}")
            else:
                logger.info(
                    "EmbeddingsPlugin no embedding provider currently registered.")
        else:
            logger.info(
                "EmbeddingsPlugin no capability registry found in context.")

        if not already_registered:
            def _effective_model_name(candidate: Optional[str] = None) -> str:
                return str(
                    candidate
                    or self.config.get("default_model")
                    or DEFAULT_EMBEDDING_MODEL
                )

            provider = (self.config.get("provider") or "local").lower()
            if provider == "disabled":
                logger.info(
                    "EmbeddingsPlugin provider is disabled; registering no-op embedding provider.")

                def _disabled_get_text_embedding(*args, **kwargs):
                    return None
                _disabled_get_text_embedding._embeddr_provider = "embeddr-embeddings-disabled"

                def _disabled_get_image_embedding(*args, **kwargs):
                    return None
                _disabled_get_image_embedding._embeddr_provider = "embeddr-embeddings-disabled"

                def _disabled_get_image_embeddings_batch(image_bytes_list: List[bytes], *args, **kwargs):
                    return [None for _ in image_bytes_list]
                _disabled_get_image_embeddings_batch._embeddr_provider = "embeddr-embeddings-disabled"

                def _disabled_get_loaded_model_name(*args, **kwargs):
                    return "disabled"
                _disabled_get_loaded_model_name._embeddr_provider = "embeddr-embeddings-disabled"

                def _disabled_unload_model(*args, **kwargs):
                    return None
                _disabled_unload_model._embeddr_provider = "embeddr-embeddings-disabled"

                core_embedding.get_text_embedding = _disabled_get_text_embedding
                core_embedding.get_image_embedding = _disabled_get_image_embedding
                core_embedding.get_image_embeddings_batch = _disabled_get_image_embeddings_batch
                core_embedding.get_loaded_model_name = _disabled_get_loaded_model_name
                core_embedding.unload_model = _disabled_unload_model
                logger.info(
                    "EmbeddingsPlugin disabled provider patching complete.")
            elif provider == "remote":
                logger.info(
                    "EmbeddingsPlugin registering REMOTE embedding provider from plugin... remote_url=%s",
                    self.config.get("remote_url"),
                )

                def _remote_request(items: List[Dict[str, Any]], model_name: str):
                    remote_url = (self.config.get(
                        "remote_url") or "").strip()
                    timeout_s = int(self.config.get("remote_timeout_s") or 120)
                    remote_endpoint = (self.config.get(
                        "remote_endpoint") or "").strip()
                    if not remote_url:
                        raise RuntimeError(
                            "Remote embedding provider requires remote_url")

                    if remote_endpoint:
                        if remote_endpoint.startswith("http"):
                            target_url = remote_endpoint
                        else:
                            target_url = f"{remote_url.rstrip('/')}/{remote_endpoint.lstrip('/')}"
                    else:
                        parsed = urlparse(remote_url)
                        if parsed.path and parsed.path not in {"", "/"}:
                            target_url = remote_url
                        else:
                            target_url = f"{remote_url.rstrip('/')}/embed"
                    resp = requests.post(
                        target_url,
                        json={"model_name": model_name, "items": items},
                        timeout=timeout_s,
                    )
                    resp.raise_for_status()
                    data = resp.json() if resp.content else {}
                    return data.get("items", []) or []

                def _remote_get_text_embedding(*args, **kwargs):
                    text = None
                    model_name = kwargs.get("model_name") if kwargs else None
                    if args:
                        text = args[0]
                        if len(args) > 1 and not model_name:
                            model_name = args[1]
                    model_name = _effective_model_name(model_name)
                    if not text:
                        return None

                    try:
                        items = _remote_request([
                            {
                                "id": "text",
                                "type": "text",
                                "text": str(text),
                            }
                        ], model_name)
                        if items and items[0].get("vector") is not None:
                            return items[0]["vector"]
                    except Exception as e:
                        logger.warning(
                            "Remote text embedding failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_text_embedding(text, model_name=model_name)
                _remote_get_text_embedding._embeddr_provider = "embeddr-embeddings"

                def _remote_get_image_embedding(image_bytes: bytes, model_name: Optional[str] = None):
                    model_name = _effective_model_name(model_name)
                    try:
                        items = _remote_request([
                            {
                                "id": "image",
                                "type": "image",
                                "content_b64": base64.b64encode(image_bytes).decode("utf-8"),
                            }
                        ], model_name)
                        if items and items[0].get("vector") is not None:
                            return items[0]["vector"]
                    except Exception as e:
                        logger.warning(
                            "Remote image embedding failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_image_embedding(image_bytes, model_name=model_name)
                _remote_get_image_embedding._embeddr_provider = "embeddr-embeddings"

                def _remote_get_image_embeddings_batch(image_bytes_list: List[bytes], model_name: Optional[str] = None):
                    model_name = _effective_model_name(model_name)
                    try:
                        items = [
                            {
                                "id": str(i),
                                "type": "image",
                                "content_b64": base64.b64encode(b).decode("utf-8"),
                            }
                            for i, b in enumerate(image_bytes_list)
                        ]
                        results = _remote_request(items, model_name)
                        vector_map = {str(r.get("id")): r.get("vector")
                                      for r in results}
                        vectors = [vector_map.get(str(i))
                                   for i in range(len(image_bytes_list))]
                        if any(v is not None for v in vectors):
                            return vectors
                    except Exception as e:
                        logger.warning(
                            "Remote batch embedding failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_image_embeddings_batch(image_bytes_list, model_name=model_name)
                _remote_get_image_embeddings_batch._embeddr_provider = "embeddr-embeddings"

                def _remote_get_loaded_model_name(*args, **kwargs):
                    return f"remote:{self.config.get('remote_url')}"
                _remote_get_loaded_model_name._embeddr_provider = "embeddr-embeddings"

                def _remote_unload_model(*args, **kwargs):
                    return None
                _remote_unload_model._embeddr_provider = "embeddr-embeddings"

                core_embedding.get_text_embedding = _remote_get_text_embedding
                core_embedding.get_image_embedding = _remote_get_image_embedding
                core_embedding.get_image_embeddings_batch = _remote_get_image_embeddings_batch
                core_embedding.get_loaded_model_name = _remote_get_loaded_model_name
                core_embedding.unload_model = _remote_unload_model
                logger.info(
                    "EmbeddingsPlugin remote provider patching complete.")
            else:
                logger.info(
                    "EmbeddingsPlugin registering Qwen3-VL-Embedding provider from plugin (lazy, via capability registry)...")

                # ── Worker-aware proxy ──────────────────────────────
                # If a worker with embedding capability is connected,
                # transparently route calls through it instead of loading
                # the model locally.  Falls back to local on any failure.
                #
                # The endpoint path is discovered dynamically from the
                # worker's service manifest — no hardcoded "/embed".

                _EMBED_CAPABILITY = "features.embeddings.generate"

                def _find_worker_embed_url():
                    """Return (base_url, path) for the worker embed service, or (None, None)."""
                    try:
                        from embeddr.services.worker_registry import worker_registry
                        result = worker_registry.find_service_endpoint(
                            _EMBED_CAPABILITY)
                        if result:
                            return result
                        # Fallback: older workers without service manifest
                        url = worker_registry.find_worker_url_for_capability(
                            _EMBED_CAPABILITY)
                        if url:
                            return (url, "/embed")
                    except Exception:
                        pass
                    return (None, None)

                def _worker_text_embedding(text, model_name: Optional[str] = None):
                    model_name = _effective_model_name(model_name)
                    base_url, path = _find_worker_embed_url()
                    if base_url:
                        try:
                            resp = requests.post(
                                f"{base_url.rstrip('/')}{path}",
                                json={
                                    "model_name": model_name,
                                    "items": [{"id": "q", "type": "text", "text": str(text)}],
                                },
                                timeout=60,
                            )
                            resp.raise_for_status()
                            items = resp.json().get("items", [])
                            if items and items[0].get("vector") is not None:
                                logger.debug(
                                    "Text embedding served by worker at %s", base_url)
                                return items[0]["vector"]
                        except Exception as e:
                            logger.debug(
                                "Worker embed failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_text_embedding(text, model_name=model_name)
                _worker_text_embedding._embeddr_provider = "embeddr-embeddings"

                def _worker_image_embedding(image_bytes, model_name: Optional[str] = None):
                    model_name = _effective_model_name(model_name)
                    base_url, path = _find_worker_embed_url()
                    if base_url:
                        try:
                            b64 = base64.b64encode(image_bytes).decode("utf-8")
                            resp = requests.post(
                                f"{base_url.rstrip('/')}{path}",
                                json={
                                    "model_name": model_name,
                                    "items": [{"id": "img", "type": "image", "content_b64": b64}],
                                },
                                timeout=120,
                            )
                            resp.raise_for_status()
                            items = resp.json().get("items", [])
                            if items and items[0].get("vector") is not None:
                                return items[0]["vector"]
                        except Exception as e:
                            logger.debug(
                                "Worker embed failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_image_embedding(image_bytes, model_name=model_name)
                _worker_image_embedding._embeddr_provider = "embeddr-embeddings"

                def _worker_image_embeddings_batch(image_bytes_list, model_name: Optional[str] = None):
                    model_name = _effective_model_name(model_name)
                    base_url, path = _find_worker_embed_url()
                    if base_url:
                        try:
                            items_payload = [
                                {
                                    "id": str(i),
                                    "type": "image",
                                    "content_b64": base64.b64encode(b).decode("utf-8"),
                                }
                                for i, b in enumerate(image_bytes_list)
                            ]
                            resp = requests.post(
                                f"{base_url.rstrip('/')}{path}",
                                json={"model_name": model_name,
                                      "items": items_payload},
                                timeout=300,
                            )
                            resp.raise_for_status()
                            items = resp.json().get("items", [])
                            vec_map = {str(r.get("id")): r.get("vector")
                                       for r in items}
                            vectors = [vec_map.get(str(i)) for i in range(
                                len(image_bytes_list))]
                            if any(v is not None for v in vectors):
                                return vectors
                        except Exception as e:
                            logger.debug(
                                "Worker batch embed failed, falling back to local: %s", e)
                    return self._get_qwen_model().get_image_embeddings_batch(image_bytes_list, model_name=model_name)
                _worker_image_embeddings_batch._embeddr_provider = "embeddr-embeddings"

                # Lazy wrappers (model-info utilities don't need worker routing)
                def _get_loaded_model_name(*args, **kwargs):
                    return self._get_qwen_model().get_loaded_model_name(*args, **kwargs)
                _get_loaded_model_name._embeddr_provider = "embeddr-embeddings"

                def _unload_model(*args, **kwargs):
                    return self._get_qwen_model().unload_model(*args, **kwargs)
                _unload_model._embeddr_provider = "embeddr-embeddings"

                core_embedding.get_text_embedding = _worker_text_embedding
                core_embedding.get_image_embedding = _worker_image_embedding
                core_embedding.get_image_embeddings_batch = _worker_image_embeddings_batch
                core_embedding.get_loaded_model_name = _get_loaded_model_name
                core_embedding.unload_model = _unload_model
                logger.info(
                    "EmbeddingsPlugin embedding provider patching complete (worker-aware).")
        else:
            logger.info(
                "EmbeddingsPlugin embedding provider already registered, skipping patch.")

    def on_startup(self, context: Optional[PluginContext] = None) -> None:
        """
        Triggered when the server is fully up.
        """
        if not self.config.get("auto_load"):
            return
        provider = (self.config.get("provider") or "local").lower()
        if provider in {"remote", "disabled"}:
            logger.info("Skipping model auto-load: provider is %s.", provider)
            return

        # Check if a worker with embedding capabilities is already connected.
        # If so, skip local model loading — the worker handles it.
        try:
            from embeddr.services.worker_registry import worker_registry
            worker = worker_registry.find_worker_for_capability(
                "features.embeddings.generate")
            if worker:
                logger.info(
                    "Skipping model auto-load: worker '%s' provides embeddings.",
                    worker.name,
                )
                return
        except Exception:
            pass

        logger.info("Auto-loading default embedding model...")
        try:
            qwen_model = self._get_qwen_model()
            qwen_model.load_embedder(self.config.get("default_model"))
        except Exception as e:
            logger.error(f"Failed to auto-load model: {e}")

    def register_api(self, api: APIRouter) -> None:
        @api.get("/")
        def list_embeddings(
            limit: int = 50,
            offset: int = 0,
            session: Session = Depends(get_session)
        ):
            stmt = select(ArtifactEmbedding).limit(limit).offset(offset)
            embeddings = session.exec(stmt).all()
            return {
                "count": len(embeddings),
                # Use legacy query for count or func.count
                "total": session.query(ArtifactEmbedding).count(),
                "items": embeddings
            }

        @api.post("/generate")
        def generate_embeddings(
            req: EmbeddingRequest,
            background_tasks: BackgroundTasks,
            session: Session = Depends(get_session),
        ):
            clean_ids = [str(uid) for uid in req.artifact_ids]
            if not clean_ids:
                return {"status": "error", "message": "No artifact ids"}

            job_ids = []
            for i in range(0, len(clean_ids), req.queue_batch_size):
                chunk = clean_ids[i:i + req.queue_batch_size]
                res = self._dispatch_lotus_action(
                    session=session,
                    action_name="generate_embedding",
                    inputs={
                        "artifact_ids": chunk,
                        "model_name": req.model_name,
                        "force": req.force,
                        "batch_size": 4,
                    },
                )
                if res and res.get("execution_id"):
                    job_ids.append(str(res.get("execution_id")))

            return {"status": "queued", "count": len(clean_ids), "jobs": job_ids}

    def register_cli(self, cli: typer.Typer) -> None:
        @cli.command("generate")
        def generate_cmd(
            all: bool = typer.Option(
                False, "--all", help="Generate for all artifacts"),
            model: str = typer.Option(
                DEFAULT_EMBEDDING_MODEL, help="Model name"),
            batch_size: int = typer.Option(
                4, "--batch-size", "-b", help="Batch size for processing")
        ):
            """
            Generate embeddings for artifacts.
            """
            if all:
                msg = "Generating embeddings for ALL artifacts via CLI"
                logger.info(msg)

                with Session(get_engine()) as session:
                    artifacts = session.exec(select(Artifact)).all()
                    ids = [str(a.id) for a in artifacts]

                if not ids:
                    logger.info("No artifacts found in DB.")
                    logger.warning("No artifacts found to embed.")
                    return

                logger.info(
                    f"Found {len(ids)} artifacts. Starting processing...")

                # Setup CLI Progress Bar
                from rich.progress import Progress, SpinnerColumn, TextColumn, BarColumn, TaskProgressColumn, TimeRemainingColumn
                with Progress(
                    SpinnerColumn(),
                    TextColumn("[progress.description]{task.description}"),
                    BarColumn(),
                    TaskProgressColumn(),
                    TimeRemainingColumn(),
                    expand=True
                ) as progress:
                    task = progress.add_task(
                        f"Embedding ({len(ids)} items)", total=len(ids))

                    def cli_progress_cb(current, total, message):
                        progress.update(
                            task, completed=current, description=f"Embedding: {message}")

                    self._process_embeddings(
                        ids, model, progress_callback=cli_progress_cb, batch_size=batch_size)
            else:
                logger.info("Please specify artifacts or --all")

        @cli.command("queue-missing")
        def queue_missing_cmd(
            model: str = typer.Option(
                DEFAULT_EMBEDDING_MODEL, help="Model name"),
            limit: int = typer.Option(5000, help="Max artifacts to queue"),
            types: List[str] = typer.Option(
                ["image", "video"], help="Artifact types"),
            batch_size: int = typer.Option(50, help="Queue batch size"),
            force: bool = typer.Option(
                False, "--force", help="Queue all even if embedded"),
        ):
            """Queue jobs for missing embeddings."""
            inputs = {
                "model_name": model,
                "limit": limit,
                "types": types,
                "queue_batch_size": batch_size,
                "force": force,
            }
            res = self.execute("queue_missing_embeddings", None, inputs)
            logger.info("Queue missing embeddings: %s", res)

    def _process_embeddings(self, artifact_ids: List[str], model_name: str, force_recompute: bool = False, progress_callback: Optional[Callable] = None, batch_size: int = 4, job_context: Optional[JobContext] = None):
        # Always refresh config so UI/DB changes are picked up for queued jobs.
        try:
            self._load_runtime_config()
        except Exception as exc:
            logger.warning(
                "EmbeddingsPlugin failed to refresh config: %s", exc)

        if job_context is not None and hasattr(job_context, "session"):
            try:
                self._load_runtime_config_from_session(job_context.session)
            except Exception as exc:
                logger.warning(
                    "EmbeddingsPlugin failed to refresh config from session: %s", exc)

        if job_context is not None and hasattr(job_context, "inputs"):
            try:
                self._apply_runtime_overrides(job_context.inputs)
            except Exception as exc:
                logger.warning(
                    "EmbeddingsPlugin failed to apply job inputs: %s", exc)

        msg = f"Starting embedding generation for {len(artifact_ids)} artifacts using {model_name} (Force: {force_recompute})..."
        logger.info(msg)
        if job_context:
            job_context.log(msg)

        # Emit start event
        if self.bus:
            self.bus.publish(EmbeddrEvent(
                event_type="embeddings.started",
                source=self.name,
                payload={
                    "total": len(artifact_ids),
                    "model": model_name
                },
                timestamp=time.time()
            ))

        effective_config = dict(self.config)
        if job_context is not None and hasattr(job_context, "inputs"):
            inputs = job_context.inputs
            if isinstance(inputs, dict):
                for key in [
                    "provider",
                    "remote_url",
                    "remote_timeout_s",
                    "remote_video_mode",
                    "default_model",
                ]:
                    if key in inputs and inputs.get(key) is not None:
                        effective_config[key] = inputs.get(key)

        provider = (effective_config.get("provider") or "local").lower()
        remote_url = (effective_config.get("remote_url") or "").rstrip("/")
        remote_timeout_s = int(effective_config.get("remote_timeout_s") or 120)
        remote_video_mode = (effective_config.get(
            "remote_video_mode") or "bytes").lower()

        logger.warning(
            "EmbeddingsPlugin processing provider=%s remote_url=%s remote_timeout_s=%s remote_video_mode=%s model=%s count=%s",
            provider,
            remote_url,
            remote_timeout_s,
            remote_video_mode,
            model_name,
            len(artifact_ids),
        )

        # Get the model instance only for local mode
        qwen_model = None
        if provider != "remote":
            qwen_model = self._get_qwen_model()

        total = len(artifact_ids)
        processed = 0
        total_candidates = 0
        total_payload_items = 0
        total_vectors_saved = 0
        total_remote_calls = 0
        total_missing_artifacts = 0
        total_existing_embeddings = 0
        total_missing_files = 0
        total_download_failures = 0

        # Helper to chunk list
        def chunker(seq, size):
            return (seq[pos:pos + size] for pos in range(0, len(seq), size))

        def update_progress(current, total_count, message):
            if progress_callback:
                progress_callback(current, total_count, message)
            if job_context:
                job_context.log(message)
            if self.bus:
                self.bus.publish(EmbeddrEvent(
                    event_type="embeddings.progress",
                    source=self.name,
                    payload={
                        "current": current,
                        "total": total_count,
                        "percent": (current / total_count) * 100 if total_count > 0 else 0,
                        "message": message
                    },
                    timestamp=time.time()
                ))
            if current % 10 == 0 or current == total_count:
                logger.info(message)

        with Session(get_engine()) as type_session:
            vision_types = _collect_descendant_type_names_lower(
                type_session, {"image", "video"})
            type_caps = _build_type_capability_map_lower(type_session)

        for batch_ids in chunker(artifact_ids, batch_size):
            # 1. READ PHASE: Fetch metadata and resolve paths (Short DB Transaction)
            batch_items = []
            with Session(get_engine()) as session:
                for aid_str in batch_ids:
                    try:
                        aid = UUID(aid_str)
                    except ValueError:
                        continue

                    # fetch artifact
                    artifact = session.get(Artifact, aid)
                    if not artifact:
                        total_missing_artifacts += 1
                        continue

                    media_kind = _artifact_media_kind(
                        artifact,
                        vision_types=vision_types,
                        type_caps=type_caps,
                    )
                    if media_kind is None:
                        total_missing_files += 1
                        continue

                    # Check if already exists (unless force)
                    if not force_recompute:
                        existing = session.exec(select(ArtifactEmbedding).where(
                            ArtifactEmbedding.artifact_id == aid,
                            ArtifactEmbedding.model_name == model_name
                        )).first()
                        if existing:
                            total_existing_embeddings += 1
                            continue

                    # Resolve path (borrowing logic from core)
                    fpath = resolve_uri(artifact.uri)

                    if not fpath or not os.path.exists(fpath):
                        blob = session.exec(
                            select(ArtifactBlob)
                            .where(ArtifactBlob.artifact_id == aid)
                            .order_by(col(ArtifactBlob.created_at).desc())
                        ).first()
                        if blob:
                            resolved = storage_service.resolve_blob(
                                blob, purpose="original")
                            if resolved and resolved.get("ok") and resolved.get("url"):
                                fpath = resolved.get("url")

                    # Try thumbnail for speed
                    if media_kind == "image":
                        preview = session.exec(
                            select(ArtifactPreview)
                            .where(ArtifactPreview.artifact_id == artifact.id)
                            .where(ArtifactPreview.preview_type == "thumbnail")
                            .order_by(ArtifactPreview.created_at.desc())
                        ).first()
                        if preview and preview.uri:
                            p_path = resolve_uri(preview.uri) or preview.uri
                            if os.path.exists(p_path):
                                fpath = p_path

                    external_preview = None
                    try:
                        external_preview = (artifact.metadata_json or {}).get(
                            "external", {}).get("preview_url")
                    except Exception:
                        external_preview = None

                    # --- Text artifacts: extract content from metadata/annotations ---
                    if media_kind == "text":
                        text_content = ""
                        meta = artifact.metadata_json if isinstance(artifact.metadata_json, dict) else {}
                        for tkey in ("text_content", "content", "text", "description"):
                            val = meta.get(tkey)
                            if isinstance(val, str) and val.strip():
                                text_content = val.strip()
                                break
                        # Fallback: check ArtifactAnnotation
                        if not text_content:
                            from embeddr_core.models.artifact_annotation import ArtifactAnnotation as _AA
                            ann = session.exec(
                                select(_AA)
                                .where(_AA.artifact_id == aid)
                                .order_by(col(_AA.created_at).desc())
                            ).first()
                            if ann and ann.text:
                                text_content = ann.text.strip()
                        if text_content:
                            batch_items.append({
                                "id": aid,
                                "text": text_content,
                                "type": "text",
                            })
                        else:
                            total_missing_files += 1
                    elif fpath and os.path.exists(fpath):
                        batch_items.append({
                            "id": aid,
                            "path": fpath,
                            "type": media_kind,
                        })
                    elif media_kind == "image":
                        preview_url = None
                        if external_preview and external_preview.startswith("http"):
                            preview_url = external_preview
                        elif fpath and fpath.startswith("http"):
                            preview_url = fpath
                        if preview_url:
                            content = _download_remote_bytes(
                                preview_url,
                                timeout_s=remote_timeout_s,
                            )
                            if content:
                                batch_items.append({
                                    "id": aid,
                                    "bytes": content,
                                    "type": media_kind,
                                })
                            else:
                                total_download_failures += 1
                        else:
                            total_missing_files += 1
                    elif media_kind == "video" and fpath and fpath.startswith("http"):
                        batch_items.append({
                            "id": aid,
                            "path": fpath,
                            "type": media_kind,
                            "is_remote": True,
                        })
                    else:
                        total_missing_files += 1

            total_candidates += len(batch_items)

            # If nothing to process in this batch
            if not batch_items:
                processed += len(batch_ids)
                update_progress(processed, total,
                                f"Skipped batch (already done or invalid)")
                continue

            # 2. INFERENCE PHASE: Read files and Run Model (No DB Connection)
            images_bytes = []
            image_items_valid = []
            video_paths = []
            video_items_valid = []
            video_bytes = []
            video_items_bytes = []
            text_items = []

            for item in batch_items:
                if item['type'] == 'text':
                    text_items.append(item)
                    continue
                if item['type'] == 'video':
                    if provider == "remote" and remote_video_mode == "bytes":
                        try:
                            if item.get("path") and item["path"].startswith("http"):
                                content = _download_remote_bytes(
                                    item["path"], timeout_s=remote_timeout_s)
                                if content:
                                    video_bytes.append(content)
                                    video_items_bytes.append(item)
                                else:
                                    total_download_failures += 1
                            else:
                                with open(item['path'], "rb") as f:
                                    video_bytes.append(f.read())
                                    video_items_bytes.append(item)
                        except Exception as e:
                            logger.error(
                                "Failed to read %s: %s",
                                item.get("path") or item.get(
                                    "id") or "<bytes>",
                                e,
                            )
                    else:
                        video_paths.append(item['path'])
                        video_items_valid.append(item)
                else:
                    try:
                        if item.get("bytes"):
                            images_bytes.append(item["bytes"])
                            image_items_valid.append(item)
                        else:
                            with open(item['path'], "rb") as f:
                                images_bytes.append(f.read())
                                image_items_valid.append(item)
                    except Exception as e:
                        logger.error(
                            "Failed to read %s: %s",
                            item.get("path") or item.get("id") or "<bytes>",
                            e,
                        )

            if provider == "remote":
                if not remote_url:
                    logger.error(
                        "Remote embedding provider selected but remote_url is not configured (provider=%s remote_url=%s).",
                        provider,
                        remote_url,
                    )
                    processed += len(batch_ids)
                    update_progress(processed, total,
                                    "Remote embedding skipped: no remote_url")
                    continue

                try:
                    payload_items: List[Dict[str, Any]] = []

                    for idx, item in enumerate(image_items_valid):
                        payload_items.append({
                            "id": str(item["id"]),
                            "type": "image",
                            "content_b64": base64.b64encode(images_bytes[idx]).decode("utf-8"),
                        })

                    for idx, item in enumerate(video_items_valid):
                        payload_items.append({
                            "id": str(item["id"]),
                            "type": "video",
                            "path": item["path"],
                        })

                    for idx, item in enumerate(video_items_bytes):
                        payload_items.append({
                            "id": str(item["id"]),
                            "type": "video",
                            "content_b64": base64.b64encode(video_bytes[idx]).decode("utf-8"),
                        })

                    if not payload_items:
                        processed += len(batch_ids)
                        update_progress(processed, total, "Remote batch empty")
                        continue

                    update_progress(
                        processed,
                        total,
                        f"Remote embedding batch ({len(payload_items)} items)..."
                    )

                    total_payload_items += len(payload_items)
                    total_remote_calls += 1

                    logger.warning(
                        "EmbeddingsPlugin remote request url=%s items=%s",
                        f"{remote_url}/embed",
                        len(payload_items),
                    )

                    resp = requests.post(
                        f"{remote_url}/embed",
                        json={
                            "model_name": model_name,
                            "items": payload_items,
                        },
                        timeout=remote_timeout_s,
                    )
                    resp.raise_for_status()
                    data = resp.json() if resp.content else {}
                    result_items = data.get("items", []) or []

                    logger.warning(
                        "EmbeddingsPlugin remote response items=%s batch_items=%s",
                        len(result_items),
                        len(batch_items),
                    )

                    vector_map: Dict[str, Any] = {
                        str(r.get("id")): r.get("vector") for r in result_items
                    }

                    # 3. WRITE PHASE: Save embeddings (Short DB Transaction)
                    with Session(get_engine()) as session:
                        for item in batch_items:
                            vector = vector_map.get(str(item["id"]))
                            if vector is None:
                                continue
                            if force_recompute:
                                existing = session.exec(select(ArtifactEmbedding).where(
                                    ArtifactEmbedding.artifact_id == item['id'],
                                    ArtifactEmbedding.model_name == model_name
                                )).all()
                                for e in existing:
                                    session.delete(e)

                            new_emb = ArtifactEmbedding(
                                artifact_id=item['id'],
                                model_name=model_name,
                                vector_json=vector,
                                space="visual",
                                plugin_name=self.name,
                                vector_dim=len(vector) if hasattr(
                                    vector, "__len__") else 0,
                            )
                            session.add(new_emb)
                            session.flush()
                            total_vectors_saved += 1
                            upsert_feature_ref(
                                session=session,
                                artifact_id=item['id'],
                                feature_type="embedding",
                                name=build_feature_name(model_name, "visual"),
                                storage_kind="sql_artifact_embedding",
                                storage_ref={"embedding_id": str(new_emb.id)},
                                producer_plugin=self.name,
                                model_name=model_name,
                                space="visual",
                                vector_dim=len(vector) if hasattr(
                                    vector, "__len__") else 0,
                            )
                        session.commit()
                except Exception as e:
                    logger.error(f"Remote embedding failed: {e}")

                processed += len(batch_ids)
                if job_context:
                    job_context.set_progress(
                        int((processed / total) * 100),
                        f"Processed {processed}/{total} (Remote)"
                    )
                if not job_context and (processed % 5 == 0 or processed == total):
                    logger.info(f"Processed {processed}/{total}")
                continue

            if qwen_model is None:
                qwen_model = self._get_qwen_model()

            # Process Images
            if image_items_valid:
                try:
                    logger.info(
                        "Processing image batch: %s",
                        [i.get("path") or i.get("id")
                         for i in image_items_valid],
                    )
                    update_progress(
                        processed, total, f"Inferencing batch of {len(image_items_valid)} images...")
                    embeddings = qwen_model.get_image_embeddings_batch(
                        images_bytes, model_name=model_name)

                    # 3. WRITE PHASE: Save embeddings (Short DB Transaction)
                    with Session(get_engine()) as session:
                        for idx, vector in enumerate(embeddings):
                            if vector is None:
                                continue
                            item = image_items_valid[idx]
                            # Clean up old ones if forcing
                            if force_recompute:
                                existing = session.exec(select(ArtifactEmbedding).where(
                                    ArtifactEmbedding.artifact_id == item['id'],
                                    ArtifactEmbedding.model_name == model_name
                                )).all()
                                for e in existing:
                                    session.delete(e)

                            new_emb = ArtifactEmbedding(
                                artifact_id=item['id'],
                                model_name=model_name,
                                vector_json=vector.tolist() if hasattr(vector, 'tolist') else vector,
                                space="visual",  # default for qwen vision
                                plugin_name=self.name,
                                vector_dim=len(vector)
                            )
                            session.add(new_emb)
                            session.flush()
                            total_vectors_saved += 1
                            upsert_feature_ref(
                                session=session,
                                artifact_id=item['id'],
                                feature_type="embedding",
                                name=build_feature_name(model_name, "visual"),
                                storage_kind="sql_artifact_embedding",
                                storage_ref={"embedding_id": str(new_emb.id)},
                                producer_plugin=self.name,
                                model_name=model_name,
                                space="visual",
                                vector_dim=len(vector),
                            )
                        session.commit()
                except Exception as e:
                    logger.error(
                        "Inference/Save failed for image batch: %s", e)

            # Process Videos
            if video_items_valid:
                try:
                    logger.info(
                        f"Processing video batch: {[v['path'] for v in video_items_valid]}")
                    update_progress(
                        processed, total, f"Inferencing batch of {len(video_items_valid)} videos...")
                    embeddings = qwen_model.get_video_embeddings_batch(
                        video_paths, model_name=model_name)

                    with Session(get_engine()) as session:
                        for idx, vector in enumerate(embeddings):
                            if vector is None:
                                continue
                            item = video_items_valid[idx]
                            if force_recompute:
                                existing = session.exec(select(ArtifactEmbedding).where(
                                    ArtifactEmbedding.artifact_id == item['id'],
                                    ArtifactEmbedding.model_name == model_name
                                )).all()
                                for e in existing:
                                    session.delete(e)

                            new_emb = ArtifactEmbedding(
                                artifact_id=item['id'],
                                model_name=model_name,
                                vector_json=vector.tolist() if hasattr(vector, 'tolist') else vector,
                                space="visual",
                                plugin_name=self.name,
                                vector_dim=len(vector)
                            )
                            session.add(new_emb)
                            session.flush()
                            total_vectors_saved += 1
                            upsert_feature_ref(
                                session=session,
                                artifact_id=item['id'],
                                feature_type="embedding",
                                name=build_feature_name(model_name, "visual"),
                                storage_kind="sql_artifact_embedding",
                                storage_ref={"embedding_id": str(new_emb.id)},
                                producer_plugin=self.name,
                                model_name=model_name,
                                space="visual",
                                vector_dim=len(vector),
                            )
                        session.commit()
                except Exception as e:
                    logger.error(f"Inference/Save failed for video batch: {e}")

            # Process Text artifacts
            if text_items:
                import embeddr_core.services.embedding as core_embedding
                try:
                    logger.info(
                        "Processing text batch: %s items",
                        len(text_items),
                    )
                    update_progress(
                        processed, total, f"Embedding {len(text_items)} text artifacts...")

                    text_vectors = []
                    for item in text_items:
                        text = item.get("text", "")
                        if not text:
                            text_vectors.append(None)
                            continue
                        # Truncate very long texts to avoid model overflow
                        if len(text) > 8000:
                            text = text[:8000]
                        vec = core_embedding.get_text_embedding(
                            text, model_name=model_name)
                        text_vectors.append(vec)

                    with Session(get_engine()) as session:
                        for idx, vector in enumerate(text_vectors):
                            if vector is None:
                                continue
                            item = text_items[idx]
                            if force_recompute:
                                existing = session.exec(select(ArtifactEmbedding).where(
                                    ArtifactEmbedding.artifact_id == item['id'],
                                    ArtifactEmbedding.model_name == model_name
                                )).all()
                                for e in existing:
                                    session.delete(e)

                            vec_list = vector.tolist() if hasattr(vector, 'tolist') else (
                                list(vector) if not isinstance(vector, list) else vector
                            )
                            new_emb = ArtifactEmbedding(
                                artifact_id=item['id'],
                                model_name=model_name,
                                vector_json=vec_list,
                                space="visual",
                                plugin_name=self.name,
                                vector_dim=len(vec_list),
                            )
                            session.add(new_emb)
                            session.flush()
                            total_vectors_saved += 1
                            upsert_feature_ref(
                                session=session,
                                artifact_id=item['id'],
                                feature_type="embedding",
                                name=build_feature_name(model_name, "visual"),
                                storage_kind="sql_artifact_embedding",
                                storage_ref={"embedding_id": str(new_emb.id)},
                                producer_plugin=self.name,
                                model_name=model_name,
                                space="visual",
                                vector_dim=len(vec_list),
                            )
                        session.commit()
                except Exception as e:
                    logger.error("Inference/Save failed for text batch: %s", e)

            processed += len(batch_ids)
            if job_context:
                job_context.set_progress(
                    int((processed / total) * 100),
                    f"Processed {processed}/{total} (Images: {len(image_items_valid)}, Videos: {len(video_items_valid)}, Text: {len(text_items)})"
                )

            # Simple fallback if no context but we want console logs
            if not job_context and (processed % 5 == 0 or processed == total):
                logger.info(f"Processed {processed}/{total}")

        # Emit complete event
        if self.bus:
            self.bus.publish(EmbeddrEvent(
                event_type="embeddings.completed",
                source=self.name,
                payload={
                    "total": len(artifact_ids),
                    "model": model_name
                },
                timestamp=time.time()
            ))

        logger.warning(
            "EmbeddingsPlugin summary total=%s processed=%s candidates=%s payload_items=%s vectors_saved=%s remote_calls=%s",
            total,
            processed,
            total_candidates,
            total_payload_items,
            total_vectors_saved,
            total_remote_calls,
        )

        logger.warning(
            "EmbeddingsPlugin summary missing_artifacts=%s existing_embeddings=%s missing_files=%s download_failures=%s",
            total_missing_artifacts,
            total_existing_embeddings,
            total_missing_files,
            total_download_failures,
        )

        logger.info("Embedding generation complete.")

        if self.bus:
            # Ensure artifact_ids are strings for the event payload
            safe_artifact_ids = [str(aid) for aid in artifact_ids]
            self.bus.publish(EmbeddrEvent(
                event_type="embeddings.generated",
                source=self.name,
                payload={
                    "model_name": model_name,
                    "count": len(safe_artifact_ids),
                    "artifact_ids": safe_artifact_ids
                }
            ))

    # def handle_artifact_created(self, event: EmbeddrEvent):
    #     logger.info(f"Saw new artifact: {event.payload.get('id')}")


def embedding_job_handler(context: JobContext):
    inputs = context.inputs
    artifact_ids = inputs.get("artifact_ids") or []
    if inputs.get("artifact_id"):
        artifact_ids.append(inputs.get("artifact_id"))

    if not artifact_ids:
        context.log("No artifact IDs provided")
        return

    # De-duplicate
    artifact_ids = list(set(artifact_ids))

    plugin = EmbeddingsPlugin()
    plugin._load_runtime_config()

    model_name = inputs.get("model_name") or plugin.config.get(
        "default_model", DEFAULT_EMBEDDING_MODEL)
    force = inputs.get("force", False)
    batch_size = int(inputs.get("batch_size") or 4)

    plugin._process_embeddings(
        [str(i) for i in artifact_ids],
        model_name=model_name,
        force_recompute=force,
        batch_size=batch_size,
        job_context=context
    )


def queue_missing_embeddings_job_handler(context: JobContext):
    plugin = EmbeddingsPlugin()
    plugin._load_runtime_config()
    return plugin.execute(
        "queue_missing_embeddings",
        context.execution_id,
        context.inputs,
        context=context,
    )


# Fallback registration in case startup hooks are skipped
ExecutionSpine.register_handler(
    "features.embeddings.generate", embedding_job_handler)
ExecutionSpine.register_handler(
    "generate_embedding", embedding_job_handler)
ExecutionSpine.register_handler(
    "queue_missing_embeddings", queue_missing_embeddings_job_handler)
ExecutionSpine.register_handler(
    "features.embeddings.backfill", queue_missing_embeddings_job_handler)
