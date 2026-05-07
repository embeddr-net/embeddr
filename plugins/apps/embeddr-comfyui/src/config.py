"""ComfyUI endpoint configuration and selection logic."""
from __future__ import annotations

import random
from typing import Any, Dict, Mapping, Optional, Tuple
from urllib.parse import urlparse

from .models import ComfyConfig, ComfyEndpointConfig, ComfySelectionMode

DEFAULT_ENDPOINT_URL = "http://127.0.0.1:8188"

# In-memory round-robin counter and queue metrics (not persisted)
_rr_index = 0
_endpoint_metrics: Dict[str, Dict[str, Any]] = {}


def normalize_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    return str(url).strip().rstrip("/") or None


def coerce_config(value: Optional[Dict[str, Any]]) -> ComfyConfig:
    return ComfyConfig.model_validate(value or {})


def normalize_endpoints(cfg: ComfyConfig) -> list[ComfyEndpointConfig]:
    return list(cfg.endpoints or [])


def update_endpoint_metrics(
    endpoint_label: str,
    queue_remaining: Optional[int] = None,
) -> None:
    """Update in-memory queue metrics for least_queue selection."""
    if queue_remaining is None:
        return
    from datetime import datetime, timezone
    _endpoint_metrics[endpoint_label] = {
        "queue_remaining": int(queue_remaining),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }


def pick_endpoint(
    cfg: ComfyConfig,
    inputs: Mapping[str, Any],
) -> Tuple[str, Optional[str], str]:
    """Select endpoint and return (url, api_key, backend_type).

    Tries endpoint_key from inputs first, then active_endpoint from config,
    then falls back to selection_mode strategy.
    """
    global _rr_index

    endpoints = normalize_endpoints(cfg)
    if not endpoints:
        # Fail loud — the plugin seeds a default endpoint on startup, so an
        # empty list means the user explicitly removed all endpoints.
        raise RuntimeError(
            "No ComfyUI endpoint configured. "
            "Register one via Settings → ComfyUI before generating."
        )

    endpoint_key = str(inputs.get("endpoint_key") or "").strip() or None
    active_key = endpoint_key or cfg.active_endpoint

    # Try to match by label
    if active_key:
        key_normalized = active_key.strip().lower()
        for ep in endpoints:
            ep_label = (ep.label or "").strip().lower()
            ep_url = normalize_url(ep.url) or ""
            ep_host = ""
            try:
                ep_host = (urlparse(ep_url).hostname or "").strip().lower()
            except Exception:
                pass

            if (
                ep_label == key_normalized
                or ep_url.lower() == key_normalized
                or ep_host == key_normalized
            ):
                return normalize_url(ep.url) or DEFAULT_ENDPOINT_URL, ep.api_key, ep.backend_type

    # Selection mode strategies
    mode = (inputs.get("endpoint_strategy") or cfg.selection_mode or "active").lower()

    if mode == "active":
        # First endpoint is the default active
        ep = endpoints[0]
        return normalize_url(ep.url) or DEFAULT_ENDPOINT_URL, ep.api_key, ep.backend_type

    if mode in {"least_queue", "least_busy", "least_loaded"}:
        candidates = []
        for ep in endpoints:
            label = (ep.label or "").strip()
            metrics = _endpoint_metrics.get(label)
            qr = metrics.get("queue_remaining") if metrics else None
            if qr is not None:
                candidates.append((qr, ep))
        if candidates:
            candidates.sort(key=lambda item: item[0])
            ep = candidates[0][1]
            return normalize_url(ep.url) or DEFAULT_ENDPOINT_URL, ep.api_key, ep.backend_type

    if mode == "random":
        ep = random.choice(endpoints)
        return normalize_url(ep.url) or DEFAULT_ENDPOINT_URL, ep.api_key, ep.backend_type

    # round_robin or fallback
    idx = _rr_index % len(endpoints)
    _rr_index += 1
    ep = endpoints[idx]
    return normalize_url(ep.url) or DEFAULT_ENDPOINT_URL, ep.api_key, ep.backend_type
