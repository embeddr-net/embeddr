"""Zen UI declarations for plugins.

Plugins declare frontend components (panels, pages, widgets, docks, components)
that get reported to the server and loaded by the frontend shell.

Usage:
    from embeddr_petal import Plugin, action
    from embeddr_petal.zen import Panel, Page, Widget, Dock, Component

    class MyPlugin(Plugin):
        name = "my-plugin"
        version = "0.1.0"

        panels = [
            Panel(id="chat", title="LLM Chat", component="ChatPanel", icon="message-circle"),
        ]

        pages = [
            Page(id="settings", title="Settings", route="/my-plugin/settings", component="SettingsPage"),
        ]

    # Effects use Component with location="zen-effect":
    class RainPlugin(Plugin):
        name = "embeddr-zen-effect-rain"
        components = [
            Component(id="rain", component="RainEffect", location="zen-effect",
                      label="Rain", props={"layer": "over"}),
        ]

The frontend script bundle is expected at `{plugin_dir}/dist/index.umd.js`.
It must be a UMD bundle that attaches `window.{plugin_name_sanitized}Plugin`.
"""
from __future__ import annotations

from typing import Any, Optional

from pydantic import BaseModel, Field


class Panel(BaseModel):
    """A draggable panel in the Zen shell toolbox."""
    id: str
    title: str = ""
    component: str = ""          # React component name exported from the UMD bundle
    icon: str = ""               # lucide-react icon name
    props: dict[str, Any] = Field(default_factory=dict)
    options: dict[str, Any] = Field(default_factory=dict)


class Page(BaseModel):
    """A routable page in the Zen shell."""
    id: str
    title: str = ""
    route: str = ""              # URL path, e.g. "/my-plugin/settings"
    component: str = ""
    icon: str = ""
    props: dict[str, Any] = Field(default_factory=dict)
    options: dict[str, Any] = Field(default_factory=dict)  # e.g. {"panelable": false}


class Widget(BaseModel):
    """A widget in the command bar or header."""
    id: str
    title: str = ""
    component: str = ""
    slot: str = "command-bar"    # command-bar | header | sidebar
    icon: str = ""
    props: dict[str, Any] = Field(default_factory=dict)


class Dock(BaseModel):
    """A persistent dock panel (always visible, like a music player)."""
    id: str
    title: str = ""
    component: str = ""
    icon: str = ""
    props: dict[str, Any] = Field(default_factory=dict)
    options: dict[str, Any] = Field(default_factory=dict)


class Component(BaseModel):
    """A generic frontend component with location-based routing.

    Used for effects, overlays, sidebar items, and any custom frontend element.
    The `location` field determines where the component renders:
      - "zen-effect" → ZenEffectsLayer (visual overlays)
      - "zen-sidebar" → Sidebar section
      - "zen-overlay" → Full-screen overlay
      - "command-bar-widget" → Command bar widget
    """
    id: str
    component: str = ""          # React component name exported from UMD bundle
    location: str = ""           # Routing location (e.g. "zen-effect")
    label: str = ""
    icon: str = ""               # lucide-react icon name
    props: dict[str, Any] = Field(default_factory=dict)
    options: dict[str, Any] = Field(default_factory=dict)  # e.g. {"spawnOnly": true, "hidden": true}


class Renderable(BaseModel):
    """A reactive renderable — a plugin-owned UI that renders a live view
    of an event-driven resource (e.g. an in-flight generation, a backfill
    progress indicator, a live thumbnail).

    Registered into the frontend's renderable + reactive registries on
    manifest load. Matches against an item's `type` or `url` prefix;
    subscribes to the declared event types and renders the declared
    `component` from the plugin's UMD bundle.

    Usage:
        class ComfyUIPlugin(Plugin):
            renderables = [
                Renderable(
                    id="embeddr-comfyui.reactive",
                    component="ComfyReactiveRenderable",
                    match_type="comfy_latest",
                    uri_prefix="embeddr://reactive/comfyui/",
                    sources=["comfyui", "embeddr-comfyui"],
                    event_types=["comfy.execution_start", ...],
                    done_types=["comfy.execution_success"],
                    presentation={"label": "Comfy", "tone": "warning"},
                ),
            ]
    """
    id: str
    component: str                                          # UMD export name for the main renderer
    thumbnail_component: str = ""                           # optional UMD export for small-preview/playlist tile
    match_type: str = ""                                    # e.g. "comfy_latest"
    uri_prefix: str = ""                                    # e.g. "embeddr://reactive/comfyui/"
    priority: int = 50
    sources: list[str] = []                                 # event source field values
    event_types: list[str] = []                             # all event types this renderable cares about
    processing_types: list[str] = []                        # types that indicate active processing
    done_types: list[str] = []                              # types that signal completion
    error_types: list[str] = []
    artifact_id_paths: list[str] = []                       # dot-paths to extract artifact id from events
    preview_paths: list[str] = []                           # dot-paths to extract preview bytes/url
    prefer_final_artifact_only: bool = False
    presentation: dict[str, Any] = Field(default_factory=dict)  # label, short_label, logo_url, tone
    aliases: list[str] = []                                 # additional URI prefixes (back-compat)


class FrontendBundle(BaseModel):
    """Metadata about a plugin's frontend JS bundle."""
    script_path: str = "dist/index.js"   # relative to plugin dir
    css_path: Optional[str] = None       # optional CSS file
