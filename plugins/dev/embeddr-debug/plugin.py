"""Embeddr Debug — system monitoring and diagnostic panel.

Tabs:
  Executions   — execution queue with status, filtering, detail drill-down
  Routes       — all registered API routes with method badges
  Clients      — connected WebSocket clients and petals
  System       — server info, capabilities, type registry
"""
from embeddr_petal import Plugin
from embeddr_petal.zen import Panel


class DebugPlugin(Plugin):
    name = "embeddr-debug"
    version = "1.0.0"
    description = "Debug and monitoring panel"
    tags = ["debug", "admin"]

    panels = [
        Panel(
            id="debug-panel",
            title="Debug Panel",
            component="DebugPanel",
            icon="Terminal",
            props={
                "defaultSize": {"width": 900, "height": 700},
                "defaultPosition": {"x": 100, "y": 60},
            },
            options={"instanceMode": "single"},
        ),
    ]
