"""Embeddr Petal — plugin SDK and runtime for embeddr-server.

Install: pip install embeddr-petal

Build a plugin:
    from embeddr_petal import Plugin, action

    class MyPlugin(Plugin):
        name = "my-plugin"
        version = "0.1.0"

        @action("greet", description="Say hello")
        def greet(self, ctx, name: str = "world") -> dict:
            return {"message": f"Hello, {name}!"}

Run as petal:
    EMBEDDR_SERVER_URL=http://localhost:8003 python -m embeddr_petal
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
    "action",
    "query",
    "resolver",
    "zen",
]
