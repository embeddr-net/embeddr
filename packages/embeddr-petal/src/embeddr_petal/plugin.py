"""Plugin SDK — base class and decorators for building embeddr plugins.

This is the primary developer-facing API. A minimal plugin:

    from embeddr_petal import Plugin, action

    class MyPlugin(Plugin):
        name = "my-plugin"
        version = "0.1.0"

        @action("greet", description="Say hello")
        def greet(self, ctx, name: str = "world") -> dict:
            return {"message": f"Hello, {name}!"}

Decorators register capabilities that get reported to the server.
The server dispatches invocations to the petal that hosts the plugin.
"""
from __future__ import annotations

import importlib.util
import inspect
import logging
import shutil
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Optional, Protocol

from pydantic import BaseModel

logger = logging.getLogger("embeddr.petal.plugin")


# ── Type definition model ────────────────────────────────────────


class TypeDef(BaseModel):
    """Declares an artifact type that this plugin provides.

    Types form a hierarchy — image:comfyui inherits from image.
    The plugin that defines a type also defines how it renders,
    what metadata it carries, and what capabilities it has.

    Usage as class attribute on Plugin:

        class MyPlugin(Plugin):
            types = [
                TypeDef(
                    name="image:comfyui",
                    parent="image",
                    capabilities=["workflow-rerun", "preview"],
                    description="ComfyUI generated image",
                ),
            ]
    """
    name: str                                          # e.g. "image", "image:comfyui"
    parent: str = ""                                   # parent type name, e.g. "image"
    capabilities: list[str] = []                       # default capabilities for this type
    description: str = ""
    metadata_schema: dict[str, Any] = {}               # JSON schema for type-specific metadata
    preview_component: str = ""                        # frontend component for preview
    detail_component: str = ""                         # frontend component for detail view
    # When True, the explorer's default artifact preview (the /preview image
    # fetch) is skipped — `preview_component` is the sole visual. Use for
    # types with no file content (workflows, entity-style artifacts) so the
    # broken-image fallback doesn't appear behind the overlay.
    preview_replaces_default: bool = False
    icon: str = ""                                     # icon name or URL
    embedding_strategy: str = ""                       # how to embed (e.g. "clip", "text", "none")
    tags: list[str] = []


class TriggerRule(BaseModel):
    """Declares a processing rule: when event fires for matching types, run a capability.

    Usage as class attribute on Plugin:

        class ThumbnailerPlugin(Plugin):
            triggers = [
                TriggerRule(
                    event="artifact.created",
                    type_filter=["image", "image:*", "video", "video:*"],
                    capability="thumbnail.generate",
                    resource_class="cpu",
                ),
            ]
    """
    event: str = "artifact.created"            # Event type to listen for
    type_filter: list[str] = []                # Artifact types to match (empty = all)
    capability: str = ""                       # Capability to dispatch
    resource_class: str = "cpu"                # cpu, gpu, io


class ChainRule(BaseModel):
    """Declares a chain: after capability X completes, run capability Y.

    Usage:
        chains = [
            ChainRule(after="embedding.create", capability="search.index"),
        ]
    """
    after: str = ""                            # Capability that must complete first
    capability: str = ""                       # Capability to run after
    resource_class: str = "cpu"


class FeatureDef(BaseModel):
    """Declares a feature type that this plugin can attach to artifacts.

    Features are the ECS "components" — structured, typed data that plugins
    attach to artifacts to describe properties, capabilities, or provenance.

    Usage as class attribute on Plugin:

        class ComfyUIPlugin(Plugin):
            feature_defs = [
                FeatureDef(
                    name="comfyui:generation",
                    description="Generation parameters for recreating this output",
                    attachable_to=["image:comfyui", "video:comfyui"],
                ),
            ]
    """
    name: str                                          # e.g. "comfyui:generation"
    description: str = ""
    attachable_to: list[str] = []                      # type names this feature can attach to (empty = any)
    schema: dict[str, Any] = {}                        # JSON schema for the feature data
    tags: list[str] = []


# ── Capability model ─────────────────────────────────────────────


