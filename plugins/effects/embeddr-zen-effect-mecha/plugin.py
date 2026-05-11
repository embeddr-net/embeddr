"""Mecha zen effect — mecha-inspired HUD grid overlay."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component

from .models import MechaEffectConfig


class ZenEffectMechaPlugin(Plugin):
    name = "embeddr-zen-effect-mecha"
    version = "0.1.0"
    description = "Mecha-styled HUD overlay — grid, panel-link lines, frame chrome."
    tags = ["effect", "zen", "mecha", "hud"]

    config_model = MechaEffectConfig
    config_id = "mecha"
    config_ui = {
        "order": [
            "line_color", "accent_color", "line_opacity", "accent_opacity",
            "line_width", "grid_spacing", "show_grid", "show_panel_links",
            "show_frame",
        ],
        "widgets": {
            "line_color": "color",
            "accent_color": "color",
            "line_opacity": "number",
            "accent_opacity": "number",
            "line_width": "number",
            "grid_spacing": "number",
            "show_grid": "boolean",
            "show_panel_links": "boolean",
            "show_frame": "boolean",
        },
    }
    config_scope = "global"

    components = [
        Component(
            id="mecha-effect",
            component="MechaEffect",
            location="zen-effect",
            label="Mecha HUD Overlay",
            props={"layer": "under"},
        ),
    ]
