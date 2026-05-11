from pydantic import BaseModel, Field


class MechaEffectConfig(BaseModel):
    """Mecha HUD overlay settings."""

    line_color: str = Field(default="var(--mecha-line, #f4f4f4)")
    accent_color: str = Field(default="var(--mecha-accent, #ff8a00)")
    line_opacity: float = Field(default=0.45, ge=0.0, le=1.0)
    accent_opacity: float = Field(default=0.7, ge=0.0, le=1.0)
    line_width: float = Field(default=1.2, ge=0.5, le=4.0)
    grid_spacing: int = Field(default=72, ge=24, le=200)
    show_grid: bool = Field(default=True)
    show_panel_links: bool = Field(default=True)
    show_frame: bool = Field(default=True)
