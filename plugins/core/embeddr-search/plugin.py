from typing import List, Optional, Any, Dict, Set
import os

import logging
from uuid import UUID
from datetime import datetime
from embeddr_core import lotus
from embeddr_core.models.lotus import LotusCapability, LotusSlot
from embeddr_core.plugin_utils import brand_capabilities
from fastapi import APIRouter, Depends
from sqlmodel import Session, select, or_
from pydantic import BaseModel

from embeddr_core.plugin_interface import (
    EmbeddrPlugin,
    PluginIntent,
    PluginContext,
    EmbeddrEvent,
)
from embeddr_core.models.artifact import Artifact
from embeddr_core.models.artifact_type import ArtifactType
from embeddr_core.models.artifact_relation import ArtifactRelation
from embeddr_core.models.artifact_lineage import ArtifactLineage
from embeddr_core.models.artifact_embedding import ArtifactEmbedding
from embeddr_core.services.vector_store import VectorStoreService
import embeddr_core.services.embedding as core_embedding
from embeddr_core.services.config_service import resolve_plugin_config
from embeddr.db.session import get_engine
from embeddr.db.session import get_session
from .models import SearchTextInput, SearchSimilarInput


logger = logging.getLogger(__name__)

LOGO_URL = "/embeddr-search/static/assets/logo.ico"


# Request/Response Models


class SearchRequest(BaseModel):
    query: str
    limit: int = 50
    offset: int = 0
    skip: Optional[int] = None
    embedding_set_id: Optional[str] = None
    model_name: Optional[str] = None
    space: str = "visual"
    vector_dim: Optional[int] = None
    modality: Optional[str] = None
    preprocess: Optional[str] = None
    metric: Optional[str] = None
    scope: Optional[str] = None


class SimilarSearchRequest(BaseModel):
    artifact_id: UUID
    limit: int = 50
    offset: int = 0
    skip: Optional[int] = None
    embedding_set_id: Optional[str] = None
    model_name: Optional[str] = None
    space: str = "visual"
    vector_dim: Optional[int] = None
    modality: Optional[str] = None
    preprocess: Optional[str] = None
    metric: Optional[str] = None
    scope: Optional[str] = None


class SearchResultItem(BaseModel):
    id: UUID
    score: float


class SearchResponse(BaseModel):
    items: List[SearchResultItem]
    count: int


class SearchConfig(BaseModel):
    default_model: str = "openai/clip-vit-base-patch32"
    default_space: str = "visual"


