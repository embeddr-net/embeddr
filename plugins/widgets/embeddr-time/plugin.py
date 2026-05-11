"""Embeddr Time — command-bar clock widget.

Petal port of the legacy embeddr-time plugin. Registers a Widget in the
command-bar (center slot) plus a get_time Lotus query so the widget can
calibrate against server time (avoids client-clock drift).
"""
from __future__ import annotations

from datetime import datetime

from embeddr_petal import Plugin, query
from embeddr_petal.zen import Widget


class TimePlugin(Plugin):
    name = "embeddr-time"
    version = "0.1.0"
    description = "Command-bar clock widget."
    tags = ["widget", "clock", "time"]

    widgets = [
        Widget(
            id="clock",
            title="Clock",
            component="ClockWidget",
            slot="command-bar",
            # props.slot picks left/center/right inside the bar (legacy used
            # the field for this); props.order controls position within the
            # section. usePluginWidgets reads both.
            props={"slot": "center", "order": 0},
        ),
    ]

    @query(
        "embeddr-time.get_time",
        description="Return the current server time (ISO + epoch ms + tz).",
        instructions=(
            "Used by the ClockWidget to calibrate against server time and "
            "avoid client-clock drift. Round-trip latency is halved as a "
            "best-effort offset on the client side."
        ),
        tags=["time", "internal"],
    )
    def get_time(self, ctx, **kwargs) -> dict:
        now = datetime.now().astimezone()
        return {
            "iso": now.isoformat(),
            "timestamp_ms": int(now.timestamp() * 1000),
            "timezone": str(now.tzinfo),
        }
