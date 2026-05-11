"""Outline glow effect — viewport halo with selectable mode + color."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component

from .models import OutlineGlowConfig


class OutlineGlowPlugin(Plugin):
    name = "embeddr-zen-effect-outline-glow"
    version = "0.1.0"
    description = "Viewport-edge halo with breathing / static / rainbow / pulse modes."
    tags = ["effect", "zen", "glow", "ambient"]

    config_model = OutlineGlowConfig
    config_id = "glow"
    config_ui = {
        "order": [
            "mode", "color", "thickness", "intensity", "period",
            "blend_mode", "always_on_top",
        ],
        "widgets": {
            "mode": "select",
            "color": "color",
            "thickness": "number",
            "intensity": "number",
            "period": "number",
            "blend_mode": "select",
            "always_on_top": "boolean",
        },
    }
    config_scope = "global"

    components = [
        Component(
            id="outline-glow",
            component="OutlineGlow",
            location="zen-effect",
            label="Outline Glow",
            props={"layer": "over"},
            options={"spawnOnly": True, "hidden": True},
        ),
    ]
