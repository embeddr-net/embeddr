"""Helpers for resolving local storage instances from plugin config.

Mirrors the s3 plugin's config_helpers — same function names, same shapes —
so callers that look up storage instances treat both plugins identically.
The only plugin-specific bit is `WORKSPACE_INSTANCE` which is the well-known
name reserved for the server's data directory.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional


PLUGIN_NAME = "embeddr-storage-local"
CONFIG_ID = f"{PLUGIN_NAME}.config"

# Reserved name for the auto-seeded instance bound to EMBEDDR_DATA_DIR. Old
# `workspace://X` URIs are migrated to `local://workspace/X` so this name has
# back-compat semantics — don't rename without a DB migration.
WORKSPACE_INSTANCE = "workspace"


@dataclass
class LocalConfig:
    """An effective, instance-resolved local-storage config."""

    name: str
    base_dir: Path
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

    # Prefer the workspace instance as the implicit default when nothing else
    # is set — keeps single-instance setups working without configuration.
    for inst in instances:
        if inst.get("name") == WORKSPACE_INSTANCE:
            return WORKSPACE_INSTANCE

    if instances:
        return instances[0].get("name")
    return None


def resolve_base_dir(instance: Dict[str, Any]) -> Path:
    """Return the absolute base_dir for an instance.

    Empty/missing base_dir on the `workspace` instance resolves to the
    server's data directory at call time — keeps the auto-seeded instance
    portable across workspace moves.
    """
    raw = str(instance.get("base_dir") or "").strip()
    name = str(instance.get("name") or "")
    if not raw and name == WORKSPACE_INSTANCE:
        from embeddr.core.config import get_data_dir
        return Path(get_data_dir())
    return Path(raw).expanduser()


def build_local_config(
    cfg: Dict[str, Any], instance_name: Optional[str] = None
) -> LocalConfig:
    """Pick an instance from ``cfg`` and return a fully-resolved LocalConfig."""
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
        raise RuntimeError("no local storage instance is configured")

    return LocalConfig(
        name=str(instance.get("name") or WORKSPACE_INSTANCE),
        base_dir=resolve_base_dir(instance),
        set_default=bool(instance.get("set_default") or False),
    )


def get_instance_base_dir(instance_name: str) -> Optional[Path]:
    """Convenience helper for core URI resolution.

    Returns the base_dir for the named instance, or None if not configured.
    Falls back to the data directory for the reserved `workspace` instance
    even when the plugin config is empty (first-boot grace).
    """
    cfg = load_raw_config()
    instances = normalize_instances(cfg)
    for inst in instances:
        if inst.get("name") == instance_name:
            return resolve_base_dir(inst)
    if instance_name == WORKSPACE_INSTANCE:
        from embeddr.core.config import get_data_dir
        return Path(get_data_dir())
    return None
