"""Embeddr Dev Tools — developer utilities for testing and debugging.

Panels:
  DevTools — tabbed panel with Upload, Create Artifact, Execute, API Explorer
"""
from embeddr_petal import Plugin
from embeddr_petal.zen import Panel


class DevToolsPlugin(Plugin):
    name = "embeddr-devtools"
    version = "1.0.0"
    description = "Developer tools for testing uploads, executions, and API calls"
    tags = ["dev", "debug"]

    panels = [
        Panel(
            id="devtools",
            title="Dev Tools",
            component="DevTools",
            icon="Wrench",
            props={
                "defaultSize": {"width": 700, "height": 600},
                "defaultPosition": {"x": 150, "y": 80},
            },
            options={"instanceMode": "single"},
        ),
    ]
