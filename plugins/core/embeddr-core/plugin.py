"""Embeddr Core — essential pages, panels, and display actions.

Frontend:
  ExplorerPage     — Browser + detail composition for navigating artifacts
  MediaFrame       — View/play a single media artifact (image, video, audio)
  SystemPanel      — Server status, connected petals, capabilities, configuration
  LightboxPanel    — Full-screen viewer

Display actions (LLM-callable) live here, not on embeddr-llm, because they
own the UI surface they target. Other plugins (and any LLM) consume them
as ordinary lotus capabilities.
"""
from __future__ import annotations

from typing import Any, Optional

from embeddr_petal import Plugin, action
from embeddr_petal.zen import Panel, Page


class CorePlugin(Plugin):
    name = "embeddr-core"
    version = "1.0.0"
    description = "Core panels, pages, and display actions"
    tags = ["core"]

    panels = [
        Panel(
            id="media-frame",
            title="Media Frame",
            component="MediaFrame",
            icon="Film",
            props={
                "defaultSize": {"width": 500, "height": 600},
            },
        ),
        Panel(
            id="lightbox",
            title="Lightbox",
            component="LightboxPanel",
            icon="Maximize2",
            props={
                "defaultSize": {"width": 900, "height": 720},
                "defaultPosition": {"x": 110, "y": 70},
            },
        ),
        Panel(
            id="compare",
            title="Compare",
            component="ComparePanel",
            icon="Columns",
            props={
                "defaultSize": {"width": 800, "height": 600},
                "defaultPosition": {"x": 130, "y": 90},
            },
        ),
        Panel(
            id="system-panel",
            title="System",
            component="SystemPanel",
            icon="Settings2",
            props={
                "defaultSize": {"width": 600, "height": 800},
                "defaultPosition": {"x": 140, "y": 70},
            },
            options={"instanceMode": "single"},
        ),
        Panel(
            id="pipelines",
            title="Pipelines",
            component="PipelinesPanel",
            icon="Zap",
            props={
                "defaultSize": {"width": 480, "height": 600},
                "defaultPosition": {"x": 200, "y": 100},
            },
            options={"instanceMode": "single"},
        ),
        Panel(
            id="plugin-explorer",
            title="Plugin Explorer",
            component="PluginExplorer",
            icon="Boxes",
            props={
                "defaultSize": {"width": 1100, "height": 720},
                "defaultPosition": {"x": 120, "y": 80},
            },
            options={"instanceMode": "single"},
        ),
    ]

    pages = [
        Page(
            id="explorer",
            title="Explorer",
            route="/explorer",
            component="ExplorerPage",
            icon="Compass",
        ),
        Page(
            id="plugin-explorer",
            title="Plugins",
            route="/plugins",
            component="PluginExplorerPage",
            icon="Boxes",
        ),
    ]

    # ── Display actions ────────────────────────────────────────────
    # All emit the `ui.display_media_frame` event. The zen-shell event
    # bridge listens for it and opens / spawns the canonical media frame.
    # Every call defaults to `spawn: true` so successive displays produce
    # *new* panels instead of clobbering the previous one — pass an explicit
    # `panel_id` (or `spawn: false`) to reuse a specific window.

    @action(
        "embeddr-core.display_media_frame",
        description=(
            "Open a media frame showing an artifact, a remote resource "
            "(stash://, http://, file://, etc.), or a mixed list."
        ),
        instructions=(
            "Show media to the user — single image/video/audio or a mixed "
            "list. URIs with a scheme (stash://, http://, file://) route "
            "through registered resolvers automatically.\n"
            "\n"
            "ALWAYS pass a descriptive `title` — each call spawns its own "
            "panel, and users navigate between them by title.\n"
            "\n"
            "Shapes (use whichever fits):\n"
            "  - uri='stash://local/gallery/17041'     — single remote resource\n"
            "  - artifact_id='<uuid-or-@N>'            — single artifact\n"
            "  - items=[{url|artifactId, ...}]         — multiple, mixed\n"
            "\n"
            "By default each call OPENS A NEW PANEL. To reuse an existing "
            "frame, pass `panel_id='my-id'` (and `spawn=False`)."
        ),
        tags=["display", "media", "ui", "artifact", "resource"],
    )
    def display_media_frame(
        self,
        ctx,
        uri: str = "",
        artifact_id: str = "",
        items: Optional[list] = None,
        title: str = "",
        mode: str = "replace",
        panel_id: str = "",
        spawn: bool = True,
        **kwargs: Any,
    ) -> dict:
        normalized: list = []

        if isinstance(items, list) and items:
            for entry in items:
                if isinstance(entry, dict):
                    normalized.append(entry)
                elif isinstance(entry, str) and entry.strip():
                    if "://" in entry:
                        normalized.append({"url": entry.strip()})
                    else:
                        normalized.append({"artifactId": entry.strip()})

        if uri and uri.strip():
            normalized.append({"url": uri.strip()})

        if artifact_id and artifact_id.strip():
            normalized.append({"artifactId": artifact_id.strip()})

        if not normalized:
            return {
                "ok": False,
                "error": "Provide at least one of: uri, artifact_id, items.",
            }

        # Derive a reasonable default title if the caller didn't provide one
        # so users can tell panels apart in the task bar / window list.
        resolved_title = (title or "").strip()
        if not resolved_title:
            first = normalized[0]
            if isinstance(first, dict):
                if first.get("title"):
                    resolved_title = str(first["title"]).strip()
                elif first.get("url"):
                    resolved_title = str(first["url"]).strip()
                elif first.get("artifactId"):
                    resolved_title = f"Artifact {str(first['artifactId'])[:8]}"
        if len(normalized) > 1:
            resolved_title = f"{resolved_title or 'Gallery'} ({len(normalized)})"
        if not resolved_title:
            resolved_title = "Media"

        payload: dict = {
            "items": normalized,
            "mode": mode or "replace",
            "title": resolved_title,
        }

        # Default behavior: spawn a fresh panel so multiple displays don't
        # thrash the same window. Caller can opt into reuse by passing
        # panel_id and spawn=False.
        if panel_id and not spawn:
            payload["panelId"] = panel_id
            payload["targetWindowId"] = panel_id
            payload["spawn"] = False
        else:
            # Even with an explicit panel_id, spawn=True still produces a
            # new panel (panel_id becomes its identity but not a reuse key).
            if panel_id:
                payload["panelId"] = panel_id
            payload["spawn"] = True

        ctx.emit("ui.display_media_frame", payload)
        return {
            "ok": True,
            "status": "completed",
            "count": len(normalized),
            "title": resolved_title,
            "panel_id": panel_id or None,
        }

    @action(
        "embeddr-core.display_artifact",
        description="Open a single artifact in the media viewer.",
        instructions=(
            "Convenience for a single artifact. Pass the artifact id "
            "(UUID or `@N` alias). For URI-schemed resources (stash://, "
            "http://, file://) use display_media_frame with `uri` instead — "
            "this action does not run resolvers."
        ),
        tags=["display", "artifact", "ui"],
    )
    def display_artifact(self, ctx, artifact_id: str = "", **kwargs: Any) -> dict:
        if not artifact_id or not artifact_id.strip():
            return {"ok": False, "error": "artifact_id required"}
        return self.display_media_frame(
            ctx, artifact_id=artifact_id.strip(), spawn=True,
        )

    @action(
        "embeddr-core.display_compare",
        description=(
            "Open a side-by-side / slider compare panel for two artifacts "
            "or remote resources."
        ),
        instructions=(
            "Show two media items together for visual comparison. The panel "
            "supports a swipe slider (for two image sources) and an "
            "always-available split view, with swap and drag-drop to "
            "either side.\n"
            "\n"
            "Shapes (use whichever fits):\n"
            "  - primary={...}, secondary={...}    — explicit pair\n"
            "  - items=[a, b]                       — list, first two used\n"
            "  - artifact_ids=['<uuid>', '<uuid>']  — pair by id\n"
            "\n"
            "By default each call OPENS A NEW PANEL. To reuse an existing "
            "compare, pass `panel_id='my-id'` and `spawn=False`."
        ),
        tags=["display", "compare", "ui", "media"],
    )
    def display_compare(
        self,
        ctx,
        primary: Optional[dict] = None,
        secondary: Optional[dict] = None,
        items: Optional[list] = None,
        artifact_ids: Optional[list] = None,
        title: str = "",
        panel_id: str = "",
        spawn: bool = True,
        **kwargs: Any,
    ) -> dict:
        normalized: list = []

        if isinstance(items, list) and items:
            for entry in items[:2]:
                if isinstance(entry, dict):
                    normalized.append(entry)
                elif isinstance(entry, str) and entry.strip():
                    if "://" in entry:
                        normalized.append({"url": entry.strip()})
                    else:
                        normalized.append({"artifactId": entry.strip()})

        if not normalized and isinstance(artifact_ids, list) and artifact_ids:
            for raw in artifact_ids[:2]:
                value = str(raw or "").strip()
                if value:
                    normalized.append({"artifactId": value})

        if not normalized:
            for slot in (primary, secondary):
                if isinstance(slot, dict):
                    normalized.append(slot)

        normalized = normalized[:2]

        if not normalized:
            return {
                "ok": False,
                "error": "Provide at least one of: primary/secondary, items, artifact_ids.",
            }

        resolved_title = (title or "").strip() or "Compare"

        payload: dict = {
            "items": normalized,
            "title": resolved_title,
        }

        if panel_id and not spawn:
            payload["panelId"] = panel_id
            payload["targetWindowId"] = panel_id
            payload["spawn"] = False
        else:
            if panel_id:
                payload["panelId"] = panel_id
            payload["spawn"] = True

        ctx.emit("ui:display_compare", payload)
        return {
            "ok": True,
            "status": "completed",
            "count": len(normalized),
            "title": resolved_title,
            "panel_id": panel_id or None,
        }

    @action(
        "embeddr-core.display_gallery",
        description="Open a multi-item gallery in the media viewer.",
        instructions=(
            "Show a list of artifacts and/or remote resources. Pass `items` "
            "as either dicts ({artifactId|url}) or plain strings (anything "
            "containing `://` is treated as a URI; everything else as an "
            "artifact id)."
        ),
        tags=["display", "gallery", "ui"],
    )
    def display_gallery(self, ctx, items: Optional[list] = None, **kwargs: Any) -> dict:
        if not items:
            return {"ok": False, "error": "items required"}
        return self.display_media_frame(ctx, items=items, spawn=True)
