from typing import Literal

from pydantic import BaseModel, Field


class FusionEffectConfig(BaseModel):
    """Layered fusion outline shader settings."""

    color_hex: str = Field(default="#00FFC8")
    padding: int = Field(default=36, ge=8, le=200)
    join_curve: Literal["round", "straight"] = Field(default="round")
    width: float = Field(default=6.0, ge=1.0, le=24.0)
    speed: float = Field(default=1.0, ge=0.1, le=4.0)
    direction: Literal["up", "down", "left", "right", "diagonal"] = Field(
        default="diagonal"
    )
    rainbow: bool = Field(default=False)