class Capability(BaseModel):
    """A capability that a plugin provides to the system.

    This is what gets reported to the server during petal registration.
    The server maintains a global registry of all capabilities across petals.
    """
    id: str                                  # e.g. "search.text", "stocks.quote"
    kind: str = "action"                     # action | resolver | storage | indexer | type | panel | widget | config
    plugin: str = ""                         # owning plugin name (set automatically)
    description: str = ""
    instructions: str = ""                   # LLM usage instructions — when/how/why to use this tool
    inputs: dict[str, Any] = {}              # JSON schema for inputs
    outputs: dict[str, Any] = {}             # JSON schema for outputs
    tags: list[str] = []                     # searchable tags
    resource_class: str = ""                 # hint: cpu | gpu | io | network (informational only)
    service_type: str = ""                   # system service: "storage", "embeddings", "search"


# ── Plugin health model ─────────────────────────────────────────


# Pip install name <-> Python import name translation.
# Used for the small set of packages where the two differ. Plugins declare
# install names in their pyproject [project].dependencies — health checks
# need the import name to call importlib.util.find_spec.
_IMPORT_NAMES: dict[str, str] = {
    "pillow": "PIL",
    "opencv-python": "cv2",
    "opencv-python-headless": "cv2",
    "scikit-learn": "sklearn",
    "pyyaml": "yaml",
    "beautifulsoup4": "bs4",
}


def _install_to_import(install_name: str) -> str:
    """Convert a pip install name to its Python import name."""
    lower = install_name.lower()
    if lower in _IMPORT_NAMES:
        return _IMPORT_NAMES[lower]
    # Common case: hyphens become underscores for the import path
    return install_name.replace("-", "_")


def _parse_requirement(req: str) -> str:
    """Extract the bare install name from a PEP 508 requirement string.

    "torch>=2.1"           -> "torch"
    "pillow[extras]~=10.0" -> "pillow"
    "embeddr-petal"        -> "embeddr-petal"
    """
    base = req.strip()
    # Strip environment markers first: "pkg>=1.0; python_version>='3.9'" -> "pkg>=1.0"
    if ";" in base:
        base = base.split(";", 1)[0].strip()
    # Strip extras: "pkg[extra1,extra2]" -> "pkg"
    if "[" in base:
        base = base.split("[", 1)[0].strip()
    # Strip version specifiers
    for sep in ["=", "<", ">", "~", "!"]:
        idx = base.find(sep)
        if idx > 0:
            base = base[:idx]
    return base.strip()


def _read_plugin_deps(plugin_dir: Path | str) -> tuple[list[str], list[str]]:
    """Read a plugin's pyproject.toml.

    Returns (python_install_names, service_binaries).
    - python_install_names come from [project].dependencies (PEP 621 names).
    - service_binaries come from [tool.embeddr].service_deps (binaries to be
      looked up via shutil.which — e.g. ffmpeg, websockify).
    """
    pyproject = Path(plugin_dir) / "pyproject.toml"
    if not pyproject.is_file():
        return [], []
    try:
        with open(pyproject, "rb") as f:
            data = tomllib.load(f)
    except Exception as e:
        logger.warning("failed to parse %s: %s", pyproject, e)
        return [], []

    project_deps = data.get("project", {}).get("dependencies") or []
    py_deps: list[str] = []
    for raw in project_deps:
        name = _parse_requirement(raw)
        if name:
            py_deps.append(name)

    embeddr_cfg = data.get("tool", {}).get("embeddr", {}) or {}
    svc_deps = list(embeddr_cfg.get("service_deps") or [])
    return py_deps, svc_deps


class PluginHealth(BaseModel):
    """Health status for a single plugin."""
    name: str
    version: str = ""
    status: str = "loaded"             # loaded | healthy | degraded | failed
    missing_deps: list[str] = []       # Missing Python packages or binaries
    dep_hints: list[str] = []          # Actionable install instructions
    error: str = ""                    # Error message if failed


def _dep_hint(install_name: str, is_service: bool = False) -> str:
    """Generate an actionable install hint for a missing dependency."""
    if is_service:
        return f"Install {install_name}: check your system package manager"
    return f"Run: uv pip install {install_name}"


# ── Decorators ───────────────────────────────────────────────────


@dataclass
class _ActionMeta:
    """Metadata attached to a method by the @action decorator."""
    cap_id: str
    description: str
    kind: str
    inputs: dict[str, Any]
    outputs: dict[str, Any]
    tags: list[str]
    resource_class: str
    instructions: str = ""


