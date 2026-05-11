"""Debug zen effect — overlay showing FPS, active elements, hover state."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component

from .models import DebugEffectConfig


class ZenEffectDebugPlugin(Plugin):
    name = "embeddr-zen-effect-debug"
    version = "0.1.0"
    description = "Debug visual overlay — FPS, active layers, hover state."
    tags = ["effect", "zen", "debug", "dev"]

    config_model = DebugEffectConfig
    config_id = "debug"
    config_ui = {
        "order": ["position", "show_fps", "show_active", "show_hover"],
        "widgets": {
            "position": "select",
            "show_fps": "boolean",
            "show_active": "boolean",
            "show_hover": "boolean",
        },
    }
    config_scope = "global"

    components = [
        Component(
            id="debug-effect",
            component="DebugEffect",
            location="zen-effect",
            label="Effects Debug Overlay",
        ),
    ]
