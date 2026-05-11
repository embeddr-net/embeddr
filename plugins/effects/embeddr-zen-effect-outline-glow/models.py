from typing import Literal

from pydantic import BaseModel, Field


class OutlineGlowConfig(BaseModel):
    """Outline-glow viewport halo settings."""

    # Animation style. "off" leaves the component mounted but invisible —
    # useful if you want to toggle from the config UI without unloading.
    mode: Literal["breathing", "static", "rainbow", "pulse", "off"] = Field(
        default="breathing",
    )

    # CSS color used by every mode except `rainbow` (which cycles hue).
    color: str = Field(default="#00FFC8")

    # Outer radius of the inset glow in px (controls "softness").
    thickness: int = Field(default=96, ge=12, le=320)

    # Peak alpha at the loudest part of the animation cycle.
    intensity: float = Field(default=0.45, ge=0.05, le=1.0)

    # Seconds per full animation cycle (breath/rainbow/pulse). Ignored in
    # `static` and `off` modes.
    period: float = Field(default=8.0, ge=1.0, le=60.0)

    # CSS mix-blend-mode for the overlay. "screen" reads as additive light
    # (good on dark themes); "overlay"/"multiply" tint the underlying UI;
    # "normal" sits on top opaquely.
    blend_mode: Literal["screen", "overlay", "multiply", "normal"] = Field(
        default="screen",
    )

    # When true, the glow draws on top of dialogs/panels (z-index 9999).
    # Otherwise it sits behind everything (z-index -1).
    always_on_top: bool = Field(default=False)