def action(
    cap_id: str,
    *,
    description: str = "",
    instructions: str = "",
    inputs: Optional[dict[str, Any]] = None,
    outputs: Optional[dict[str, Any]] = None,
    tags: Optional[list[str]] = None,
    resource_class: str = "",
) -> Callable:
    """Register a method as a Lotus action capability.

    Usage:
        @action("search.text", description="Search by text query",
                instructions="Use for keyword lookups. For semantic similarity, use search.similar instead.")
        def search_text(self, ctx, query: str, limit: int = 10) -> dict:
            ...

    The method receives (self, ctx, **inputs) where ctx is the PluginContext.
    Inputs are passed as keyword arguments from the job dispatch payload.
    """
    def decorator(fn: Callable) -> Callable:
        # Auto-generate input schema from type hints if not provided
        input_schema = inputs
        if input_schema is None:
            input_schema = _extract_input_schema(fn)

        fn._embeddr_action = _ActionMeta(
            cap_id=cap_id,
            description=description or fn.__doc__ or "",
            kind="action",
            inputs=input_schema or {},
            outputs=outputs or {},
            tags=tags or [],
            resource_class=resource_class,
            instructions=instructions,
        )
        return fn
    return decorator


def query(
    cap_id: str,
    *,
    description: str = "",
    instructions: str = "",
    inputs: Optional[dict[str, Any]] = None,
    outputs: Optional[dict[str, Any]] = None,
    tags: Optional[list[str]] = None,
    resource_class: str = "",
) -> Callable:
    """Register a method as a Lotus query capability (read-only).

    Queries are semantically distinct from actions: they don't mutate state,
    are safe to cache, and can be grouped/permissioned differently.

    Usage:
        @query("stash.search", description="Search Stash for scenes",
               instructions="Use for browsing media. Supports kind=scenes|images|performers.")
        def search(self, ctx, query: str = "", limit: int = 20) -> dict:
            ...
    """
    def decorator(fn: Callable) -> Callable:
        input_schema = inputs
        if input_schema is None:
            input_schema = _extract_input_schema(fn)

        fn._embeddr_action = _ActionMeta(
            cap_id=cap_id,
            description=description or fn.__doc__ or "",
            kind="query",
            inputs=input_schema or {},
            outputs=outputs or {},
            tags=tags or [],
            resource_class=resource_class,
            instructions=instructions,
        )
        return fn
    return decorator


def resolver(
    uri_prefix: str,
    *,
    description: str = "",
    inputs: Optional[dict[str, Any]] = None,
    outputs: Optional[dict[str, Any]] = None,
    tags: Optional[list[str]] = None,
) -> Callable:
    """Register a method as a URI resolver.

    Resolvers translate URIs into content or structured metadata.
    The server dispatches POST /api/v1/resolve to the matching resolver
    based on the URI prefix.

    Usage:
        @resolver("stash://", description="Resolve stash:// URIs to content URLs")
        def resolve_stash(self, ctx, uri: str, hint_type: str = "") -> dict:
            return {"ok": True, "content_url": "...", "preview_url": "..."}
    """
    def decorator(fn: Callable) -> Callable:
        input_schema = inputs
        if input_schema is None:
            input_schema = _extract_input_schema(fn)
        # Ensure uri is always in the schema
        if "uri" not in (input_schema or {}):
            input_schema = {"uri": {"type": "string"}, **(input_schema or {})}

        fn._embeddr_action = _ActionMeta(
            cap_id=f"resolve:{uri_prefix}",
            description=description or fn.__doc__ or "",
            kind="resolver",
            inputs=input_schema,
            outputs=outputs or {},
            tags=tags or [],
            resource_class="io",
        )
        return fn
    return decorator


def panel(
    panel_id: str,
    *,
    title: str = "",
    description: str = "",
    component: str = "",
) -> Callable:
    """Register a method that declares a frontend panel.

    Usage:
        @panel("chat", title="LLM Chat", component="ChatPanel")
        def chat_panel(self) -> dict:
            return {"props": {"model": "default"}}
    """
    def decorator(fn: Callable) -> Callable:
        fn._embeddr_action = _ActionMeta(
            cap_id=panel_id,
            description=description or title,
            kind="panel",
            inputs={},
            outputs={"component": component or panel_id, "title": title},
            tags=[],
            resource_class="cpu",
        )
        return fn
    return decorator


