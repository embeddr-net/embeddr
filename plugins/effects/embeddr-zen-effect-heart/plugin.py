"""Heart zen effect — heart-shaped cursor trail."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component


class ZenEffectHeartPlugin(Plugin):
    name = "embeddr-zen-effect-heart"
    version = "0.1.0"
    description = "Heart-shaped cursor trail effect."
    tags = ["effect", "zen", "heart", "cursor"]

    components = [
        Component(
            id="heart-cursor-effect",
            component="HeartCursorEffect",
            location="zen-effect",
            label="Heart Cursor Trail",
            props={"layer": "over", "scope": "global"},
        ),
    ]
