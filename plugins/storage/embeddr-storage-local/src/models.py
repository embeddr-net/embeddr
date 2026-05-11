"""Pydantic models for the local storage plugin.

Mirrors plugins/storage/embeddr-storage-s3/src/models.py — every storage
plugin is shaped identically. Each instance points at a base directory on
the host filesystem; users can configure multiple (e.g. one for the primary
workspace, one for an external SSD, one for an archive mount).

The `workspace` instance is auto-seeded on first run by the plugin, pointing
at the server's data directory. Users can rename, add, or remove instances
via the config UI just like they do for s3.
"""
from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


class LocalStorageInstance(BaseModel):
    name: str = Field(default="workspace")
    base_dir: str = Field(
        default="",
        description=(
            "Absolute path to the directory that holds artifacts for this "
            "instance. Empty for the auto-seeded `workspace` instance — "
            "resolved to the server's data directory at runtime."
        ),
    )
    set_default: bool = False


class LocalStorageConfig(BaseModel):
    """Root config for the local storage plugin."""

    active_instance: Optional[str] = None
    default_instance: Optional[str] = None
    instances: List[LocalStorageInstance] = Field(default_factory=list)

    @field_validator("instances", mode="before")
    @classmethod
    def _normalize_instances(cls, value):
        if not value:
            return []
        normalized = []
        for item in value:
            if isinstance(item, str):
                normalized.append({"name": item})
            else:
                normalized.append(item)
        return normalized