# ── Plugin base class ────────────────────────────────────────────


class EventBus(Protocol):
    """Event bus protocol — implemented by the host that loads the plugin.

    The SDK doesn't ship a concrete bus. The host (today: the embeddr CLI's
    plugin loader; future: a remote petal runtime) provides an object with
    this shape so `ctx.emit(...)` from plugin code reaches the server's
    event stream.
    """
    def emit(self, event_type: str, payload: Optional[dict] = None, source: str = "plugin") -> None: ...


class PluginContext:
    """Runtime context passed to plugin methods.

    Provides typed access to server resources through the Python SDK.
    """
    def __init__(self, client, bus: Optional[EventBus] = None, config: Optional[dict] = None):
        from embeddr_client import EmbeddrClient
        self.client: EmbeddrClient = client
        self.bus: Optional[EventBus] = bus
        self.config: dict[str, Any] = config or {}

    def emit(self, event_type: str, payload: Optional[dict] = None, source: str = "plugin"):
        """Emit an event through the host's event bus, if one is wired up."""
        if self.bus:
            self.bus.emit(event_type, payload, source)


class Plugin:
    """Base class for embeddr plugins.

    Subclass this and use decorators to register capabilities:

        class MyPlugin(Plugin):
            name = "my-plugin"
            version = "0.1.0"

            @action("my.action")
            def do_thing(self, ctx, input_val: str) -> dict:
                return {"result": input_val.upper()}

    For frontend UI, declare zen components:

        from embeddr_petal.zen import Panel, Page

        class MyPlugin(Plugin):
            name = "my-plugin"
            version = "0.1.0"

            panels = [Panel(id="chat", title="Chat", component="ChatPanel")]
            pages = [Page(id="settings", title="Settings", route="/settings")]

    The petal runtime discovers decorated methods and zen declarations automatically.
    """

    name: str = ""
    version: str = "0.0.0"
    description: str = ""
    tags: list[str] = []

    # Config — override config_model with a Pydantic BaseModel subclass
    config_model: Optional[type] = None  # Pydantic BaseModel for config validation + schema
    config_ui: dict[str, Any] = {}       # UI hints: {"order": [...], "widgets": {"api_key": "password"}}
    config_renderer: str = ""            # Custom React component name for config UI
    config_scope: str = "global"         # "global" | "operator" | "user"
    # Short id appended after the plugin name to form the full config capability
    # id, e.g. config_id="fusion" → "embeddr-zen-effect-fusion.fusion". Defaults
    # to "config" so plugins that don't care get a sensible namespaced label.
    # Set to a meaningful short name when a plugin's config benefits from one,
    # or when you need multiple distinct configs per plugin (future work).
    config_id: str = "config"

    # Service adapter — override in plugins that provide system-level services
    service_type: str = ""                   # "storage", "embeddings", "search"
    service_capability_prefix: str = ""      # "storage.s3", "storage.local", "embedding"

    # Type ontology — override in subclass
    types: list[TypeDef] = []

    # Feature definitions — override in subclass
    feature_defs: list[FeatureDef] = []

    # Trigger rules — override in subclass
    triggers: list[TriggerRule] = []
    chains: list[ChainRule] = []

    # Zen UI declarations — override in subclass
    panels: list = []
    pages: list = []
    widgets: list = []
    docks: list = []
    components: list = []    # Generic components (effects, overlays, etc.)
    renderables: list = []   # Reactive renderables (plugin-owned live views)

    def on_load(self, ctx: PluginContext) -> None:
        """Called when the plugin is loaded. Override for initialization."""
        pass

    def on_startup(self, ctx: PluginContext) -> None:
        """Called after all plugins are loaded. Override for post-init setup."""
        pass

    def on_shutdown(self) -> None:
        """Called when the petal is shutting down. Override for cleanup."""
        pass

    def check_health(self) -> PluginHealth:
        """Check dependency availability and return health status.

        Dependencies are declared in the plugin's pyproject.toml:
        - Python deps: [project].dependencies (PEP 621)
        - Binary deps: [tool.embeddr].service_deps (list of names on PATH)
        """
        missing: list[str] = []
        hints: list[str] = []

        plugin_dir = getattr(self, "_plugin_dir", None)
        if plugin_dir:
            py_deps, svc_deps = _read_plugin_deps(plugin_dir)

            for install_name in py_deps:
                # embeddr-petal is implied by the plugin running at all
                if install_name == "embeddr-petal":
                    continue
                import_name = _install_to_import(install_name)
                if importlib.util.find_spec(import_name) is None:
                    missing.append(install_name)
                    hints.append(_dep_hint(install_name))

            for binary in svc_deps:
                if shutil.which(binary) is None:
                    missing.append(binary)
                    hints.append(_dep_hint(binary, is_service=True))

        status = "degraded" if missing else "healthy"
        return PluginHealth(
            name=self.name,
            version=self.version,
            status=status,
            missing_deps=missing,
            dep_hints=hints,
        )

    @property
    def has_frontend(self) -> bool:
        """Whether this plugin has any frontend components.

        Includes `config_renderer` — a plugin that ships only a custom config
        UI still has a bundle to load. Without this, manifest.url and css_url
        are never set even though dist/index.umd.js exists, and zen-shell
        never fetches the bundle.
        """
        return bool(
            self.panels or self.pages or self.widgets or self.docks
            or self.components or self.renderables
            or self.config_renderer
        )

    def manifest(self, base_url: str = "") -> dict[str, Any]:
        """Return the full plugin manifest for the frontend.

        This matches the PluginManifest shape expected by zen-shell's loader.
        """
        result: dict[str, Any] = {
            "id": self.name,
            "name": self.name,
            "version": self.version,
            "description": self.description,
        }

        if self.has_frontend:
            # Relative path — the server proxies /plugins/{name}/* to the petal
            result["url"] = f"/plugins/{self.name}/dist/index.umd.js"

        # Logo URL from pyproject.toml [tool.embeddr] logo field
        logo = getattr(self, "_logo", None)
        if logo:
            result["logo_url"] = f"/plugins/{self.name}/assets/{logo}"

        if self.panels:
            result["panels"] = [_to_zen_def(p) for p in self.panels]
        if self.pages:
            result["pages"] = [_to_zen_def(p) for p in self.pages]
        if self.widgets:
            result["widgets"] = [_to_zen_def(w) for w in self.widgets]
        if self.docks:
            result["docks"] = [_to_zen_def(d) for d in self.docks]
        if self.components:
            result["frontend_components"] = [_to_zen_def(c) for c in self.components]
        if self.renderables:
            result["renderables"] = [_to_zen_def(r) for r in self.renderables]

        # Include capabilities (actions, resolvers, etc.) for plugin inspection
        caps = self.capabilities()
        if caps:
            result["lotus_capabilities"] = [c.model_dump() for c in caps]

        # Include type definitions (keyed as artifact_types to avoid
        # collision with zen-shell's component type iteration)
        tdefs = self.type_defs()
        if tdefs:
            result["artifact_types"] = [t.model_dump(exclude_defaults=True) for t in tdefs]

        return result

    # ── Discovery ────────────────────────────────────────────────

    def type_defs(self) -> list[TypeDef]:
        """Return the type definitions this plugin provides."""
        return list(self.types)

    def config_schema(self) -> Optional[dict[str, Any]]:
        """Return config schema for registration, or None if no config_model."""
        if self.config_model is None:
            return None
        model_cls = self.config_model
        # Use the plugin's chosen short id (defaults to "config") — lets
        # plugins keep descriptive labels (e.g. "fusion") instead of every
        # capability id ending in the redundant ".config" suffix.
        suffix = getattr(self, "config_id", "config") or "config"
        return {
            "plugin_name": self.name,
            "config_id": f"{self.name}.{suffix}",
            "title": model_cls.__doc__ or f"{self.name} Configuration",
            "description": self.description,
            "schema": model_cls.model_json_schema(),
            "defaults": model_cls().model_dump(),
            "ui": self.config_ui,
            "renderer": self.config_renderer,
            "scope": self.config_scope,
        }

    def capabilities(self) -> list[Capability]:
        """Collect all capabilities from decorated methods."""
        caps = []
        for attr_name in dir(self):
            try:
                attr = getattr(self, attr_name)
            except Exception:
                continue
            meta: Optional[_ActionMeta] = getattr(attr, "_embeddr_action", None)
            if meta is None:
                continue

            # Auto-infer service_type from capability ID prefix if plugin declares one
            svc_type = self.service_type
            if not svc_type:
                svc_type = _infer_service_type(meta.cap_id)

            caps.append(Capability(
                id=meta.cap_id,
                kind=meta.kind,
                plugin=self.name,
                description=meta.description,
                instructions=meta.instructions,
                inputs=meta.inputs,
                outputs=meta.outputs,
                tags=meta.tags,
                resource_class=meta.resource_class,
                service_type=svc_type,
            ))
        return caps

    def execute(self, action_id: str, inputs: dict[str, Any], ctx: PluginContext) -> dict[str, Any]:
        """Dispatch an action to the matching decorated method.

        Called by the petal runtime when the server dispatches a job.
        """
        for attr_name in dir(self):
            try:
                attr = getattr(self, attr_name)
            except Exception:
                continue
            meta: Optional[_ActionMeta] = getattr(attr, "_embeddr_action", None)
            if meta is not None and meta.cap_id == action_id:
                # Call the method with ctx + inputs as kwargs
                sig = inspect.signature(attr)
                params = list(sig.parameters.keys())

                # Methods are (self, ctx, **kwargs) — self is already bound
                if len(params) >= 1 and params[0] == "ctx":
                    return attr(ctx, **inputs)
                else:
                    return attr(**inputs)

        raise ValueError(f"No handler for action '{action_id}' in plugin '{self.name}'")


