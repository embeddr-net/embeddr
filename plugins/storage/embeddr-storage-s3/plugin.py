"""Embeddr Storage S3 — petal-style plugin.

Registers S3 BlobProviders + Resolvers with embeddr.services.blob_registry so
the storage service can route uploads/downloads against any configured S3
instance. Exposes Lotus actions for instance management (list/use/register/
update/remove/test) and a custom React config renderer so users manage
instances via a proper UI instead of a JSON blob.

Each configured instance becomes a provider named ``s3:<instance_name>``,
and the active instance also claims the bare ``s3`` alias for default routing.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

from embeddr_petal import Plugin, action, query

from .src.config_helpers import (
    PLUGIN_NAME,
    build_s3_config,
    normalize_instances,
    redact_instance_secrets,
    select_active_instance,
)
from .src.models import S3StorageConfig
from .src.registry import register_s3_backends

logger = logging.getLogger("embeddr.plugins.storage.s3")


# Field set we care about on an instance record — used by register/update to
# keep the schema in one place and avoid drift with the Pydantic model.
_INSTANCE_FIELDS = (
    "name",
    "s3_bucket",
    "s3_prefix",
    "s3_endpoint_url",
    "s3_region",
    "s3_access_key_id",
    "s3_secret_access_key",
    "s3_session_token",
    "s3_public_base_url",
    "s3_use_path_style",
    "set_default",
)
_SECRET_FIELDS = {"s3_secret_access_key", "s3_session_token"}


def _coerce_instance_input(
    inputs: Dict[str, Any], *, existing: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Pull instance fields out of a raw input dict, with sane defaults.

    When ``existing`` is provided, missing or blank secret fields keep their
    current value so the UI never has to round-trip them.
    """
    base: Dict[str, Any] = dict(existing or {})
    for key in _INSTANCE_FIELDS:
        if key not in inputs:
            continue
        value = inputs[key]
        # Skip blank secrets on update — keep what's already saved.
        if key in _SECRET_FIELDS and existing is not None:
            if value is None or value == "":
                continue
        base[key] = value
    return base


