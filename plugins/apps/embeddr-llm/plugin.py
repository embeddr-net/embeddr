"""Embeddr LLM Plugin — petal SDK migration.

Chat interface with tool calling, artifact integration, and multi-provider support.
"""
from __future__ import annotations

import logging
import time
from typing import Any, Dict, List, Optional

from embeddr_petal import Plugin, action, query
from embeddr_petal.plugin import PluginContext, TypeDef
from embeddr_petal.zen import Page, Panel

from .src.models import LLMConfig, LLMProviderConfigModel
from .src.providers import ProviderRegistry, LLMProviderConfig

logger = logging.getLogger("embeddr.llm")


class EmbeddrLLMPlugin(Plugin):
    name = "embeddr-llm"
    version = "1.0.0"
    description = "LLM chat, tool calling, and artifact integration."
    tags = ["llm", "chat", "ai", "tools"]

    # ── Config ──────────────────────────────────────────────────

    config_model = LLMConfig
    config_ui = {
        "order": ["providers", "active_provider_id"],
        "widgets": {},
    }
    config_scope = "global"

    # ── Types ───────────────────────────────────────────────────

    types = [
        TypeDef(
            name="chat:conversation",
            parent="collection",
            description="A conversation with an LLM. Messages live inline in metadata.messages.",
            capabilities=["container", "text"],
        ),
        TypeDef(
            name="document:context_pack",
            parent="document",
            description="Compiled context for LLM retrieval",
            capabilities=["text", "container"],
        ),
        TypeDef(
            name="text:system_prompt",
            parent="text",
            description="System prompt or agent mode definition",
            capabilities=["text", "embeddable"],
        ),
    ]

    # ── Features ────────────────────────────────────────────────
    # (No feature_defs — individual messages aren't artifacts anymore,
    # so there's nothing to attach generation metadata to at the feature layer.
    # Generation metadata lives on the message itself inside metadata.messages.)

    # ── Panels & Pages ──────────────────────────────────────────

    panels = [
        Panel(
            id="llm-panel",
            title="LLM Chat",
            component="LLMPluginPanel",
            icon="BrainCircuit",
            props={
                "defaultSize": {"width": 600, "height": 800},
                "defaultPosition": {"x": 100, "y": 100},
            },
        ),
        Panel(
            id="llm-artifact",
            title="LLM Artifact",
            component="LLMArtifactWindow",
            icon="FileText",
            props={
                "defaultSize": {"width": 720, "height": 820},
                "defaultPosition": {"x": 140, "y": 120},
            },
        ),
        Panel(
            id="llm-gallery",
            title="LLM Gallery",
            component="LLMGalleryWindow",
            icon="GalleryHorizontal",
            props={
                "defaultSize": {"width": 980, "height": 720},
                "defaultPosition": {"x": 160, "y": 140},
            },
        ),
        Panel(
            id="llm-system-prompts",
            title="System Prompts",
            component="LLMSystemPromptsPage",
            icon="Wand2",
            props={
                "defaultSize": {"width": 900, "height": 700},
                "defaultPosition": {"x": 180, "y": 140},
            },
        ),
    ]

    pages = [
        Page(
            id="llm-system-prompts",
            title="System Prompts",
            route="/llm-system-prompts",
            component="LLMSystemPromptsPage",
            icon="Wand2",
        ),
    ]

    # ── Internal state ──────────────────────────────────────────

    def __init__(self):
        self._registry = ProviderRegistry()
        self._ctx: Optional[PluginContext] = None

    # ── Lifecycle ───────────────────────────────────────────────

    def on_load(self, ctx: PluginContext) -> None:
        logger.info("Loading Embeddr LLM Plugin")
        self._ctx = ctx

        # Load env var fallback providers first
        self._registry.load_defaults()

        # Load provider config from server
        if ctx.config:
            try:
                cfg = LLMConfig.model_validate(ctx.config)
                if cfg.providers:
                    self._registry.load_from_config_model(cfg)
                    logger.info(
                        "Loaded %d provider(s) from config",
                        len(self._registry.list_providers()),
                    )
            except Exception as e:
                logger.debug("No saved provider config: %s", e)

        logger.info(
            "Provider registry ready: %d provider(s), active=%s",
            len(self._registry.list_providers()),
            self._registry.active_provider_id,
        )

    def on_startup(self, ctx: PluginContext) -> None:
        self._ctx = ctx

    def on_shutdown(self) -> None:
        logger.info("Shutting down Embeddr LLM Plugin")

    # ── Config persistence (ComfyUI pattern) ────────────────────

    def _persist_config(self, ctx: PluginContext) -> None:
        """Save provider registry state to server config."""
        try:
            updated = self._registry.to_config_dict()
            ctx.client._put(f"/config/{self.name}", json={"value": updated})
            ctx.config = updated
        except Exception as e:
            logger.warning("Failed to persist config: %s", e)

    def _resolve_provider_and_model(self, provider_id: Optional[str], model: Optional[str]):
        """Resolve provider instance and model name."""
        provider = self._registry.get_provider(provider_id)
        resolved_model = model or provider.config.default_model or ""
        if not resolved_model or resolved_model == "default":
            try:
                models = provider.list_models()
                if models:
                    resolved_model = models[0].get("id") or resolved_model
            except Exception:
                pass
        return provider, (resolved_model or "default")

    # ═══════════════════════════════════════════════════════════
    # Provider Management Capabilities
    # ═══════════════════════════════════════════════════════════

    @query("embeddr-llm.list_providers", description="List configured LLM providers", tags=["llm", "providers"])
    def list_providers(self, ctx, **kwargs) -> dict:
        return {
            "data": [p.to_safe_dict() for p in self._registry.list_providers()],
            "active_provider_id": self._registry.active_provider_id,
        }

    @query("embeddr-llm.list_models", description="List models from all providers", tags=["llm", "models"])
    def list_models(self, ctx, **kwargs) -> dict:
        try:
            return {"data": self._registry.list_all_models()}
        except Exception:
            return {"data": []}

    @query("embeddr-llm.list_provider_models", description="List models from a specific provider", tags=["llm", "models"])
    def list_provider_models(self, ctx, provider_id: str = "", **kwargs) -> dict:
        try:
            provider = self._registry.get_provider(provider_id)
            return {"data": provider.list_models()}
        except Exception as e:
            return {"data": [], "error": str(e)}

    @query("embeddr-llm.check_provider_health", description="Check if a provider is reachable", tags=["llm", "providers"])
    def check_provider_health(self, ctx, provider_id: str = "", **kwargs) -> dict:
        try:
            provider = self._registry.get_provider(provider_id)
            return {"ok": provider.health_check(), "provider_id": provider_id}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @action("embeddr-llm.add_provider", description="Add LLM provider configuration", tags=["llm", "providers"])
    def add_provider(self, ctx, id: str = "", name: str = "", kind: str = "openai_compat",
                     base_url: str = "", api_key: str = "", default_model: str = "",
                     enabled: bool = True, supports_tools: bool = True,
                     supports_streaming: bool = False, max_context_tokens: int = 0,
                     extra_headers: dict = None, extra_params: dict = None, **kwargs) -> dict:
        config = LLMProviderConfig.from_dict({
            "id": id, "name": name, "kind": kind, "base_url": base_url,
            "api_key": api_key, "default_model": default_model, "enabled": enabled,
            "supports_tools": supports_tools, "supports_streaming": supports_streaming,
            "max_context_tokens": max_context_tokens,
            "extra_headers": extra_headers or {}, "extra_params": extra_params or {},
        })
        self._registry.add_provider(config)
        self._persist_config(ctx)
        return {"ok": True, "provider": config.to_safe_dict()}

    @action("embeddr-llm.update_provider", description="Update LLM provider configuration", tags=["llm", "providers"])
    def update_provider(self, ctx, id: str = "", name: str = "", kind: str = "openai_compat",
                        base_url: str = "", api_key: str = "", default_model: str = "",
                        enabled: bool = True, supports_tools: bool = True,
                        supports_streaming: bool = False, max_context_tokens: int = 0,
                        extra_headers: dict = None, extra_params: dict = None, **kwargs) -> dict:
        config = LLMProviderConfig.from_dict({
            "id": id, "name": name, "kind": kind, "base_url": base_url,
            "api_key": api_key, "default_model": default_model, "enabled": enabled,
            "supports_tools": supports_tools, "supports_streaming": supports_streaming,
            "max_context_tokens": max_context_tokens,
            "extra_headers": extra_headers or {}, "extra_params": extra_params or {},
        })
        self._registry.add_provider(config)
        self._persist_config(ctx)
        return {"ok": True, "provider": config.to_safe_dict()}

    @action("embeddr-llm.remove_provider", description="Remove LLM provider", tags=["llm", "providers"])
    def remove_provider(self, ctx, provider_id: str = "", **kwargs) -> dict:
        removed = self._registry.remove_provider(provider_id)
        if removed:
            self._persist_config(ctx)
        return {"ok": removed}

    @action("embeddr-llm.set_active_provider", description="Set the active LLM provider", tags=["llm", "providers"])
    def set_active_provider(self, ctx, provider_id: str = "", **kwargs) -> dict:
        if not provider_id:
            return {"ok": False, "error": "provider_id required"}
        try:
            self._registry.active_provider_id = provider_id
            self._persist_config(ctx)
            return {"ok": True, "active_provider_id": provider_id}
        except ValueError as e:
            return {"ok": False, "error": str(e)}

    # ═══════════════════════════════════════════════════════════
    # Artifact Tools (used by LLM during tool calling)
    # ═══════════════════════════════════════════════════════════

    @query("embeddr-llm.search_artifacts", description="Search artifacts by keyword", tags=["llm", "search"])
    def search_artifacts(self, ctx, query: str = "", type_name: str = "",
                         limit: int = 10, offset: int = 0, **kwargs) -> dict:
        from .src.tools import search_artifacts
        return {"data": search_artifacts(ctx, query, limit, offset, type_name=type_name or None)}

    @query("embeddr-llm.inspect_artifact", description="Get detailed metadata for an artifact", tags=["llm", "inspect"])
    def inspect_artifact(self, ctx, artifact_id: str = "", **kwargs) -> dict:
        from .src.tools import inspect_artifact
        return {"data": inspect_artifact(ctx, artifact_id)}

    @query("embeddr-llm.get_relations", description="Get incoming/outgoing relations for an artifact", tags=["llm", "relations"])
    def get_relations(self, ctx, artifact_id: str = "", **kwargs) -> dict:
        from .src.tools import get_relations
        return {"data": get_relations(ctx, artifact_id)}

    @query("embeddr-llm.get_recent", description="List recently created artifacts", tags=["llm", "recent"])
    def get_recent(self, ctx, limit: int = 10, **kwargs) -> dict:
        from .src.tools import get_recent_artifacts
        return {"data": get_recent_artifacts(ctx, limit)}

    @query("embeddr-llm.artifact_graph", description="Inspect artifact graph: relations, lineage, annotations, features",
           tags=["llm", "graph", "artifact"])
    def artifact_graph(self, ctx, artifact_id: str = "",
                       include_relations: bool = True, include_lineage: bool = True,
                       include_annotations: bool = True, include_embeddings: bool = True,
                       include_features: bool = True, limit_per_section: int = 50,
                       **kwargs) -> dict:
        from .src.tools import get_artifact_graph
        return {"data": get_artifact_graph(
            ctx, artifact_id,
            include_relations=include_relations,
            include_lineage=include_lineage,
            include_annotations=include_annotations,
            include_embeddings=include_embeddings,
            include_features=include_features,
            limit_per_section=limit_per_section,
        )}

    # ═══════════════════════════════════════════════════════════
    # Conversation Management
    # ═══════════════════════════════════════════════════════════

    @query("embeddr-llm.list_conversations", description="List chat conversations", tags=["llm", "chat"])
    def list_conversations(self, ctx, limit: int = 20, offset: int = 0, **kwargs) -> dict:
        paginated = ctx.client.artifacts.list(
            type_name="chat:conversation", limit=limit, offset=offset,
        )
        return {
            "data": [
                {
                    "id": str(a.id),
                    "name": (a.metadata_json or {}).get("name", "Untitled Chat"),
                    "created_at": str(a.created_at or ""),
                }
                for a in paginated.items
            ]
        }

    @query("embeddr-llm.get_chat_history", description="Get messages for a conversation", tags=["llm", "chat"])
    def get_chat_history(self, ctx, chat_id: str = "", include_internal: bool = False,
                         **kwargs) -> dict:
        from .src.tools import get_chat_history
        return {"messages": get_chat_history(ctx, chat_id, include_internal=include_internal)}

    @action("embeddr-llm.create_conversation", description="Create new conversation", tags=["llm", "chat"])
    def create_conversation(self, ctx, name: str = "New Chat", **kwargs) -> dict:
        result = ctx.client.artifacts.create(
            type_name="chat:conversation",
            metadata={"name": name},
        )
        return {"ok": True, "chat_id": result.get("id")}

    @action("embeddr-llm.delete_conversation", description="Delete conversation", tags=["llm", "chat"])
    def delete_conversation(self, ctx, chat_id: str = "", **kwargs) -> dict:
        ctx.client.artifacts.delete(chat_id)
        return {"ok": True}

    # ═══════════════════════════════════════════════════════════
    # Core LLM Capabilities
    # ═══════════════════════════════════════════════════════════

    @action("embeddr-llm.respond", description="LLM chat with tool calling and autonomous goals",
            tags=["llm", "chat"], resource_class="gpu")
    def respond(self, ctx, prompt: str = "", chat_id: str = "", goal: str = "",
                autonomous_loop: bool = False, goal_placement: str = "append",
                keep_recent_messages: int = 0, loop_continue_prompt: str = "",
                context_mode: str = "", system_prompt: str = "",
                system_prompt_artifact_id: str = "", system_prompt_mode: str = "",
                model: str = "", provider_id: str = "",
                params: dict = None, max_turns: int = 0,
                spaces: list = None, **kwargs) -> dict:
        from .src.llm_job import handle_llm_respond
        return handle_llm_respond(ctx, self._registry, inputs={
            "prompt": prompt,
            "chat_id": chat_id or None,
            "goal": goal or None,
            "autonomous_loop": autonomous_loop,
            "goal_placement": goal_placement,
            "keep_recent_messages": keep_recent_messages or None,
            "loop_continue_prompt": loop_continue_prompt or None,
            "context_mode": context_mode or None,
            "system_prompt": system_prompt or None,
            "system_prompt_artifact_id": system_prompt_artifact_id or None,
            "system_prompt_mode": system_prompt_mode or None,
            "model": model or None,
            "provider_id": provider_id or None,
            "params": params or {},
            "max_turns": max_turns or None,
            "spaces": spaces or ["default"],
        })

    @action("embeddr-llm.compact_chat", description="Compact conversation history", tags=["llm", "chat"])
    def compact_chat(self, ctx, chat_id: str = "", provider_id: str = "",
                     model: str = "", preserve_recent_messages: int = 8,
                     max_summary_tokens: int = 384, **kwargs) -> dict:
        from .src.llm_job import compact_chat_history
        provider = None
        resolved_model = model or ""
        if provider_id:
            provider, resolved_model = self._resolve_provider_and_model(provider_id, model)
        return compact_chat_history(
            ctx, provider=provider, model=resolved_model,
            chat_id=chat_id,
            preserve_recent_messages=max(2, preserve_recent_messages),
            max_summary_tokens=max(128, max_summary_tokens),
        )

    @query("embeddr-llm.preview_context", description="Preview compiled LLM context", tags=["llm", "context"])
    def preview_context(self, ctx, prompt: str = "", chat_id: str = "",
                        provider_id: str = "", model: str = "",
                        preserve_recent_messages: int = 8, **kwargs) -> dict:
        from .src.llm_job import build_context_preview
        try:
            provider, resolved_model = self._resolve_provider_and_model(
                provider_id or None, model or None,
            )
            preview = build_context_preview(
                ctx, provider=provider, model=resolved_model,
                chat_id=chat_id or None, prompt=prompt,
                inputs=kwargs,
                preserve_recent_messages=max(2, preserve_recent_messages),
            )
            return {"ok": True, "preview": preview}
        except Exception as e:
            logger.exception("Failed to preview LLM context")
            return {"ok": False, "error": str(e)}

    # ═══════════════════════════════════════════════════════════
    # Utility Capabilities
    # ═══════════════════════════════════════════════════════════

    @action("embeddr-llm.wait", description="Pause agent loop", tags=["llm", "agent", "timing"])
    def wait(self, ctx, seconds: float = 3.0, reason: str = "", **kwargs) -> dict:
        waited = max(0.0, min(seconds, 300.0))
        time.sleep(waited)
        return {"ok": True, "status": "completed", "waited_seconds": waited, "reason": reason}

    # Display actions moved to embeddr-core (which owns the UI surface).
    # The LLM discovers them via lotus.discover like any other capability:
    #   - embeddr-core.display_media_frame  (artifacts + remote URIs)
    #   - embeddr-core.display_artifact     (single artifact convenience)
    #   - embeddr-core.display_gallery      (multi-item convenience)

    # ═══════════════════════════════════════════════════════════
    # System Prompt Management
    # ═══════════════════════════════════════════════════════════

    # ═══════════════════════════════════════════════════════════
    # System prompts / experts
    #
    # An "expert" is a `text:system_prompt` artifact carrying:
    #   - title (display name)
    #   - description (short blurb)
    #   - system_prompt (the actual prompt text)
    #   - enabled_tools (list of lotus capability IDs to pre-load)
    #   - enabled_plugins (convenience filter — all tools from plugin)
    #   - personality_icon / personality_color (UI presentation)
    #
    # This is the canonical API; the frontend and any external harness
    # (MCP client, Pi LLM harness, Python SDK) should use these actions
    # rather than touching `text:system_prompt` artifacts directly.
    # ═══════════════════════════════════════════════════════════

    @staticmethod
    def _expert_from_artifact(artifact) -> dict:
        """Serialize a system_prompt artifact into the canonical expert shape."""
        meta = artifact.metadata_json or {}
        # Prefer flat fields; fall back to legacy nested `personality` dict.
        legacy_personality = meta.get("personality") or {}

        # `created_at` may arrive as a datetime *or* an already-serialized
        # ISO string depending on how the artifact was fetched. Coerce to
        # string defensively so this never raises.
        raw_created = getattr(artifact, "created_at", None)
        if raw_created is None:
            created_at = ""
        elif hasattr(raw_created, "isoformat"):
            created_at = raw_created.isoformat()
        else:
            created_at = str(raw_created)

        return {
            "id": str(artifact.id),
            "title": meta.get("title") or meta.get("name") or "Untitled",
            "description": meta.get("description", ""),
            "system_prompt": meta.get("system_prompt") or meta.get("text_content", ""),
            "enabled_tools": list(meta.get("enabled_tools") or []),
            "enabled_plugins": list(meta.get("enabled_plugins") or []),
            "personality_icon": (
                meta.get("personality_icon")
                or legacy_personality.get("icon")
                or meta.get("icon")
                or meta.get("emoji")
                or "🧠"
            ),
            "personality_color": (
                meta.get("personality_color")
                or legacy_personality.get("color")
                or meta.get("accent_color")
                or meta.get("color")
                or ""
            ),
            "created_at": created_at,
            "updated_at": meta.get("updated_at", ""),
        }

    @staticmethod
    def _expert_metadata(
        title: str,
        description: str,
        system_prompt: str,
        enabled_tools: list,
        enabled_plugins: list,
        personality_icon: str,
        personality_color: str,
    ) -> dict:
        """Build the canonical metadata shape for an expert artifact."""
        from datetime import datetime, timezone
        clean_title = (title or "").strip() or "Untitled Prompt"
        clean_icon = (personality_icon or "").strip() or "🧠"
        return {
            # Canonical flat fields (what both UI + API agree on).
            "title": clean_title,
            "name": clean_title,  # alias for legacy readers
            "description": (description or "").strip(),
            "system_prompt": system_prompt or "",
            "text_content": system_prompt or "",  # alias for legacy readers
            "enabled_tools": list(enabled_tools or []),
            "enabled_plugins": list(enabled_plugins or []),
            "personality_icon": clean_icon,
            "personality_color": (personality_color or "").strip(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }

    @query(
        "embeddr-llm.list_system_prompts",
        description="List all expert system prompts",
        instructions="Returns every configured expert with its system prompt text, "
                     "enabled tools, and UI presentation. Use to discover what "
                     "personas are available before calling `respond` with "
                     "`system_prompt_artifact_id`.",
        tags=["llm", "prompts", "experts"],
    )
    def list_system_prompts(self, ctx, limit: int = 200, **kwargs) -> dict:
        paginated = ctx.client.artifacts.list(
            type_name="text:system_prompt", limit=limit,
        )
        return {
            "data": [self._expert_from_artifact(a) for a in paginated.items],
        }

    @query(
        "embeddr-llm.get_system_prompt",
        description="Get a single expert system prompt by ID",
        tags=["llm", "prompts", "experts"],
    )
    def get_system_prompt(self, ctx, id: str = "", **kwargs) -> dict:
        if not id or not id.strip():
            return {"ok": False, "error": "id is required"}
        try:
            artifact = ctx.client.artifacts.get(id.strip())
        except Exception as e:
            return {"ok": False, "error": f"not found: {e}"}
        return {"ok": True, "data": self._expert_from_artifact(artifact)}

    @action(
        "embeddr-llm.save_system_prompt",
        description="Create or update an expert system prompt",
        instructions="Pass `id` to update an existing expert, omit to create a new one. "
                     "All other fields are optional; omitted fields keep their defaults "
                     "on creation or are left unchanged on update.",
        tags=["llm", "prompts", "experts"],
    )
    def save_system_prompt(
        self,
        ctx,
        id: str = "",
        title: str = "",
        description: str = "",
        system_prompt: str = "",
        enabled_tools: list = None,
        enabled_plugins: list = None,
        personality_icon: str = "",
        personality_color: str = "",
        # Legacy aliases — accepted but prefer the canonical names above.
        name: str = "",
        text: str = "",
        personality: dict = None,
        **kwargs,
    ) -> dict:
        # Resolve legacy aliases.
        resolved_title = title or name
        resolved_system_prompt = system_prompt or text
        if personality and isinstance(personality, dict):
            personality_icon = personality_icon or personality.get("icon", "")
            personality_color = personality_color or personality.get("color", "")

        metadata = self._expert_metadata(
            title=resolved_title,
            description=description,
            system_prompt=resolved_system_prompt,
            enabled_tools=enabled_tools or [],
            enabled_plugins=enabled_plugins or [],
            personality_icon=personality_icon,
            personality_color=personality_color,
        )

        if id and id.strip():
            ctx.client.artifacts.update_metadata(id.strip(), metadata)
            artifact = ctx.client.artifacts.get(id.strip())
            return {"ok": True, "id": id.strip(), "data": self._expert_from_artifact(artifact)}

        result = ctx.client.artifacts.create(
            type_name="text:system_prompt", metadata=metadata,
        )
        new_id = result.get("id") if isinstance(result, dict) else getattr(result, "id", None)
        if not new_id:
            return {"ok": False, "error": "create returned no id"}
        artifact = ctx.client.artifacts.get(str(new_id))
        return {"ok": True, "id": str(new_id), "data": self._expert_from_artifact(artifact)}

    @action(
        "embeddr-llm.delete_system_prompt",
        description="Delete an expert system prompt",
        tags=["llm", "prompts", "experts"],
    )
    def delete_system_prompt(self, ctx, id: str = "", **kwargs) -> dict:
        if not id or not id.strip():
            return {"ok": False, "error": "id is required"}
        ctx.client.artifacts.delete(id.strip())
        return {"ok": True, "id": id.strip()}

    # ═══════════════════════════════════════════════════════════
    # Steering (Concept Lenses)
    # ═══════════════════════════════════════════════════════════

    @query("embeddr-llm.list_lenses", description="List steering concept lenses", tags=["llm", "steering"])
    def list_lenses(self, ctx, **kwargs) -> dict:
        try:
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider
            if not isinstance(provider, LocalSteeredProvider):
                return {"data": [], "info": "Active provider is not local_steered"}
            return {"data": provider.get_active_lenses()}
        except Exception as e:
            return {"data": [], "error": str(e)}

    @action("embeddr-llm.set_lens_strength", description="Set steering lens strength", tags=["llm", "steering"])
    def set_lens_strength(self, ctx, lens_name: str = "", strength: float = 5.0, **kwargs) -> dict:
        try:
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider
            if not isinstance(provider, LocalSteeredProvider):
                return {"ok": False, "error": "Active provider is not local_steered"}
            provider.set_lens_strength(lens_name, strength)
            return {"ok": True, "lens": lens_name, "strength": strength}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @action("embeddr-llm.toggle_lens", description="Enable/disable steering lens", tags=["llm", "steering"])
    def toggle_lens(self, ctx, lens_name: str = "", enabled: bool = True, **kwargs) -> dict:
        try:
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider
            if not isinstance(provider, LocalSteeredProvider):
                return {"ok": False, "error": "Active provider is not local_steered"}
            provider.set_lens_enabled(lens_name, enabled)
            return {"ok": True, "lens": lens_name, "enabled": enabled}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @action("embeddr-llm.add_lens", description="Add concept lens", tags=["llm", "steering"])
    def add_lens(self, ctx, name: str = "", tensors_path: str = "",
                 metadata_path: str = "", sae_decoder_path: str = "",
                 strength: float = 5.0, method: str = "signal",
                 warmup_steps: int = 3, decay_rate: float = 0.003,
                 decay_floor: float = 0.3, max_norm_ratio: float = 1.5,
                 extra_layers: list = None, projection: str = "none",
                 **kwargs) -> dict:
        try:
            if not tensors_path or not metadata_path:
                return {"ok": False, "error": "tensors_path and metadata_path required"}
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider, ConceptLensConfig
            if not isinstance(provider, LocalSteeredProvider):
                return {"ok": False, "error": "Active provider is not local_steered"}
            lens_cfg = ConceptLensConfig(
                name=name, tensors_path=tensors_path,
                metadata_path=metadata_path, sae_decoder_path=sae_decoder_path,
                strength=strength, method=method, warmup_steps=warmup_steps,
                decay_rate=decay_rate, decay_floor=decay_floor,
                max_norm_ratio=max_norm_ratio, extra_layers=extra_layers,
                projection=projection,
            )
            provider.add_lens(lens_cfg)
            return {"ok": True, "lens": name}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @action("embeddr-llm.remove_lens", description="Remove concept lens", tags=["llm", "steering"])
    def remove_lens(self, ctx, lens_name: str = "", **kwargs) -> dict:
        try:
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider
            if not isinstance(provider, LocalSteeredProvider):
                return {"ok": False, "error": "Active provider is not local_steered"}
            provider.remove_lens(lens_name)
            return {"ok": True, "lens": lens_name}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    @action("embeddr-llm.set_lens_projection", description="Set lens projection mode", tags=["llm", "steering"])
    def set_lens_projection(self, ctx, lens_name: str = "", projection: str = "none", **kwargs) -> dict:
        try:
            provider = self._registry.get_provider()
            from .src.providers.local_steered import LocalSteeredProvider
            if not isinstance(provider, LocalSteeredProvider):
                return {"ok": False, "error": "Active provider is not local_steered"}
            provider.set_lens_projection(lens_name, projection)
            return {"ok": True, "lens": lens_name, "projection": projection}
        except Exception as e:
            return {"ok": False, "error": str(e)}
