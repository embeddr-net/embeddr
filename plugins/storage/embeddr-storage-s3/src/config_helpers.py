"""Helpers for shaping raw S3 plugin config into an effective per-instance config.

Loaded lazily so the registry can refresh from disk at runtime without holding
stale data — `_select_s3_provider` over in the artifacts API and the
`on_load()` hook both call into here.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any, Dict, List, Optional


PLUGIN_NAME = "embeddr-storage-s3"
CONFIG_ID = f"{PLUGIN_NAME}.config"


@dataclass
class S3Config:
    """An effective, instance-resolved S3 config — ready to hand to boto3."""

    name: str
    bucket: str
    prefix: str
    public_base_url: Optional[str]
    endpoint_url: Optional[str]
    region: Optional[str]
    access_key_id: Optional[str]
    secret_access_key: Optional[str]
    session_token: Optional[str]
    use_path_style: bool
    set_default: bool


def load_raw_config() -> Dict[str, Any]:
    """Read the plugin's persisted config from the server config store."""
    from embeddr_core.services.config_service import resolve_plugin_config_for_plugin

    try:
        return resolve_plugin_config_for_plugin(
            plugin_name=PLUGIN_NAME,
            config_id=CONFIG_ID,
        ) or {}
    except Exception:
        return {}


def normalize_instance_name(value: Optional[str], index: int) -> str:
    name = str(value or "").strip()
    if name:
        return name
    return f"instance-{index + 1}"


def normalize_instances(cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    instances: List[Dict[str, Any]] = []
    raw_instances = cfg.get("instances")
    if isinstance(raw_instances, list):
        for idx, item in enumerate(raw_instances):
            if not isinstance(item, dict):
                continue
            name = normalize_instance_name(
                item.get("name") or item.get("id"), idx)
            instances.append({**item, "name": name})
    return instances


def select_active_instance(
    cfg: Dict[str, Any], instances: List[Dict[str, Any]]
) -> Optional[str]:
    active_instance = str(cfg.get("active_instance") or "").strip() or None
    if active_instance and any(inst.get("name") == active_instance for inst in instances):
        return active_instance

    default_instance = str(cfg.get("default_instance") or "").strip() or None
    if default_instance and any(inst.get("name") == default_instance for inst in instances):
        return default_instance

    for inst in instances:
        if inst.get("set_default"):
            return inst.get("name")

    if instances:
        return instances[0].get("name")
    return None


def redact_instance_secrets(instances: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    redacted = []
    for inst in instances:
        clone = dict(inst)
        clone.pop("s3_secret_access_key", None)
        clone.pop("s3_session_token", None)
        redacted.append(clone)
    return redacted


def build_s3_config(
    cfg: Dict[str, Any], instance_name: Optional[str] = None
) -> S3Config:
    """Pick an instance from ``cfg`` and return a fully-resolved S3Config.

    Falls back to AWS_* env vars for credentials when the instance leaves
    them blank. Raises if no bucket can be resolved.
    """
    instances = normalize_instances(cfg)
    target_name = instance_name or select_active_instance(cfg, instances)

    instance: Optional[Dict[str, Any]] = None
    if target_name:
        instance = next(
            (item for item in instances if item.get("name") == target_name),
            None,
        )
    if instance is None and instances:
        instance = instances[0]
    if instance is None:
        raise RuntimeError("s3_bucket is required")

    def _val(key: str):
        return instance.get(key) if instance.get(key) is not None else cfg.get(key)

    access_key_id = (
        _val("s3_access_key_id")
        or cfg.get("aws_access_key_id")
        or os.environ.get("AWS_ACCESS_KEY_ID")
    )
    secret_access_key = (
        _val("s3_secret_access_key")
        or cfg.get("aws_secret_access_key")
        or os.environ.get("AWS_SECRET_ACCESS_KEY")
    )
    session_token = (
        _val("s3_session_token")
        or cfg.get("aws_session_token")
        or os.environ.get("AWS_SESSION_TOKEN")
    )

    bucket = _val("s3_bucket") or ""
    if not bucket:
        raise RuntimeError("s3_bucket is required")

    prefix = (_val("s3_prefix") or "artifacts/uploads").strip("/")
    use_path_style = _val("s3_use_path_style")
    return S3Config(
        name=str(instance.get("name") or "default"),
        bucket=bucket,
        prefix=prefix,
        public_base_url=_val("s3_public_base_url"),
        endpoint_url=_val("s3_endpoint_url"),
        region=_val("s3_region"),
        access_key_id=access_key_id,
        secret_access_key=secret_access_key,
        session_token=session_token,
        use_path_style=bool(use_path_style if use_path_style is not None else True),
        set_default=bool(_val("set_default") or False),
    )
