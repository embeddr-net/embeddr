"""Register S3 providers + resolvers with embeddr.services.blob_registry.

Called from the plugin's on_load. We register one provider per configured
instance (provider name = "s3:<instance_name>") and additionally a bare "s3"
alias bound to the active instance, so legacy callers that look up "s3"
keep working.
"""
from __future__ import annotations

import logging

from embeddr.services.blob_registry import (
    register_provider,
    register_resolver,
    set_default_provider,
    set_default_resolver,
)

from .backend import S3BlobProvider, S3Resolver
from .config_helpers import (
    build_s3_config,
    load_raw_config,
    normalize_instances,
    select_active_instance,
)


def register_s3_backends(logger: logging.Logger | None = None) -> None:
    log = logger or logging.getLogger("embeddr.plugins.storage.s3")

    cfg_raw = load_raw_config()
    instances = normalize_instances(cfg_raw)
    if not instances:
        log.info("No S3 storage instances configured — provider will not be registered.")
        return

    active_instance = select_active_instance(cfg_raw, instances)

    for inst in instances:
        instance_name = str(inst.get("name") or "default")
        provider_name = f"s3:{instance_name}"
        register_provider(
            S3BlobProvider(name=provider_name, instance_name=instance_name)
        )
        register_resolver(
            f"resolver.s3:{instance_name}",
            S3Resolver(instance_name=instance_name),
            providers=[provider_name],
        )

    if active_instance:
        register_provider(
            S3BlobProvider(name="s3", instance_name=active_instance)
        )
        register_resolver(
            "resolver.s3",
            S3Resolver(instance_name=active_instance),
            providers=["s3"],
        )


    # Honor the legacy ``set_default`` flag — when set, this plugin claims the
    # global default provider slot so unhinted uploads land in S3.
    try:
        cfg = build_s3_config(cfg_raw, active_instance)
        if cfg.set_default or cfg_raw.get("set_default"):
            set_default_provider("s3")
            set_default_resolver("resolver.s3")
    except Exception as exc:
        log.warning("S3 storage config missing or invalid: %s", exc)

    log.info("Registered %d S3 blob provider(s); active=%s", len(instances), active_instance)