class SearchPlugin(EmbeddrPlugin):
    def __init__(self):
        self.vector_service = None
        self.resources = None
        self.embeddings_config: Dict[str, Any] = {}
        self.config = {
            "default_model": "openai/clip-vit-base-patch32",
            "default_space": "visual",
        }

    @property
    def name(self) -> str:
        return "embeddr-search"

    @property
    def version(self) -> str:
        return "0.1.3"

    @property
    def intents(self) -> List[PluginIntent]:
        return [
            PluginIntent.REGISTER_API,
            PluginIntent.DATABASE_ACCESS,
            PluginIntent.PROVIDE_SEARCH,
            PluginIntent.REGISTER_CAPABILITY,
        ]

    def register_lotus(self) -> List[LotusCapability]:
        p = self.name
        v = self.version

        return brand_capabilities(
            [
                lotus.Config(
                    id=f"{self.name}.config",
                    title="Search Configuration",
                    description="Configure default model and embedding space for search.",
                    plugin=self.name,
                    version=self.version,
                    tags=["search", "configuration"],
                    input={
                        "model": "embeddr_plugins.embeddr_search.plugin:SearchConfig",
                        "schema": SearchConfig.model_json_schema(),
                        "ui": {
                            "order": ["default_model", "default_space"],
                            "widgets": {
                                "default_model": "text",
                                "default_space": "text",
                            },
                        },
                        "defaults": SearchConfig().model_dump(),
                    },
                ),
                lotus.Action(
                    id="search.text",
                    title="Search (Text)",
                    description="Search for artifacts using natural language text query via vector embeddings.",
                    plugin=p,
                    version=v,
                    tags=["search", "embedding", "vector", "text"],
                    action="search.text",
                    expose={"api": True, "mcp": False, "cli": True, "lotus": True},
                    exec={"mode": "sync", "emit_events": False},
                    input={
                        "model": "embeddr_plugins.embeddr_search.models:SearchTextInput",
                        "schema": SearchTextInput.model_json_schema(),
                    },
                    slot=LotusSlot.SEARCH_TEXT,
                ),
                lotus.Action(
                    id="search.similar",
                    title="Search (Similar)",
                    description="Find similar artifacts from an artifact_id.",
                    plugin=p,
                    version=v,
                    tags=["search", "vector"],
                    action="search.similar",
                    expose={"api": True, "mcp": False, "cli": True, "lotus": True},
                    exec={"mode": "sync", "emit_events": False},
                    input={
                        "model": "embeddr_plugins.embeddr_search.models:SearchSimilarInput",
                        "schema": SearchSimilarInput.model_json_schema(),
                    },
                    slot=LotusSlot.SEARCH_SIMILAR,
                ),
            ],
            icon_url=LOGO_URL,
            badge="Search",
        )

    def execute(
        self,
        action_name: str,
        execution_id: Any,
        inputs: Dict[str, Any],
        context: Optional[PluginContext] = None,
    ) -> Dict[str, Any]:
        if action_name == "search.text":
            obj = SearchTextInput.model_validate(inputs or {})
            return self._search_text(**obj.model_dump())
        if action_name == "search.similar":
            obj = SearchSimilarInput.model_validate(inputs or {})
            return self._search_similar(**obj.model_dump())
        raise ValueError(f"Unknown action: {action_name}")

    def get_config_schema(self) -> Dict[str, Any]:
        return {
            "default_model": {
                "type": "string",
                "default": "openai/clip-vit-base-patch32",
                "label": "Default Search Model"
            },
            "default_space": {
                "type": "string",
                "default": "visual",
                "label": "Embedding Space"
            }
        }

    def get_config(self) -> Dict[str, Any]:
        return self.config

    def update_config(self, config: Dict[str, Any]) -> None:
        self.config.update(config)

    def on_load(self, context: Optional[PluginContext] = None) -> None:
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
        except Exception as exc:
            logger.warning("SearchPlugin config load failed: %s", exc)

        try:
            with Session(get_engine()) as sess:
                emb_cfg = resolve_plugin_config(
                    session=sess,
                    plugin_name="embeddr-embeddings",
                    scope="global",
                    scope_id=None,
                    config_id="embeddr-embeddings.config",
                )
                if not emb_cfg:
                    emb_cfg = resolve_plugin_config(
                        session=sess,
                        plugin_name="embeddr-embeddings",
                        scope="global",
                        scope_id=None,
                        config_id=None,
                    )
            if emb_cfg:
                self.embeddings_config = emb_cfg
        except Exception as exc:
            logger.warning(
                "SearchPlugin embeddings config load failed: %s", exc)

        # Initialize VectorStoreService with a factory that returns a Session
        engine = get_engine()
        self.vector_service = VectorStoreService(lambda: Session(engine))
        logger.info("SearchPlugin: VectorStoreService initialized")

        if context:
            if context.resources:
                self.resources = context.resources
            if context.bus:
                self.bus = context.bus
                self.bus.subscribe("embeddings.generated",
                                   self._on_embeddings_generated)
                self.bus.subscribe("embeddings.completed",
                                   self._on_embeddings_generated)

        # Check capability_registry for search/indexer providers
        registry = getattr(context, "capability_registry", None)
        if context and registry:
            providers = registry.get(
                PluginIntent.PROVIDE_SEARCH, [])
            if providers:
                logger.info(
                    f"SearchPlugin: Found search providers: {[p.name for p in providers]}")
            else:
                logger.debug(
                    "SearchPlugin: No additional search providers in registry.")
        else:
            logger.debug(
                "SearchPlugin: No capability registry available in context.")

        logger.info(
            "SearchPlugin loaded. config=%s embeddings_config=%s",
            self.config,
            self.embeddings_config,
        )

    def _on_embeddings_generated(self, event: EmbeddrEvent):
        if not self.vector_service:
            return
        payload = event.payload or {}
        model_name = payload.get("model") or payload.get("model_name")
        space = payload.get("space") or self.config.get(
            "default_space") or "visual"
        try:
            if model_name:
                self.vector_service.invalidate_cache(
                    model_name=model_name, space=space)
                if space != "visual":
                    self.vector_service.invalidate_cache(
                        model_name=model_name, space="visual")
                if space != "default":
                    self.vector_service.invalidate_cache(
                        model_name=model_name, space="default")
            else:
                self.vector_service.invalidate_cache()
        except Exception as exc:
            logger.debug("SearchPlugin cache invalidation failed: %s", exc)

    def on_startup(self, context: Optional[PluginContext] = None) -> None:
        """
        No-op startup for now.
        """
        pass

    def _resolve_model(self, model_name: Optional[str]) -> str:
        # Request -> env override -> most-used model in DB -> config default -> fallback
        if model_name:
            return model_name

        env_default = (os.environ.get(
            "EMBEDDR_EMBEDDINGS_DEFAULT_MODEL") or "").strip()
        if env_default:
            return env_default

        # Check what model was actually used to generate embeddings in the DB.
        # This is the only reliable source — get_loaded_model_name() reflects
        # the last provider registered (may be Qwen) even if embeddings were
        # generated with clip.
        try:
            from embeddr_core.models.artifact_feature import ArtifactEmbedding
            engine = get_engine()
            with Session(engine) as sess:
                row = sess.exec(
                    select(ArtifactEmbedding.model_name)
                    .order_by(ArtifactEmbedding.created_at.desc())
                    .limit(1)
                ).first()
                if row and isinstance(row, str) and row.strip():
                    return row.strip()
        except Exception:
            pass

        emb_default = (self.embeddings_config or {}).get("default_model")
        if emb_default:
            return emb_default

        return self.config.get("default_model", "openai/clip-vit-base-patch32")

    def _resolve_space(self, space: Optional[str]) -> str:
        return space or self.config.get("default_space", "visual")

    def _log_embedding_provider(self, model: str, space: str, action: str) -> None:
        provider = getattr(core_embedding.get_text_embedding,
                           "_embeddr_provider", None)
        loaded = None
        try:
            if hasattr(core_embedding, "get_loaded_model_name"):
                loaded = core_embedding.get_loaded_model_name()
        except Exception as exc:
            loaded = f"error:{exc}"

        logger.info(
            "SearchPlugin %s: provider=%s loaded_model=%s model=%s space=%s embeddings_config=%s",
            action,
            provider,
            loaded,
            model,
            space,
            self.embeddings_config,
        )

    def _parse_embedding_set_id(self, embedding_set_id: str) -> Optional[Dict[str, Any]]:
        token = str(embedding_set_id or "").strip()
        if not token:
            return None
        try:
            model_name, space, vector_dim_raw = token.rsplit(":", 2)
            return {
                "set_id": token,
                "model_name": model_name,
                "space": space,
                "vector_dim": int(vector_dim_raw),
            }
        except Exception:
            logger.warning(
                "SearchPlugin: invalid embedding_set_id format: %s", token)
            return None

    def _resolve_embedding_set(
        self,
        *,
        embedding_set_id: Optional[str],
        model_name: Optional[str],
        space: Optional[str],
        vector_dim: Optional[int],
        modality: Optional[str] = None,
        preprocess: Optional[str] = None,
        metric: Optional[str] = None,
        scope: Optional[str] = None,
    ) -> Dict[str, Any]:
        parsed = self._parse_embedding_set_id(
            embedding_set_id or "") if embedding_set_id else None

        resolved_model = (
            parsed.get("model_name") if parsed else None
        ) or self._resolve_model(model_name)
        resolved_space = (
            parsed.get("space") if parsed else None
        ) or self._resolve_space(space)
        resolved_dim = (
            parsed.get("vector_dim") if parsed else None
        )
        if resolved_dim is None and vector_dim is not None:
            try:
                resolved_dim = int(vector_dim)
            except Exception:
                resolved_dim = None

        set_id = embedding_set_id
        if not set_id:
            if resolved_dim is not None:
                set_id = f"{resolved_model}:{resolved_space}:{resolved_dim}"
            else:
                set_id = f"{resolved_model}:{resolved_space}:*"

        return {
            "set_id": set_id,
            "model_name": resolved_model,
            "space": resolved_space,
            "vector_dim": resolved_dim,
            "modality": modality or "unknown",
            "preprocess": preprocess or "unknown",
            "metric": metric or "cosine",
            "scope": scope or "global",
        }

    def _search_text(
        self,
        *,
        query: str,
        limit: int = 50,
        offset: int = 0,
        skip: Optional[int] = None,
        type_filter: Optional[str] = None,
        embedding_set_id: Optional[str] = None,
        model_name: Optional[str] = None,
        space: str = "visual",
        vector_dim: Optional[int] = None,
        modality: Optional[str] = None,
        preprocess: Optional[str] = None,
        metric: Optional[str] = None,
        scope: Optional[str] = None,
    ) -> Dict[str, Any]:
        q = (query or "").strip()
        if not q:
            return {"items": [], "count": 0}

        if not self.vector_service:
            logger.error("SearchPlugin: VectorStoreService not initialized")
            return {"items": [], "count": 0}

        embedding_set = self._resolve_embedding_set(
            embedding_set_id=embedding_set_id,
            model_name=model_name,
            space=space,
            vector_dim=vector_dim,
            modality=modality,
            preprocess=preprocess,
            metric=metric,
            scope=scope,
        )
        model = embedding_set["model_name"]
        space = embedding_set["space"]

        self._log_embedding_provider(
            model=model, space=space, action="search.text")

        # 1) Embed query
        query_vector = core_embedding.get_text_embedding(q, model_name=model)
        if query_vector is None:
            logger.warning(
                "SearchPlugin: embedding generation failed for query=%r", q)
            return {"items": [], "count": 0}

        expected_dim = embedding_set.get("vector_dim")
        if expected_dim is not None and len(query_vector) != int(expected_dim):
            logger.warning(
                "SearchPlugin: embedding set mismatch set_id=%s expected_dim=%s got_dim=%s",
                embedding_set.get("set_id"),
                expected_dim,
                len(query_vector),
            )
            return {"items": [], "count": 0}

        # 2) Search
        effective_offset = offset if offset > 0 else (skip or 0)
        request_limit = max(limit + effective_offset, limit)

        # Fetch more results if we need to filter by type
        fetch_limit = request_limit * 3 if type_filter else request_limit
        results = self.vector_service.search(
            query_vector=query_vector,
            model_name=model,
            limit=fetch_limit,
            space=space,
        )

        # Enrich results with artifact type info + apply type filter
        engine = get_engine()
        items = []
        with Session(engine) as session:
            for r in results:
                art_id = r["artifact_id"]
                art = session.get(Artifact, art_id)
                if not art:
                    continue

                # Apply type filter
                if type_filter:
                    tf = type_filter.lower()
                    if (art.type_name.lower() != tf
                            and art.base_type_name.lower() != tf
                            and not art.type_name.lower().startswith(f"{tf}:")):
                        continue

                items.append({
                    "id": str(art_id),
                    "score": float(r["score"]),
                    "type_name": art.type_name,
                    "base_type": art.base_type_name,
                    "name": (art.metadata_json or {}).get("filename")
                            or (art.metadata_json or {}).get("name")
                            or (art.metadata_json or {}).get("title")
                            or art.type_name,
                })
                if len(items) >= request_limit:
                    break

        if effective_offset:
            items = items[effective_offset:effective_offset + limit]
        else:
            items = items[:limit]
        logger.info(
            "SearchPlugin search.text: results=%s limit=%s",
            len(items),
            limit,
        )
        return {"items": items, "count": len(items)}

    def _search_similar(
        self,
        *,
        artifact_id,
        limit: int = 50,
        offset: int = 0,
        skip: Optional[int] = None,
        type_filter: Optional[str] = None,
        embedding_set_id: Optional[str] = None,
        model_name: Optional[str] = None,
        space: str = "visual",
        vector_dim: Optional[int] = None,
        modality: Optional[str] = None,
        preprocess: Optional[str] = None,
        metric: Optional[str] = None,
        scope: Optional[str] = None,
    ) -> Dict[str, Any]:
        # Ensure artifact_id is a UUID object for DB queries
        if isinstance(artifact_id, str):
            artifact_id = UUID(artifact_id)

        if not self.vector_service:
            logger.error("SearchPlugin: VectorStoreService not initialized")
            return {"items": [], "count": 0}

        embedding_set = self._resolve_embedding_set(
            embedding_set_id=embedding_set_id,
            model_name=model_name,
            space=space,
            vector_dim=vector_dim,
            modality=modality,
            preprocess=preprocess,
            metric=metric,
            scope=scope,
        )
        model = embedding_set["model_name"]
        space = embedding_set["space"]
        expected_dim = embedding_set.get("vector_dim")

        self._log_embedding_provider(
            model=model, space=space, action="search.similar")

        engine = get_engine()
        with Session(engine) as session:
            # 1) Fetch the artifact’s embedding (prefer requested space, fallback to any space)
            embedding_entry = session.exec(
                select(ArtifactEmbedding).where(
                    ArtifactEmbedding.artifact_id == artifact_id,
                    ArtifactEmbedding.model_name == model,
                    ArtifactEmbedding.space == space,
                )
            ).first()

            if embedding_entry is None and expected_dim is not None:
                embedding_entry = session.exec(
                    select(ArtifactEmbedding).where(
                        ArtifactEmbedding.artifact_id == artifact_id,
                        ArtifactEmbedding.model_name == model,
                        ArtifactEmbedding.space == space,
                        ArtifactEmbedding.vector_dim == int(expected_dim),
                    )
                ).first()

            if embedding_entry is None:
                embedding_entry = session.exec(
                    select(ArtifactEmbedding).where(
                        ArtifactEmbedding.artifact_id == artifact_id,
                        ArtifactEmbedding.model_name == model,
                    )
                ).first()

            if embedding_entry is None or not embedding_entry.vector_json:
                logger.warning(
                    "SearchPlugin: no embedding for artifact=%s model=%s", artifact_id, model
                )
                return {"items": [], "count": 0}

            query_vector = embedding_entry.vector_json

            if expected_dim is not None and len(query_vector) != int(expected_dim):
                logger.warning(
                    "SearchPlugin: similar search set mismatch set_id=%s expected_dim=%s got_dim=%s",
                    embedding_set.get("set_id"),
                    expected_dim,
                    len(query_vector),
                )
                return {"items": [], "count": 0}

            # 2) Search in the explicit embedding space only (phase-1 set enforcement)
            target_spaces: Set[str] = {space}

            all_results: List[Dict[str, Any]] = []
            seen: Set[str] = set()

            effective_offset = offset if offset > 0 else (skip or 0)
            base_limit = max(limit + effective_offset, limit)
            overfetch = max(10, min(200, limit))
            space_factor = max(1, len(target_spaces))
            request_limit = min(2000, (base_limit + overfetch) * space_factor)

            for sp in target_spaces:
                try:
                    results = self.vector_service.search(
                        query_vector=query_vector,
                        model_name=model,
                        limit=request_limit,
                        space=sp,
                    )
                    for r in results:
                        aid = str(r["artifact_id"])
                        if aid not in seen:
                            seen.add(aid)
                            all_results.append(r)
                except Exception as e:
                    logger.debug(
                        "SearchPlugin: search failed in space=%s: %s", sp, e)

            # 3) Sort + drop self + truncate
            all_results.sort(key=lambda x: x["score"], reverse=True)
            filtered = [
                {"id": str(r["artifact_id"]), "score": float(r["score"])}
                for r in all_results
                if str(r["artifact_id"]) != str(artifact_id)
            ]

            if effective_offset:
                paged = filtered[effective_offset:effective_offset + limit]
            else:
                paged = filtered[:limit]

            return {"items": paged, "count": len(filtered)}

    def register_api(self, api: APIRouter) -> None:
        @api.post("/query", response_model=SearchResponse)
        def search_embeddings(req: SearchRequest):
            out = self._search_text(
                query=req.query,
                limit=req.limit,
                embedding_set_id=req.embedding_set_id,
                model_name=req.model_name,
                space=req.space,
                vector_dim=req.vector_dim,
                modality=req.modality,
                preprocess=req.preprocess,
                metric=req.metric,
                scope=req.scope,
            )
            return out

        @api.post("/similar", response_model=SearchResponse)
        def search_similar(req: SimilarSearchRequest):
            out = self._search_similar(
                artifact_id=req.artifact_id,
                limit=req.limit,
                embedding_set_id=req.embedding_set_id,
                model_name=req.model_name,
                space=req.space,
                vector_dim=req.vector_dim,
                modality=req.modality,
                preprocess=req.preprocess,
                metric=req.metric,
                scope=req.scope,
            )
            return out

    async def _mcp_search_db(self, query: str, type_filter: Optional[str] = None, limit: int = 20, offset: int = 0) -> List[Dict[str, Any]]:
        """
        MCP Tool: SQL-based search for artifacts by name.
        """
        engine = get_engine()
        with Session(engine) as session:
            stmt = select(Artifact).where(Artifact.name.ilike(f"%{query}%"))
            if type_filter:
                stmt = stmt.where(Artifact.type_name == type_filter)

            stmt = stmt.limit(limit).offset(offset)
            artifacts = session.exec(stmt).all()

            return [
                {
                    "id": str(a.id),
                    "name": a.name,
                    "type": a.type_name,
                    "description": a.metadata_json.get("description")
                }
                for a in artifacts
            ]

    async def _mcp_list_artifacts(self, type_filter: Optional[str] = None, limit: int = 20, offset: int = 0) -> List[Dict[str, Any]]:
        """
        MCP Tool: List artifacts with pagination.
        """
        engine = get_engine()
        with Session(engine) as session:
            stmt = select(Artifact)
            if type_filter:
                stmt = stmt.where(Artifact.type_name == type_filter)

            # Simple order by created_at desc
            stmt = stmt.order_by(Artifact.created_at.desc()
                                 ).limit(limit).offset(offset)
            artifacts = session.exec(stmt).all()

            return [
                {
                    "id": str(a.id),
                    "name": a.name,
                    "type": a.type_name,
                    # count items if it's a collection? potentially expensive, skip for now.
                    "created_at": a.created_at.isoformat()
                }
                for a in artifacts
            ]

    async def _mcp_search_artifacts(self, query: str, limit: int = 10, type_filter: Optional[str] = None) -> List[Dict[str, Any]]:
        """
        MCP Tool Handler: Search for artifacts.
        """
        engine = get_engine()
        with Session(engine) as session:
            # 1. Embed query
            model = self._resolve_model(None)
            space = self._resolve_space(None)

            self._log_embedding_provider(
                model=model, space=space, action="mcp.search_artifacts")

            query_vector = core_embedding.get_text_embedding(
                query, model_name=model)

            if query_vector is None:
                return [{"error": "Failed to generate embedding for query"}]

            # 2. Search

            # If type_filter is present, we might want to increase limit to filter post-search
            search_limit = limit * 5 if type_filter else limit

            results = self.vector_service.search(
                query_vector=query_vector,
                model_name=model,
                limit=search_limit,
                space=space,
                session=session
            )

            ids = [r["artifact_id"] for r in results]
            if not ids:
                return []

            # 3. Fetch Artifacts
            artifacts = session.exec(
                select(Artifact).where(Artifact.id.in_(ids))
            ).all()

            # Map back to preserve order/score
            artifact_map = {a.id: a for a in artifacts}

            final_results = []
            for r in results:
                aid = r["artifact_id"]
                score = r["score"]
                art = artifact_map.get(aid)
                if not art:
                    continue

                # Filter by type if requested
                if type_filter:
                    # Check base_type_name or type_name
                    # Simple check: type_name starts with filter or base_type matches
                    if not (art.type_name == type_filter or
                            art.base_type_name == type_filter or
                            art.type_name.startswith(f"{type_filter}:")):
                        continue

                final_results.append({
                    "id": str(art.id),
                    "type": art.type_name,
                    "name": art.name,
                    "score": score,
                    "uri": art.uri
                })

                if len(final_results) >= limit:
                    break

            return final_results

    async def _mcp_find_similar(self, artifact_id: str, limit: int = 10) -> List[Dict[str, Any]]:
        """
        MCP Tool Handler: Find similar artifacts.
        """
        try:
            aid_uuid = UUID(artifact_id)
        except ValueError:
            return [{"error": f"Invalid UUID: {artifact_id}"}]

        engine = get_engine()
        with Session(engine) as session:
            model = self._resolve_model(None)
            space = self._resolve_space(None)

            self._log_embedding_provider(
                model=model, space=space, action="mcp.find_similar")

            # 1. Get embedding for artifact
            # We can use the vector store service or query generic embedding table
            # VectorStoreService helper usually caches or searches index, but we need the vector itself.
            # Let's query DB directly for the source vector
            emb_obj = session.exec(
                select(ArtifactEmbedding).where(
                    ArtifactEmbedding.artifact_id == aid_uuid,
                    ArtifactEmbedding.model_name == model,
                    ArtifactEmbedding.space == space
                )
            ).first()

            if not emb_obj:
                return [{"error": f"No embedding found for artifact {artifact_id} in space {space} with model {model}"}]

            query_vector = emb_obj.vector_json

            # 2. Search
            results = self.vector_service.search(
                query_vector=query_vector,
                model_name=model,
                limit=limit + 1,  # Fetch one more to exclude self
                space=space,
                session=session
            )

            ids = [r["artifact_id"]
                   for r in results if r["artifact_id"] != aid_uuid]
            ids = ids[:limit]

            if not ids:
                return []

            artifacts = session.exec(
                select(Artifact).where(Artifact.id.in_(ids))
            ).all()

            artifact_map = {a.id: a for a in artifacts}
            final_results = []

            for r in results:
                rid = r["artifact_id"]
                if rid == aid_uuid:
                    continue

                art = artifact_map.get(rid)
                if not art:
                    continue

                final_results.append({
                    "id": str(art.id),
                    "type": art.type_name,
                    "name": art.name,
                    "score": r["score"],
                    "uri": art.uri
                })

            return final_results

    async def _mcp_inspect_artifact(self, artifact_id: str) -> Dict[str, Any]:
        """
        MCP Tool Handler: detailed inspection.
        """
        try:
            aid_uuid = UUID(artifact_id)
        except ValueError:
            return {"error": f"Invalid UUID: {artifact_id}"}

        engine = get_engine()
        with Session(engine) as session:
            art = session.get(Artifact, aid_uuid)
            if not art:
                return {"error": "Artifact not found"}

            # Fetch Type info
            type_info = {}
            if art.type_name:
                atype = session.get(ArtifactType, art.type_name)
                if atype:
                    type_info = {
                        "name": atype.name,
                        "parent": atype.parent_name,
                        "capabilities": art.get_effective_capabilities(session)
                    }

            # Fetch Relations
            outgoing = session.exec(select(ArtifactRelation).where(
                ArtifactRelation.source_id == aid_uuid)).all()
            incoming = session.exec(select(ArtifactRelation).where(
                ArtifactRelation.target_id == aid_uuid)).all()

            # Fetch Lineage
            parents = session.exec(select(ArtifactLineage).where(
                ArtifactLineage.child_id == aid_uuid)).all()
            children = session.exec(select(ArtifactLineage).where(
                ArtifactLineage.parent_id == aid_uuid)).all()

            # Resolve names for relations AND lineage
            related_ids = set()
            for r in outgoing:
                related_ids.add(r.target_id)
            for r in incoming:
                related_ids.add(r.source_id)
            for r in parents:
                related_ids.add(r.parent_id)
            for r in children:
                related_ids.add(r.child_id)

            rel_art_map = {}
            if related_ids:
                rel_arts = session.exec(select(Artifact).where(
                    Artifact.id.in_(related_ids))).all()
                rel_art_map = {a.id: a for a in rel_arts}

            relations = {
                "outgoing": [
                    {
                        "target_id": str(r.target_id),
                        "name": rel_art_map[r.target_id].name if r.target_id in rel_art_map else "Unknown",
                        "type": rel_art_map[r.target_id].type_name if r.target_id in rel_art_map else "Unknown",
                        "relation_type": r.relation_type,
                        "namespace": r.source_namespace
                    }
                    for r in outgoing
                ],
                "incoming": [
                    {
                        "source_id": str(r.source_id),
                        "name": rel_art_map[r.source_id].name if r.source_id in rel_art_map else "Unknown",
                        "type": rel_art_map[r.source_id].type_name if r.source_id in rel_art_map else "Unknown",
                        "relation_type": r.relation_type,
                        "namespace": r.source_namespace
                    }
                    for r in incoming
                ]
            }

            lineage = {
                "parents": [
                    {
                        "id": str(r.parent_id),
                        "name": rel_art_map[r.parent_id].name if r.parent_id in rel_art_map else "Unknown",
                        "type": rel_art_map[r.parent_id].type_name if r.parent_id in rel_art_map else "Unknown",
                        "metadata": r.relationship_metadata
                    }
                    for r in parents
                ],
                "children": [
                    {
                        "id": str(r.child_id),
                        "name": rel_art_map[r.child_id].name if r.child_id in rel_art_map else "Unknown",
                        "type": rel_art_map[r.child_id].type_name if r.child_id in rel_art_map else "Unknown",
                        "metadata": r.relationship_metadata
                    }
                    for r in children
                ]
            }

            return {
                "id": str(art.id),
                "name": art.name,
                "type": art.type_name,
                "created_at": art.created_at.isoformat(),
                "uri": art.uri,
                "metadata": art.metadata_json,
                "type_info": type_info,
                "relations": relations,
                "lineage": lineage
            }

    async def _mcp_list_types(self) -> List[Dict[str, Any]]:
        """
        MCP Tool Handler: List types.
        """
        engine = get_engine()
        with Session(engine) as session:
            types = session.exec(select(ArtifactType)).all()
            return [
                {
                    "name": t.name,
                    "parent": t.parent_name,
                    "description": t.description
                }
                for t in types
            ]

    async def _mcp_navigate_relations(self, artifact_id: str, direction: str = "outgoing", relation_type: Optional[str] = None) -> List[Dict[str, Any]]:
        """
        MCP Tool Handler: Navigate graph.
        """
        try:
            aid_uuid = UUID(artifact_id)
        except ValueError:
            return [{"error": f"Invalid UUID: {artifact_id}"}]

        engine = get_engine()
        with Session(engine) as session:
            query = select(ArtifactRelation)

            if direction == "outgoing":
                query = query.where(ArtifactRelation.source_id == aid_uuid)
            elif direction == "incoming":
                query = query.where(ArtifactRelation.target_id == aid_uuid)
            else:
                query = query.where(or_(
                    ArtifactRelation.source_id == aid_uuid, ArtifactRelation.target_id == aid_uuid))

            if relation_type:
                query = query.where(
                    ArtifactRelation.relation_type == relation_type)

            rels = session.exec(query).all()

            # We want to fetch the actual artifacts on the other end to be useful
            related_ids = []
            for r in rels:
                if direction == "outgoing":
                    related_ids.append(r.target_id)
                else:
                    related_ids.append(r.source_id)

            if not related_ids:
                return []

            artifacts = session.exec(select(Artifact).where(
                Artifact.id.in_(related_ids))).all()
            art_map = {a.id: a for a in artifacts}

            results = []
            for r in rels:
                other_id = r.target_id if direction == "outgoing" else r.source_id
                target_art = art_map.get(other_id)
                if not target_art:
                    continue

                results.append({
                    "relation_type": r.relation_type,
                    "related_artifact": {
                        "id": str(target_art.id),
                        "name": target_art.name,
                        "type": target_art.type_name
                    }
                })

            return results
