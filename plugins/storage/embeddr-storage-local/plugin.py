"""Embeddr Storage Local — petal-style plugin.

Registers local-filesystem BlobProviders + Resolvers with
embeddr.services.blob_registry, one per configured instance, mirroring the
s3 plugin exactly. On first run an instance named ``workspace`` is
auto-seeded pointing at the server's data directory; users can add more
instances (e.g. ``externalssd``) via the config UI.
"""
from __future__ import annotations

import logging

from embeddr_petal import Plugin, action, query

from .src.config_helpers import (
    PLUGIN_NAME,
    normalize_instances,
    select_active_instance,
)
from .src.models import LocalStorageConfig
from .src.registry import register_local_backends

logger = logging.getLogger("embeddr.plugins.storage.local")


class LocalStoragePlugin(Plugin):
    name = PLUGIN_NAME
    version = "1.0.0"
    description = "Local filesystem object storage backend."
    tags = ["storage", "local"]

    # ── Config ──────────────────────────────────────────────────

    config_model = LocalStorageConfig
    config_ui = {
        "order": ["instances", "active_instance", "default_instance"],
        "widgets": {
            "active_instance": "text",
            "default_instance": "text",
            "instances": "json",
        },
        "arrayEditors": {
            "instances": {
                "defaultKeyField": "active_instance",
                "keyFields": ["name", "base_dir"],
            },
        },
    }
    config_scope = "global"

    # ── Service declaration ─────────────────────────────────────

    service_type = "storage"
    service_capability_prefix = "storage.local"

    # ── Lifecycle ───────────────────────────────────────────────

    def on_load(self, ctx) -> None:
        try:
            register_local_backends(logger)
        except Exception as exc:
            logger.warning("Failed to register local backends: %s", exc)

    # ── Actions ─────────────────────────────────────────────────

    @query(
        f"{PLUGIN_NAME}.instances.list",
        description="List configured local storage instances.",
        instructions=(
            "Returns each configured instance (name, base_dir). The reserved "
            "`workspace` instance is bound to the server's data directory."
        ),
        tags=["storage", "local", "config"],
    )
    def list_instances(self, ctx, **kwargs) -> dict:
        cfg = dict(ctx.config or {})
        instances = normalize_instances(cfg)
        active = select_active_instance(cfg, instances)
        return {
            "ok": True,
            "active_instance": active,
            "instances": instances,
        }

    @action(
        f"{PLUGIN_NAME}.instances.use",
        description="Set the active local storage instance by name.",
        tags=["storage", "local", "config"],
    )
    def use_instance(self, ctx, instance_key: str = "", **kwargs) -> dict:
        instance_key = (instance_key or "").strip()
        if not instance_key:
            return {"ok": False, "error": "instance_key_required"}

        cfg = dict(ctx.config or {})
        instances = normalize_instances(cfg)
        if not any(inst.get("name") == instance_key for inst in instances):
            return {"ok": False, "error": "instance_not_found"}

        cfg["active_instance"] = instance_key
        try:
            ctx.client._put(f"/config/{self.name}", json={"value": cfg})
            ctx.config = cfg
        except Exception as exc:
            logger.warning("Failed to persist local active instance: %s", exc)
            return {"ok": False, "error": f"persist_failed: {exc}"}

        return {
            "ok": True,
            "active_instance": instance_key,
            "instances": instances,
        }
