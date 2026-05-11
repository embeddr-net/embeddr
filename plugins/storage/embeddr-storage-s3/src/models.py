"""Pydantic models for the S3 storage plugin.

S3StorageConfig drives the config UI. Each instance describes one bucket /
endpoint combination — users can configure multiple (e.g. one MinIO for dev,
one AWS for prod) and pick the active one via ``active_instance``.
"""
from __future__ import annotations

from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


class S3StorageInstance(BaseModel):
    name: str = Field(default="default")
    s3_bucket: str = Field(default="")
    s3_prefix: str = Field(default="artifacts/uploads")
    s3_endpoint_url: Optional[str] = None
    s3_region: Optional[str] = None
    s3_access_key_id: Optional[str] = None
    s3_secret_access_key: Optional[str] = None
    s3_session_token: Optional[str] = None
    s3_public_base_url: Optional[str] = None
    s3_use_path_style: bool = True
    set_default: bool = False


class S3StorageConfig(BaseModel):
    """Root config for the S3 storage plugin."""

    active_instance: Optional[str] = None
    default_instance: Optional[str] = None
    instances: List[S3StorageInstance] = Field(default_factory=list)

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
