"""Fusion zen effect — layered animated outline shader."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component

from .models import FusionEffectConfig


class ZenEffectFusionPlugin(Plugin):
    name = "embeddr-zen-effect-fusion"
    version = "0.1.0"
    description = "Blends layered visual treatments — animated color outline shader."
    tags = ["effect", "zen", "fusion", "outline"]

    config_model = FusionEffectConfig
    config_id = "fusion"
    config_ui = {
        "order": [
            "color_hex", "rainbow", "padding", "join_curve",
            "width", "speed", "direction",
        ],
        "widgets": {
            "color_hex": "color",
            "rainbow": "boolean",
            "padding": "number",
            "join_curve": "select",
            "width": "number",
            "speed": "number",
            "direction": "select",
        },
    }
    config_scope = "global"

    components = [
        Component(
            id="fusion-effect",
            component="FusionEffect",
            location="zen-effect",
            label="Fusion Effect",
            props={"layer": "under"},
        ),
    ]
