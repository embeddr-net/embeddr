"""Rainbow grid effect — animated dot grid with mouse interaction."""
from embeddr_petal import Plugin
from embeddr_petal.zen import Component


class GridEffectPlugin(Plugin):
    name = "embeddr-zen-effect-grid"
    version = "0.1.0"
    description = "Animated rainbow dot grid with mouse interaction"

    components = [
        Component(
            id="grid-effect",
            component="GridEffect",
            location="zen-effect",
            label="Rainbow Grid",
            props={"layer": "under"},
            options={"spawnOnly": True, "hidden": True},
        ),
    ]
