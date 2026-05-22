"""Embeddr Petal — plugin SDK and build tooling for Embeddr.

Install:
    pip install embeddr-petal

Write a plugin:
    from embeddr_petal import Plugin, action

    class MyPlugin(Plugin):
        name = "my-plugin"
        version = "0.1.0"

        @action("greet", description="Say hello")
        def greet(self, ctx, name: str = "world") -> dict:
            return {"message": f"Hello, {name}!"}

Build a plugin:
    embeddr-petal build --filter my-plugin
"""

__version__ = "0.1.0"

from embeddr_petal.plugin import (
    Plugin,
    PluginContext,
    PluginHealth,
    Capability,
    TypeDef,
    FeatureDef,
    TriggerRule,
    ChainRule,
    action,
    query,
    resolver,
)
from embeddr_petal import zen

__all__ = [
    "Plugin",
    "PluginContext",
    "PluginHealth",
    "Capability",
    "TypeDef",
    "FeatureDef",
    "TriggerRule",
    "ChainRule",
    "action",
    "query",
    "resolver",
    "zen",
]
