from typing import Literal

from pydantic import BaseModel, Field


class DebugEffectConfig(BaseModel):
    """Effects debug overlay settings."""

    position: Literal[
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
    ] = Field(default="top-left")
    show_fps: bool = Field(default=True)
    show_active: bool = Field(default=True)
    show_hover: bool = Field(default=True)
