"""Petal runtime — discovers plugins, manages lifecycle, serves execution endpoint.

This is the internal machinery. Plugin developers don't interact with this directly.
The runtime:
1. Discovers Plugin subclasses from a plugins directory
2. Collects capabilities from all loaded plugins
3. Connects to the Go server via WebSocket (petal protocol)
4. Serves an HTTP endpoint for job dispatch
5. Routes incoming jobs to the correct plugin method
"""
from __future__ import annotations

import asyncio
import importlib
import importlib.util
import json
import logging
import os
import sys
import time
import tomllib
from pathlib import Path
from typing import Any, Optional

from embeddr_client import EmbeddrClient
from embeddr_petal.plugin import Capability, Plugin, PluginContext, PluginHealth, TypeDef

logger = logging.getLogger("embeddr.petal.runtime")


class PetalRuntime:
    """Manages the plugin lifecycle and job dispatch for a petal."""

    def __init__(
        self,
        server_url: str,
        api_key: Optional[str] = None,
        plugins_dir: Optional[str] = None,
    ):
        self.server_url = server_url
        self.api_key = api_key
        self.plugins_dir = plugins_dir

        # SDK client for server access
        self.client = EmbeddrClient(server_url, api_key=api_key)

        # Event bus — bridges plugin ctx.emit() to petal WebSocket
        from embeddr_petal.plugin import PetalEventBus
        self.event_bus = PetalEventBus()

        # Plugin context passed to all plugins
        self.ctx = PluginContext(
            client=self.client,
            bus=self.event_bus,
            config={},
        )

        # Loaded plugins
        self.plugins: list[Plugin] = []

        # Capability index: cap_id → (plugin, method)
        self._handlers: dict[str, Plugin] = {}

        # All collected capabilities
        self.capabilities: list[Capability] = []

        # All collected type definitions
        self.type_defs: list[TypeDef] = []

        # All collected config schemas
        self.config_schemas: list[dict] = []

        # All collected trigger rules
        self.trigger_rules: list[dict] = []
        self.chain_rules: list[dict] = []

        # Per-plugin health status
        self.plugin_health: dict[str, PluginHealth] = {}

        # Service declarations (collected from plugins that provide system services)
        self.service_declarations: list[dict] = []

    def discover_and_load(self) -> None:
        """Discover and load plugins from the plugins directory.

        Supports both flat and nested directory structures:
          plugins/embeddr-core/plugin.py          (flat)
          plugins/core/embeddr-core/plugin.py     (nested)
          plugins/themes/embeddr-dark/plugin.py   (nested)
        """
        if not self.plugins_dir:
            logger.info("No plugins directory configured")
            return

        plugins_path = Path(self.plugins_dir)
        if not plugins_path.exists():
            logger.warning("Plugins directory does not exist: %s", plugins_path)
            return

        logger.info("Discovering plugins in %s", plugins_path)

        # Plugins are skipped if:
        # - their dir (or a parent) is named `disabled` — the directory convention
        # - they contain a `.disabled` marker file — per-plugin on/off switch
        def _is_disabled(d: Path) -> bool:
            return (d / ".disabled").exists()

        def _skip_dir(name: str) -> bool:
            # Hidden dirs, and the disabled/ category
            return name.startswith(".") or name == "disabled"

        # Collect all directories that contain plugin.py (up to 2 levels deep)
        plugin_dirs: list[Path] = []
        skipped: list[str] = []
        for entry in sorted(plugins_path.iterdir()):
            if not entry.is_dir() or _skip_dir(entry.name):
                if entry.is_dir() and entry.name == "disabled":
                    skipped.append(f"{entry.name}/ (category)")
                continue
            plugin_py = entry / "plugin.py"
            if plugin_py.exists():
                # Direct plugin directory (flat structure)
                if _is_disabled(entry):
                    skipped.append(entry.name)
                    continue
                plugin_dirs.append(entry)
            else:
                # Category directory — scan one level deeper
                for sub_entry in sorted(entry.iterdir()):
                    if not sub_entry.is_dir() or _skip_dir(sub_entry.name):
                        continue
                    sub_plugin_py = sub_entry / "plugin.py"
                    if sub_plugin_py.exists():
                        if _is_disabled(sub_entry):
                            skipped.append(f"{entry.name}/{sub_entry.name}")
                            continue
                        plugin_dirs.append(sub_entry)

        if skipped:
            logger.info("Skipped disabled plugins: %s", ", ".join(skipped))

        for plugin_dir in plugin_dirs:
            plugin_py = plugin_dir / "plugin.py"
            try:
                plugin = self._load_plugin(plugin_dir.name, plugin_py)
                if plugin:
                    self.plugins.append(plugin)
                    logger.info("Loaded plugin: %s v%s", plugin.name, plugin.version)
            except Exception as e:
                logger.error("Failed to load plugin from %s: %s", plugin_dir, e, exc_info=True)

    def _load_plugin(self, dir_name: str, plugin_py: Path) -> Optional[Plugin]:
        """Load a single plugin from a plugin.py file."""
        module_name = f"embeddr_plugins.{dir_name}"

        # Ensure embeddr_plugins package exists for relative imports
        if "embeddr_plugins" not in sys.modules:
            from types import ModuleType
            pkg = ModuleType("embeddr_plugins")
            pkg.__path__ = []
            sys.modules["embeddr_plugins"] = pkg

        # Add plugin dir to path for sub-imports
        plugin_dir_str = str(plugin_py.parent)
        if plugin_dir_str not in sys.path:
            sys.path.insert(0, plugin_dir_str)

        spec = importlib.util.spec_from_file_location(
            module_name,
            str(plugin_py),
            submodule_search_locations=[str(plugin_py.parent)],
        )
        if spec is None or spec.loader is None:
            return None

        module = importlib.util.module_from_spec(spec)
        module.__path__ = [str(plugin_py.parent)]
        module.__package__ = module_name
        sys.modules[module_name] = module
        spec.loader.exec_module(module)

        # Find the first Plugin subclass in the module
        for attr_name in dir(module):
            attr = getattr(module, attr_name)
            if (
                isinstance(attr, type)
                and issubclass(attr, Plugin)
                and attr is not Plugin
                and attr.name  # must have a name
            ):
                instance = attr()
                # Attach plugin directory and logo info from pyproject.toml
                instance._plugin_dir = plugin_py.parent
                self._load_plugin_metadata(instance, plugin_py.parent)
                return instance

        logger.warning("No Plugin subclass found in %s", plugin_py)
        return None

    def _load_plugin_metadata(self, plugin: Plugin, plugin_dir: Path) -> None:
        """Read plugin metadata for logo info from modern or legacy config."""
        def _normalize_logo_ref(value: Any) -> Optional[str]:
            if not value:
                return None
            ref = str(value).strip().lstrip("./")
            if ref.startswith("assets/"):
                ref = ref[len("assets/"):]
            return ref or None

        logo: Optional[str] = None
        pyproject = plugin_dir / "pyproject.toml"
        try:
            if pyproject.exists():
                with open(pyproject, "rb") as f:
                    pp = tomllib.load(f)
                ec = pp.get("tool", {}).get("embeddr", {})
                logo = _normalize_logo_ref(
                    ec.get("logo") or ec.get("registry", {}).get("logo"),
                )
        except Exception as e:
            logger.debug("Failed to read pyproject.toml for %s: %s", plugin.name, e)

        if not logo:
            legacy_config = plugin_dir / "embeddr.plugin.json"
            try:
                if legacy_config.exists():
                    with open(legacy_config, "r", encoding="utf-8") as f:
                        cfg = json.load(f)
                    registry = cfg.get("registry", {}) if isinstance(cfg, dict) else {}
                    logo = _normalize_logo_ref(
                        registry.get("logo") or cfg.get("logo"),
                    )
            except Exception as e:
                logger.debug("Failed to read embeddr.plugin.json for %s: %s", plugin.name, e)

        if not logo:
            return

        for candidate in [plugin_dir / "assets" / logo, plugin_dir / logo]:
            if candidate.exists():
                plugin._logo = logo
                plugin._logo_path = str(candidate)
                break

    def _fetch_plugin_config(self, plugin_name: str) -> dict:
        """Fetch resolved config (including secrets) from server internal API."""
        try:
            base = self.server_url.rstrip("/")
            url = f"{base}/internal/config/{plugin_name}"
            import urllib.request, json as _json
            req = urllib.request.Request(url)
            if self.api_key:
                req.add_header("X-API-Key", self.api_key)
            with urllib.request.urlopen(req, timeout=5) as resp:
                data = _json.loads(resp.read())
                return data.get("value", {})
        except Exception as e:
            logger.debug("Config fetch for %s: %s", plugin_name, e)
            return {}

    def initialize(self) -> None:
        """Initialize all loaded plugins and collect capabilities."""
        # Per-plugin config contexts
        self._plugin_configs: dict[str, dict] = {}

        for plugin in self.plugins:
            # Fetch config from server if plugin has a config model
            if plugin.config_model is not None:
                cfg = self._fetch_plugin_config(plugin.name)
                if cfg:
                    self._plugin_configs[plugin.name] = cfg
                    logger.info("  config loaded for %s (%d keys)", plugin.name, len(cfg))

            # Create a plugin-specific context with its config
            plugin_ctx = PluginContext(
                client=self.client,
                bus=self.ctx.bus,
                config=self._plugin_configs.get(plugin.name, {}),
            )

            # Check dependencies and track health
            health = plugin.check_health()
            on_load_failed = False

            try:
                plugin.on_load(plugin_ctx)
            except Exception as e:
                logger.error("Plugin %s on_load failed: %s", plugin.name, e, exc_info=True)
                on_load_failed = True
                health.status = "failed"
                health.error = str(e)

            if health.status == "degraded":
                logger.warning("Plugin %s degraded: missing %s", plugin.name, health.missing_deps)
                for hint in health.dep_hints:
                    logger.warning("  %s", hint)

            # Collect capabilities
            try:
                caps = plugin.capabilities()
                for cap in caps:
                    self.capabilities.append(cap)
                    self._handlers[cap.id] = plugin
                    logger.info("  capability: %s (%s)", cap.id, cap.kind)
            except Exception as e:
                logger.error("Plugin %s capabilities() failed: %s", plugin.name, e)
                if not on_load_failed:
                    health.status = "failed"
                    health.error = str(e)

            self.plugin_health[plugin.name] = health

            # Collect type definitions (annotate with owning plugin name for frontend UMD resolution)
            try:
                tdefs = plugin.type_defs()
                for td in tdefs:
                    td._plugin_name = plugin.name
                    self.type_defs.append(td)
                    logger.info("  type: %s (parent=%s)", td.name, td.parent or "none")
            except Exception as e:
                logger.error("Plugin %s type_defs() failed: %s", plugin.name, e)

            # Collect config schemas
            try:
                cs = plugin.config_schema()
                if cs:
                    self.config_schemas.append(cs)
                    logger.info("  config: %s (scope=%s)", cs["config_id"], cs.get("scope", "global"))
            except Exception as e:
                logger.error("Plugin %s config_schema() failed: %s", plugin.name, e)

            # Collect service declaration (if plugin provides a system service)
            svc_type = getattr(plugin, "service_type", "")
            svc_prefix = getattr(plugin, "service_capability_prefix", "")
            if svc_type and svc_prefix:
                self.service_declarations.append({
                    "service_type": svc_type,
                    "capability_prefix": svc_prefix,
                    "plugin_name": plugin.name,
                })
                logger.info("  service: %s via %s", svc_type, svc_prefix)

            # Collect trigger rules
            for tr in getattr(plugin, "triggers", []):
                rule = tr.model_dump() if hasattr(tr, "model_dump") else dict(tr)
                rule["_plugin"] = plugin.name
                self.trigger_rules.append(rule)
                logger.info("  trigger: %s -> %s (types=%s)", rule.get("event"), rule.get("capability"), rule.get("type_filter"))
            for cr in getattr(plugin, "chains", []):
                rule = cr.model_dump() if hasattr(cr, "model_dump") else dict(cr)
                rule["_plugin"] = plugin.name
                self.chain_rules.append(rule)
                logger.info("  chain: %s -> %s", rule.get("after"), rule.get("capability"))

        for plugin in self.plugins:
            try:
                plugin_ctx = PluginContext(
                    client=self.client,
                    bus=self.ctx.bus,
                    config=self._plugin_configs.get(plugin.name, {}),
                )
                plugin.on_startup(plugin_ctx)
            except Exception as e:
                logger.error("Plugin %s on_startup failed: %s", plugin.name, e, exc_info=True)

        logger.info(
            "Initialized %d plugins with %d capabilities",
            len(self.plugins),
            len(self.capabilities),
        )

    def execute(self, capability_id: str, inputs: dict[str, Any]) -> dict[str, Any]:
        """Execute a capability by dispatching to the owning plugin.

        Called by the petal's HTTP endpoint when the server dispatches a job.
        """
        plugin = self._handlers.get(capability_id)
        if plugin is None:
            raise ValueError(
                f"No handler for capability '{capability_id}'. "
                f"Available: {list(self._handlers.keys())}"
            )

        # Extract adapter config if injected by server (per-adapter credentials).
        # This overrides plugin-level config for this execution only.
        adapter_config = inputs.pop("_adapter_config", None)

        # Fetch fresh config from server (local HTTP, fast) so we always
        # use the latest saved config, not the stale startup snapshot.
        config = self._plugin_configs.get(plugin.name, {})
        if plugin.config_model is not None:
            fresh = self._fetch_plugin_config(plugin.name)
            if fresh:
                config = fresh
                self._plugin_configs[plugin.name] = fresh

        # Adapter config takes precedence over plugin config
        if adapter_config:
            config = {**config, **adapter_config}

        plugin_ctx = PluginContext(
            client=self.client,
            bus=self.ctx.bus,
            config=config,
        )

        t0 = time.monotonic()
        result = plugin.execute(capability_id, inputs, plugin_ctx)
        elapsed = time.monotonic() - t0

        logger.info(
            "Executed %s via %s in %.2fs",
            capability_id, plugin.name, elapsed,
        )
        return result

    def get_manifest(self, base_url: str = "") -> dict[str, Any]:
        """Return the full plugin manifest for server registration."""
        return {
            "plugins": [p.manifest(base_url) for p in self.plugins],
            "capabilities": [cap.model_dump() for cap in self.capabilities],
            "types": [td.model_dump(exclude_defaults=True) for td in self.type_defs],
        }

    def get_plugin_dir(self, plugin_name: str) -> Optional[Path]:
        """Get the filesystem directory for a plugin (for serving static files)."""
        # First: check _plugin_dir set during loading (works with nested dirs)
        for p in self.plugins:
            if p.name == plugin_name:
                d = getattr(p, "_plugin_dir", None)
                if d and Path(d).is_dir():
                    return Path(d)

        # Fallback: scan plugins_dir for matching directory name
        if not self.plugins_dir:
            return None
        root = Path(self.plugins_dir)
        # Check flat and one level nested
        for candidate in [root / plugin_name, *root.glob(f"*/{plugin_name}")]:
            if candidate.is_dir():
                return candidate
        return None

    def get_health_summary(self) -> list[dict]:
        """Return health status for all plugins."""
        return [h.model_dump() for h in self.plugin_health.values()]

    def shutdown(self) -> None:
        """Shutdown all plugins."""
        for plugin in reversed(self.plugins):
            try:
                plugin.on_shutdown()
            except Exception as e:
                logger.error("Plugin %s shutdown failed: %s", plugin.name, e)
        self.client.close()
