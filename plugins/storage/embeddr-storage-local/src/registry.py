"""Register local providers + resolvers with embeddr.services.blob_registry.

Symmetrical with the s3 plugin: one provider per configured instance
(``local:<instance_name>``) plus a bare ``local`` alias bound to the active
instance. On first run with empty config, auto-seed an instance named
``workspace`` that points at the server's data directory — this is the URL
authority for legacy ``workspace://X`` URIs (which are migrated to
``local://workspace/X`` in the DB).

URI scheme translation for ``local://<instance>/<rel>`` is handled by
``apps/cli/src/embeddr/services/uri_resolver.py::_resolve_local_uri`` which
calls this plugin's ``config_helpers.get_instance_base_dir`` to look up the
absolute base path. No URI resolver registry is needed.
"""
from __future__ import annotations

import logging
from typing import Any, Dict

from embeddr.services.blob_registry import (
    register_provider,
    register_resolver,
    set_default_provider,
    set_default_resolver,
)

from .backend import LocalBlobProvider, LocalProxyResolver
from .config_helpers import (
    CONFIG_ID,
    PLUGIN_NAME,
    WORKSPACE_INSTANCE,
    build_local_config,
    load_raw_config,
    normalize_instances,
    select_active_instance,
)


def _ensure_workspace_instance(log: logging.Logger) -> Dict[str, Any]:
    """Auto-seed the workspace instance into config on first run.

    Empty config -> writes one instance named `workspace` (with base_dir
    blank so it resolves to data_dir at call time). Persists via the same
    server config API the petal adapter uses, so it survives restarts.
    """
    cfg = load_raw_config() or {}
    instances = normalize_instances(cfg)
    if instances:
        return cfg

    seed = {
        "instances": [
            {
                "name": WORKSPACE_INSTANCE,
                "base_dir": "",  # empty → resolved to data_dir at runtime
                "set_default": True,
            }
        ],
        "active_instance": WORKSPACE_INSTANCE,
        "default_instance": WORKSPACE_INSTANCE,
    }

    try:
        from embeddr_core.services.config_service import set_plugin_config
        from embeddr.db.session import get_engine
        from sqlmodel import Session
        with Session(get_engine()) as session:
            set_plugin_config(
                session=session,
                plugin_name=PLUGIN_NAME,
                config_id=CONFIG_ID,
                value=seed,
                scope="global",
            )
            session.commit()
        log.info("Seeded default local storage instance: %s", WORKSPACE_INSTANCE)
    except Exception as exc:
        log.warning(
            "Could not persist default local storage config (%s); "
            "running with in-memory seed.",
            exc,
        )

    return seed


def register_local_backends(logger: logging.Logger | None = None) -> None:
    log = logger or logging.getLogger("embeddr.plugins.storage.local")

    cfg_raw = _ensure_workspace_instance(log)
    instances = normalize_instances(cfg_raw)
    if not instances:
        log.warning("No local storage instances configured after seeding — skipping.")
        return

    active_instance = select_active_instance(cfg_raw, instances) or WORKSPACE_INSTANCE

    for inst in instances:
        instance_name = str(inst.get("name") or WORKSPACE_INSTANCE)
        provider_name = f"local:{instance_name}"
        register_provider(
            LocalBlobProvider(name=provider_name, instance_name=instance_name)
        )
        register_resolver(
            f"resolver.local:{instance_name}",
            LocalProxyResolver(name=f"local-proxy:{instance_name}"),
            providers=[provider_name],
        )

    register_provider(LocalBlobProvider(name="local", instance_name=active_instance))
    register_resolver(
        "resolver.local",
        LocalProxyResolver(),
        providers=["local"],
    )

    # The local provider is the platform's default until a remote plugin
    # claims it (s3 with set_default=true). Matches the prior behavior where
    # the legacy local plugin would register first and the registry picked
    # the first registered provider as default.
    try:
        cfg = build_local_config(cfg_raw, active_instance)
        if cfg.set_default or cfg_raw.get("set_default"):
            set_default_provider("local")
            set_default_resolver("resolver.local")
    except Exception as exc:
        log.warning("Local storage config missing or invalid: %s", exc)

    log.info(
        "Registered %d local blob provider(s); active=%s",
        len(instances), active_instance,
    )