class S3StoragePlugin(Plugin):
    name = PLUGIN_NAME
    version = "1.0.0"
    description = "S3-compatible object storage backend (AWS, MinIO, R2, etc.)"
    tags = ["storage", "s3"]

    # ── Config ──────────────────────────────────────────────────

    config_model = S3StorageConfig
    config_ui = {
        "order": ["instances", "active_instance", "default_instance"],
        "widgets": {
            "active_instance": "text",
            "default_instance": "text",
            "instances": "json",
        },
    }
    config_renderer = "S3ConfigRenderer"
    config_scope = "global"

    # ── Service declaration ─────────────────────────────────────

    service_type = "storage"
    service_capability_prefix = "storage.s3"

    # ── Lifecycle ───────────────────────────────────────────────

    def on_load(self, ctx) -> None:
        try:
            register_s3_backends(logger)
        except Exception as exc:
            logger.warning("Failed to register S3 backends: %s", exc)

    # ── Helpers ─────────────────────────────────────────────────

    def _read_config(self, ctx) -> Dict[str, Any]:
        """Always read the latest persisted config — ctx.config can be stale
        when a UI write just landed and the petal adapter hasn't refreshed."""
        try:
            current = ctx.client._get(f"/config/{self.name}")
            return dict(current.get("value", {}) if current else {})
        except Exception:
            return dict(ctx.config or {})

    def _persist_config(self, ctx, cfg: Dict[str, Any]) -> Optional[str]:
        try:
            ctx.client._put(f"/config/{self.name}", json={"value": cfg})
            ctx.config = cfg
            return None
        except Exception as exc:
            logger.warning("Failed to persist S3 config: %s", exc)
            return str(exc)

    # ── Actions ─────────────────────────────────────────────────

    @query(
        f"{PLUGIN_NAME}.instances.list",
        description="List configured S3 storage instances.",
        instructions=(
            "Returns each configured instance (bucket, endpoint, region, prefix). "
            "Secrets are redacted unless include_secrets=true."
        ),
        tags=["storage", "s3", "config"],
    )
    def list_instances(self, ctx, include_secrets: bool = False, **kwargs) -> dict:
        cfg = self._read_config(ctx)
        instances = normalize_instances(cfg)
        active = select_active_instance(cfg, instances)
        if not include_secrets:
            instances = redact_instance_secrets(instances)
        return {
            "ok": True,
            "active_instance": active,
            "default_provider_is_s3": bool(cfg.get("set_default")),
            "instances": instances,
        }

    @action(
        f"{PLUGIN_NAME}.instances.use",
        description="Set the active S3 storage instance by name.",
        tags=["storage", "s3", "config"],
    )
    def use_instance(self, ctx, instance_key: str = "", **kwargs) -> dict:
        instance_key = (instance_key or "").strip()
        if not instance_key:
            return {"ok": False, "error": "instance_key_required"}

        cfg = self._read_config(ctx)
        instances = normalize_instances(cfg)
        if not any(inst.get("name") == instance_key for inst in instances):
            return {"ok": False, "error": "instance_not_found"}

        cfg["active_instance"] = instance_key
        err = self._persist_config(ctx, cfg)
        if err:
            return {"ok": False, "error": f"persist_failed: {err}"}

        return {
            "ok": True,
            "active_instance": instance_key,
            "instances": redact_instance_secrets(instances),
        }

    @action(
        f"{PLUGIN_NAME}.instances.register",
        description="Register a new S3 storage instance.",
        instructions=(
            "Required: name, s3_bucket. Optional: s3_endpoint_url (for S3-"
            "compatible services like SeaweedFS/MinIO/R2), s3_region, "
            "s3_access_key_id, s3_secret_access_key, s3_prefix, "
            "s3_use_path_style, s3_public_base_url. Set set_active=true to "
            "make this the active instance."
        ),
        tags=["storage", "s3", "config"],
    )
    def register_instance(
        self,
        ctx,
        name: str = "",
        s3_bucket: str = "",
        s3_endpoint_url: str = "",
        s3_region: str = "",
        s3_access_key_id: str = "",
        s3_secret_access_key: str = "",
        s3_session_token: str = "",
        s3_prefix: str = "artifacts/uploads",
        s3_public_base_url: str = "",
        s3_use_path_style: bool = True,
        set_default: bool = False,
        set_active: bool = True,
        **kwargs,
    ) -> dict:
        name = (name or "").strip()
        if not name:
            return {"ok": False, "error": "name_required"}
        if not (s3_bucket or "").strip():
            return {"ok": False, "error": "s3_bucket_required"}

        cfg = self._read_config(ctx)
        instances = normalize_instances(cfg)
        if any(inst.get("name") == name for inst in instances):
            return {"ok": False, "error": "instance_name_exists"}

        new_instance = _coerce_instance_input({
            "name": name,
            "s3_bucket": s3_bucket,
            "s3_endpoint_url": s3_endpoint_url or None,
            "s3_region": s3_region or None,
            "s3_access_key_id": s3_access_key_id or None,
            "s3_secret_access_key": s3_secret_access_key or None,
            "s3_session_token": s3_session_token or None,
            "s3_prefix": s3_prefix or "artifacts/uploads",
            "s3_public_base_url": s3_public_base_url or None,
            "s3_use_path_style": bool(s3_use_path_style),
            "set_default": bool(set_default),
        })

        instances.append(new_instance)
        cfg["instances"] = instances
        if set_active or not cfg.get("active_instance"):
            cfg["active_instance"] = name

        err = self._persist_config(ctx, cfg)
        if err:
            return {"ok": False, "error": f"persist_failed: {err}"}

        return {
            "ok": True,
            "active_instance": cfg.get("active_instance"),
            "instances": redact_instance_secrets(instances),
        }

    @action(
        f"{PLUGIN_NAME}.instances.update",
        description="Update fields on an existing S3 storage instance.",
        instructions=(
            "Pass `instance_key` (the existing name) plus any subset of the "
            "instance fields. Blank secret fields keep their current values."
        ),
        tags=["storage", "s3", "config"],
    )
    def update_instance(
        self,
        ctx,
        instance_key: str = "",
        new_name: str = "",
        s3_bucket: str = "",
        s3_endpoint_url: str = "",
        s3_region: str = "",
        s3_access_key_id: str = "",
        s3_secret_access_key: str = "",
        s3_session_token: str = "",
        s3_prefix: str = "",
        s3_public_base_url: str = "",
        s3_use_path_style: Optional[bool] = None,
        set_default: Optional[bool] = None,
        **kwargs,
    ) -> dict:
        instance_key = (instance_key or "").strip()
        if not instance_key:
            return {"ok": False, "error": "instance_key_required"}

        cfg = self._read_config(ctx)
        instances = normalize_instances(cfg)
        index = next(
            (i for i, inst in enumerate(instances) if inst.get("name") == instance_key),
            None,
        )
        if index is None:
            return {"ok": False, "error": "instance_not_found"}

        existing = instances[index]

        updates: Dict[str, Any] = {}
        if new_name and new_name.strip() and new_name.strip() != instance_key:
            renamed = new_name.strip()
            if any(inst.get("name") == renamed for inst in instances):
                return {"ok": False, "error": "instance_name_exists"}
            updates["name"] = renamed
        if s3_bucket:
            updates["s3_bucket"] = s3_bucket
        if s3_endpoint_url:
            updates["s3_endpoint_url"] = s3_endpoint_url
        if s3_region:
            updates["s3_region"] = s3_region
        if s3_access_key_id:
            updates["s3_access_key_id"] = s3_access_key_id
        if s3_secret_access_key:
            updates["s3_secret_access_key"] = s3_secret_access_key
        if s3_session_token:
            updates["s3_session_token"] = s3_session_token
        if s3_prefix:
            updates["s3_prefix"] = s3_prefix
        if s3_public_base_url:
            updates["s3_public_base_url"] = s3_public_base_url
        if s3_use_path_style is not None:
            updates["s3_use_path_style"] = bool(s3_use_path_style)
        if set_default is not None:
            updates["set_default"] = bool(set_default)

        merged = _coerce_instance_input(updates, existing=existing)
        instances[index] = merged
        cfg["instances"] = instances

        # If we renamed the active instance, follow it.
        if cfg.get("active_instance") == instance_key and "name" in updates:
            cfg["active_instance"] = updates["name"]
        if cfg.get("default_instance") == instance_key and "name" in updates:
            cfg["default_instance"] = updates["name"]

        err = self._persist_config(ctx, cfg)
        if err:
            return {"ok": False, "error": f"persist_failed: {err}"}

        return {
            "ok": True,
            "active_instance": cfg.get("active_instance"),
            "instances": redact_instance_secrets(instances),
        }

    @action(
        f"{PLUGIN_NAME}.instances.remove",
        description="Remove an S3 storage instance by name.",
        tags=["storage", "s3", "config"],
    )
    def remove_instance(self, ctx, instance_key: str = "", **kwargs) -> dict:
        instance_key = (instance_key or "").strip()
        if not instance_key:
            return {"ok": False, "error": "instance_key_required"}

        cfg = self._read_config(ctx)
        instances = normalize_instances(cfg)
        remaining = [inst for inst in instances if inst.get("name") != instance_key]
        if len(remaining) == len(instances):
            return {"ok": False, "error": "instance_not_found"}

        cfg["instances"] = remaining
        if cfg.get("active_instance") == instance_key:
            cfg["active_instance"] = remaining[0]["name"] if remaining else None
        if cfg.get("default_instance") == instance_key:
            cfg["default_instance"] = None

        err = self._persist_config(ctx, cfg)
        if err:
            return {"ok": False, "error": f"persist_failed: {err}"}

        return {
            "ok": True,
            "active_instance": cfg.get("active_instance"),
            "instances": redact_instance_secrets(remaining),
        }

    @action(
        f"{PLUGIN_NAME}.instances.test",
        description="Test connectivity to an S3 storage instance (HeadBucket).",
        instructions=(
            "Pass `instance_key` for a saved instance OR pass full credentials "
            "inline (s3_bucket + s3_endpoint_url + s3_access_key_id + "
            "s3_secret_access_key) to test before saving."
        ),
        tags=["storage", "s3", "config"],
    )
    def test_instance(
        self,
        ctx,
        instance_key: str = "",
        s3_bucket: str = "",
        s3_endpoint_url: str = "",
        s3_region: str = "",
        s3_access_key_id: str = "",
        s3_secret_access_key: str = "",
        s3_use_path_style: bool = True,
        **kwargs,
    ) -> dict:
        try:
            import boto3
            from botocore.config import Config as BotoConfig
            from botocore.exceptions import ClientError, EndpointConnectionError
        except Exception as exc:
            return {"ok": False, "error": f"boto3_unavailable: {exc}"}

        # Resolve the connection params either from a saved instance or the
        # ad-hoc inline form values.
        if instance_key:
            cfg = self._read_config(ctx)
            try:
                resolved = build_s3_config(cfg, instance_key)
            except Exception as exc:
                return {"ok": False, "error": f"config_error: {exc}"}
            bucket = resolved.bucket
            endpoint_url = resolved.endpoint_url
            region = resolved.region
            access_key = resolved.access_key_id
            secret_key = resolved.secret_access_key
            session_token = resolved.session_token
            path_style = resolved.use_path_style
        else:
            if not s3_bucket:
                return {"ok": False, "error": "s3_bucket_required"}
            bucket = s3_bucket
            endpoint_url = s3_endpoint_url or None
            region = s3_region or None
            access_key = s3_access_key_id or None
            secret_key = s3_secret_access_key or None
            session_token = None
            path_style = bool(s3_use_path_style)

        boto_config = BotoConfig(
            s3={"addressing_style": "path" if path_style else "virtual"}
        )
        try:
            client = boto3.client(
                "s3",
                endpoint_url=endpoint_url,
                region_name=region,
                aws_access_key_id=access_key,
                aws_secret_access_key=secret_key,
                aws_session_token=session_token,
                config=boto_config,
            )
            client.head_bucket(Bucket=bucket)
        except EndpointConnectionError as exc:
            return {"ok": False, "error": f"endpoint_unreachable: {exc}"}
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "unknown")
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            return {
                "ok": False,
                "error": f"{code}: {msg}",
                "http_status": exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode"),
            }
        except Exception as exc:
            return {"ok": False, "error": str(exc)}

        return {
            "ok": True,
            "bucket": bucket,
            "endpoint_url": endpoint_url,
            "region": region,
        }