# ── Helpers ──────────────────────────────────────────────────────

# Prefix → service type mapping for auto-inference
_SERVICE_PREFIXES = {
    "storage.": "storage",
    "embedding.": "embeddings",
    "search.": "search",
    "thumbnail.": "thumbnails",
}


def _infer_service_type(cap_id: str) -> str:
    """Infer service type from capability ID prefix."""
    for prefix, svc_type in _SERVICE_PREFIXES.items():
        if cap_id.startswith(prefix):
            return svc_type
    return ""


def _to_zen_def(p: Any) -> dict[str, Any]:
    """Convert a Panel/Page/Widget/Dock/Component to the shape zen-shell expects.

    Zen-shell uses `name` (our `id`) and `label` (our `title`).
    We include both field names for compatibility.
    """
    d = p.model_dump() if hasattr(p, "model_dump") else dict(p)
    if "name" not in d or not d["name"]:
        d["name"] = d.get("id", "")
    if "label" not in d or not d["label"]:
        d["label"] = d.get("title", "")
    return d


def _extract_input_schema(fn: Callable) -> dict[str, Any]:
    """Extract a simple JSON schema from function type hints.

    Handles both real types and string annotations (from __future__ import annotations).
    Uses get_type_hints() to resolve string annotations back to types.
    """
    sig = inspect.signature(fn)
    schema: dict[str, Any] = {}
    type_map = {
        str: "string",
        int: "integer",
        float: "number",
        bool: "boolean",
        list: "array",
        dict: "object",
    }
    # Also handle string annotations directly (from __future__ import annotations)
    str_type_map = {
        "str": "string",
        "int": "integer",
        "float": "number",
        "bool": "boolean",
        "list": "array",
        "dict": "object",
    }

    # Try to resolve string annotations to real types
    try:
        hints = inspect.get_annotations(fn, eval_str=True)
    except Exception:
        hints = {}

    for name, param in sig.parameters.items():
        if name in ("self", "ctx"):
            continue

        # Prefer resolved hint, fall back to raw annotation
        hint = hints.get(name, param.annotation)

        if hint == inspect.Parameter.empty:
            schema[name] = {"type": "string"}
        elif hint in type_map:
            entry: dict[str, Any] = {"type": type_map[hint]}
            if param.default != inspect.Parameter.empty:
                entry["default"] = param.default
            schema[name] = entry
        elif isinstance(hint, str) and hint in str_type_map:
            entry = {"type": str_type_map[hint]}
            if param.default != inspect.Parameter.empty:
                entry["default"] = param.default
            schema[name] = entry
        else:
            schema[name] = {"type": "string"}
    return schema
