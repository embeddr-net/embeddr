"""Plugin introspection — load a plugin.py and extract all metadata.

Unlike the old SDK introspection which needed 275 lines of shims, the new
Plugin class + @action decorators make capabilities self-describing.
We just load the module, find the Plugin subclass, and read its attributes.
"""
from __future__ import annotations

import importlib.util
import inspect
import logging
import sys
from dataclasses import dataclass, field
from pathlib import Path
from types import ModuleType
from typing import Any, Optional

from embeddr_petal.plugin import Plugin, _ActionMeta

logger = logging.getLogger("embeddr.petal.introspect")


@dataclass
class PluginIntrospection:
    """Everything we can learn about a plugin by loading it."""
    name: str
    version: str
    description: str
    tags: list[str]
    capabilities: list[dict[str, Any]]
    panels: list[dict[str, Any]]
    pages: list[dict[str, Any]]
    widgets: list[dict[str, Any]]
    docks: list[dict[str, Any]]
    components: list[dict[str, Any]]
    renderables: list[dict[str, Any]]
    has_frontend: bool
    errors: list[str] = field(default_factory=list)


def introspect_plugin(plugin_dir: Path) -> PluginIntrospection:
    """Load a plugin.py and extract all metadata without running it.

    This adds the plugin directory to sys.path temporarily so that
    relative imports within the plugin (e.g. from .src.models import ...)
    work correctly.
    """
    plugin_py = plugin_dir / "plugin.py"
    if not plugin_py.exists():
        return PluginIntrospection(
            name=plugin_dir.name, version="0.0.0", description="",
            tags=[], capabilities=[], panels=[], pages=[],
            widgets=[], docks=[], components=[], renderables=[],
            has_frontend=False,
            errors=[f"No plugin.py found in {plugin_dir}"],
        )

    errors: list[str] = []
    module_name = f"embeddr_plugins.{plugin_dir.name.replace('-', '_')}"

    # Ensure parent package exists
    if "embeddr_plugins" not in sys.modules:
        pkg = ModuleType("embeddr_plugins")
        pkg.__path__ = []
        sys.modules["embeddr_plugins"] = pkg

    # Add plugin dir and its parent to path for relative imports
    paths_to_add = [str(plugin_dir), str(plugin_dir.parent)]
    for p in paths_to_add:
        if p not in sys.path:
            sys.path.insert(0, p)

    try:
        spec = importlib.util.spec_from_file_location(
            module_name,
            str(plugin_py),
            submodule_search_locations=[str(plugin_dir)],
        )
        if spec is None or spec.loader is None:
            return PluginIntrospection(
                name=plugin_dir.name, version="0.0.0", description="",
                tags=[], capabilities=[], panels=[], pages=[],
                widgets=[], docks=[], components=[], renderables=[],
                has_frontend=False,
                errors=["Failed to create module spec"],
            )

        module = importlib.util.module_from_spec(spec)
        module.__path__ = [str(plugin_dir)]
        module.__package__ = module_name
        sys.modules[module_name] = module
        spec.loader.exec_module(module)

    except Exception as e:
        return PluginIntrospection(
            name=plugin_dir.name, version="0.0.0", description="",
            tags=[], capabilities=[], panels=[], pages=[],
            widgets=[], docks=[], components=[], renderables=[],
            has_frontend=False,
            errors=[f"Import error: {e}"],
        )

    # Find Plugin subclass
    plugin_cls = _find_plugin_class(module)
    if plugin_cls is None:
        return PluginIntrospection(
            name=plugin_dir.name, version="0.0.0", description="",
            tags=[], capabilities=[], panels=[], pages=[],
            widgets=[], docks=[], components=[], renderables=[],
            has_frontend=False,
            errors=["No Plugin subclass found"],
        )

    try:
        instance = plugin_cls()
    except Exception as e:
        return PluginIntrospection(
            name=plugin_cls.name or plugin_dir.name,
            version=plugin_cls.version or "0.0.0",
            description=plugin_cls.description or "",
            tags=getattr(plugin_cls, "tags", []),
            capabilities=[], panels=[], pages=[],
            widgets=[], docks=[], components=[], renderables=[],
            has_frontend=False,
            errors=[f"Instantiation error: {e}"],
        )

    # Extract capabilities from @action decorators
    caps = []
    for cap in instance.capabilities():
        caps.append(cap.model_dump())

    # Extract zen UI declarations
    def _serialize_list(items: list) -> list[dict]:
        result = []
        for item in items:
            if hasattr(item, "model_dump"):
                result.append(item.model_dump())
            elif isinstance(item, dict):
                result.append(item)
        return result

    return PluginIntrospection(
        name=instance.name,
        version=instance.version,
        description=instance.description,
        tags=instance.tags,
        capabilities=caps,
        panels=_serialize_list(instance.panels),
        pages=_serialize_list(instance.pages),
        widgets=_serialize_list(instance.widgets),
        docks=_serialize_list(instance.docks),
        components=_serialize_list(instance.components),
        renderables=_serialize_list(instance.renderables),
        has_frontend=instance.has_frontend,
        errors=errors,
    )


def _find_plugin_class(module: ModuleType) -> Optional[type[Plugin]]:
    """Find the first Plugin subclass in a module."""
    for attr_name in dir(module):
        attr = getattr(module, attr_name)
        if (
            isinstance(attr, type)
            and issubclass(attr, Plugin)
            and attr is not Plugin
            and getattr(attr, "name", "")
        ):
            return attr
    return None
