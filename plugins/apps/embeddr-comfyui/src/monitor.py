"""ComfyUI WebSocket monitor — connects to ComfyUI instances and forwards events.

Runs as a background task started from plugin.on_startup(). Connects to each
configured endpoint's /ws, receives execution events, and forwards them via
ctx.emit() through the petal event bus to the Go server and frontend clients.

On execution_complete, triggers output retrieval to create artifacts.
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import struct
import uuid as uuid_mod
from typing import Any, Callable, Dict, Optional

import websockets

from .client import AsyncComfyClient
from .config import coerce_config, normalize_endpoints, update_endpoint_metrics

logger = logging.getLogger("embeddr.comfy.monitor")

STREAM_ALL = os.environ.get("EMBEDDR_STREAM_COMFY_WS", "1").lower() in {"1", "true", "yes", "on"}

# Shared client_id per endpoint — run_workflow must use the same client_id
# as the monitor so ComfyUI sends execution events to the right listener.
_active_client_ids: Dict[str, str] = {}


def get_monitor_client_id(endpoint_url: Optional[str] = None) -> Optional[str]:
    if endpoint_url and endpoint_url in _active_client_ids:
        return _active_client_ids[endpoint_url]
    if _active_client_ids:
        return next(iter(_active_client_ids.values()))
    return None


async def _monitor_endpoint(
    endpoint_url: str,
    endpoint_label: str,
    *,
    api_key: Optional[str] = None,
    backend_type: str = "local",
    emit: Callable,
    on_complete: Optional[Callable] = None,
):
    """Connect to a single ComfyUI WebSocket and emit events."""
    while True:
        client = AsyncComfyClient(url=endpoint_url, api_key=api_key, backend_type=backend_type)
        client_id = os.environ.get("EMBEDDR_COMFY_CLIENT_ID") or str(uuid_mod.uuid4())
        _active_client_ids[endpoint_url] = client_id
        ws_url = client.ws_url(client_id)
        await client.close()

        log_url = ws_url.split("&token=")[0] if "&token=" in ws_url else ws_url
        logger.info("Connecting to ComfyUI WebSocket at %s", log_url)

        current_prompt_id = None
        completed_prompts: set = set()

        try:
            async with websockets.connect(ws_url, open_timeout=5, close_timeout=5) as ws:
                logger.info("Connected to ComfyUI WebSocket (%s)", endpoint_label)
                emit("comfy.monitor.connected", {
                    "endpoint_url": endpoint_url,
                    "endpoint_label": endpoint_label,
                    "client_id": client_id,
                }, "comfyui")

                async def _fire_complete(pid: str):
                    if not pid or pid in completed_prompts:
                        return
                    completed_prompts.add(pid)
                    logger.info("Prompt completed: %s on %s", pid, endpoint_label)
                    emit("comfy.execution_complete", {
                        "prompt_id": pid,
                        "endpoint_url": endpoint_url,
                        "endpoint_label": endpoint_label,
                    }, "comfyui")
                    if on_complete:
                        asyncio.create_task(_safe_on_complete(
                            on_complete, pid,
                            endpoint_url, api_key, backend_type,
                        ))

                while True:
                    try:
                        message = await ws.recv()
                    except websockets.ConnectionClosed:
                        logger.warning("ComfyUI WebSocket closed (%s)", endpoint_label)
                        break

                    if isinstance(message, str):
                        try:
                            data = json.loads(message)
                        except json.JSONDecodeError:
                            continue

                        msg_type = data.get("type")
                        msg_data = data.get("data") or {}

                        # Verbose logging so we can see exactly what ComfyUI emits.
                        # On by default until completion is known-good; set
                        # EMBEDDR_COMFY_DEBUG=0 to silence.
                        if os.environ.get("EMBEDDR_COMFY_DEBUG", "1").lower() in {"1", "true", "yes"}:
                            if msg_type == "executing":
                                logger.info(
                                    "[comfy-ws] executing node=%s prompt_id=%s",
                                    msg_data.get("node") if isinstance(msg_data, dict) else None,
                                    msg_data.get("prompt_id") if isinstance(msg_data, dict) else None,
                                )
                            elif msg_type in (
                                "execution_start", "execution_success",
                                "execution_error", "execution_interrupted",
                                "execution_cached", "status",
                            ):
                                logger.info("[comfy-ws] %s data=%s", msg_type, msg_data)
                            else:
                                logger.debug("[comfy-ws] %s", msg_type)

                        # Track prompt transitions — new prompt starting means previous finished
                        if msg_type == "execution_start" and isinstance(msg_data, dict):
                            new_pid = msg_data.get("prompt_id")
                            if current_prompt_id and new_pid != current_prompt_id:
                                await _fire_complete(current_prompt_id)
                            current_prompt_id = new_pid

                        # ComfyUI's standard completion signal: `executing` with node=null.
                        # This fires once per prompt when all nodes are done — the most
                        # reliable way to know a single generation has finished.
                        if msg_type == "executing" and isinstance(msg_data, dict):
                            if msg_data.get("node") is None:
                                pid = msg_data.get("prompt_id") or current_prompt_id
                                logger.info(
                                    "[comfy-ws] COMPLETION signal (executing node=null) pid=%s",
                                    pid,
                                )
                                if pid:
                                    await _fire_complete(pid)
                                    if pid == current_prompt_id:
                                        current_prompt_id = None

                        # ComfyUI also emits execution_success on clean finish in
                        # recent versions — treat as a completion signal too.
                        if msg_type == "execution_success" and isinstance(msg_data, dict):
                            pid = msg_data.get("prompt_id") or current_prompt_id
                            logger.info("[comfy-ws] COMPLETION signal (execution_success) pid=%s", pid)
                            if pid:
                                await _fire_complete(pid)
                                if pid == current_prompt_id:
                                    current_prompt_id = None

                        # Report execution errors — don't leave the prompt hanging
                        if msg_type in ("execution_error", "execution_interrupted") and isinstance(msg_data, dict):
                            pid = msg_data.get("prompt_id") or current_prompt_id
                            if pid:
                                logger.warning(
                                    "[comfy-ws] %s for prompt %s: %s",
                                    msg_type, pid, msg_data.get("exception_message") or msg_data,
                                )
                                await _fire_complete(pid)
                                if pid == current_prompt_id:
                                    current_prompt_id = None

                        # Queue empty — current prompt (and all before it) are done.
                        # Kept as a fallback; the `executing node=null` path above is
                        # more reliable and fires per-prompt.
                        if msg_type == "status" and isinstance(msg_data, dict):
                            status_data = msg_data.get("status")
                            if isinstance(status_data, dict):
                                qr = status_data.get("exec_info", {}).get("queue_remaining")
                                if isinstance(qr, int):
                                    update_endpoint_metrics(endpoint_label, queue_remaining=qr)
                                if qr == 0 and current_prompt_id:
                                    await _fire_complete(current_prompt_id)
                                    current_prompt_id = None

                        # Forward all events with prompt_id correlation
                        if msg_type and STREAM_ALL:
                            payload = dict(msg_data) if isinstance(msg_data, dict) else {"data": msg_data}
                            payload["endpoint_url"] = endpoint_url
                            payload["endpoint_label"] = endpoint_label
                            if current_prompt_id:
                                payload["prompt_id"] = current_prompt_id
                            emit(f"comfy.{msg_type}", payload, "comfyui")

                    elif isinstance(message, bytes) and len(message) > 8:
                        # Binary preview images
                        msg_type_int = struct.unpack(">I", message[:4])[0]
                        image_data = message[8:]

                        is_png = image_data.startswith(b"\x89PNG\r\n\x1a\n")
                        is_jpeg = image_data.startswith(b"\xff\xd8")

                        if (msg_type_int == 1 or is_png or is_jpeg) and STREAM_ALL:
                            mime = "image/png" if is_png else "image/jpeg"
                            b64 = base64.b64encode(image_data).decode("utf-8")
                            emit("comfy.preview", {
                                "mime": mime,
                                "data": f"data:{mime};base64,{b64}",
                                "endpoint_url": endpoint_url,
                                "endpoint_label": endpoint_label,
                                "prompt_id": current_prompt_id,
                            }, "comfyui")

        except Exception as e:
            logger.error("ComfyUI WebSocket error (%s): %s", endpoint_label, e)
            emit("comfy.monitor.disconnected", {
                "endpoint_url": endpoint_url,
                "endpoint_label": endpoint_label,
                "error": str(e),
            }, "comfyui")
            await asyncio.sleep(5)

        await asyncio.sleep(1)


async def _safe_on_complete(on_complete, prompt_id, endpoint_url, api_key, backend_type):
    """Run on_complete callback without crashing the monitor."""
    try:
        await on_complete(prompt_id, endpoint_url, api_key, backend_type)
    except Exception as e:
        logger.error("on_complete failed for prompt %s: %s", prompt_id, e)


class ComfyMonitor:
    """Manages WebSocket connections to all configured ComfyUI endpoints.

    Started from plugin.on_startup(), runs as background asyncio tasks.
    """

    def __init__(self, ctx, plugin_name: str):
        self._ctx = ctx
        self._plugin_name = plugin_name
        self._tasks: Dict[str, asyncio.Task] = {}
        self._running = False
        self._on_complete: Optional[Callable] = None

    def set_on_complete(self, callback: Callable) -> None:
        """Set async callback(prompt_id, endpoint_url, api_key, backend_type) for execution completion."""
        self._on_complete = callback

    def _emit(self, event_type: str, payload: dict, source: str = "comfyui") -> None:
        self._ctx.emit(event_type, payload, source)

    async def run(self) -> None:
        """Main loop — periodically syncs endpoint config and manages monitor tasks."""
        self._running = True
        logger.info("ComfyUI monitor starting")

        while self._running:
            try:
                cfg = coerce_config(self._ctx.config)
                endpoints = normalize_endpoints(cfg)

                # Build map of label → endpoint info
                current: Dict[str, Dict[str, Any]] = {}
                for ep in endpoints:
                    label = (ep.label or "").strip()
                    if not label or not ep.url:
                        continue
                    current[label] = {
                        "url": ep.url.rstrip("/"),
                        "api_key": ep.api_key,
                        "backend_type": ep.backend_type,
                    }

                if not current:
                    # Expected briefly during first-run seeding; otherwise a
                    # configuration issue the user should see.
                    logger.warning(
                        "No ComfyUI endpoints configured — monitor idle. "
                        "Register one via Settings → ComfyUI.",
                    )

                # Start monitors for new endpoints
                for label, info in current.items():
                    task = self._tasks.get(label)
                    if task and not task.done():
                        continue
                    logger.info("Starting monitor for endpoint: %s (%s)", label, info["url"])
                    self._tasks[label] = asyncio.create_task(
                        _monitor_endpoint(
                            endpoint_url=info["url"],
                            endpoint_label=label,
                            api_key=info.get("api_key"),
                            backend_type=info.get("backend_type", "local"),
                            emit=self._emit,
                            on_complete=self._on_complete,
                        )
                    )

                # Cancel monitors for removed endpoints
                for label in list(self._tasks.keys()):
                    if label not in current:
                        task = self._tasks.pop(label)
                        task.cancel()
                        logger.info("Stopped monitor for removed endpoint: %s", label)

            except Exception as e:
                logger.error("Monitor sync error: %s", e)

            # Reload config every 10 seconds
            await asyncio.sleep(10)

    def stop(self) -> None:
        self._running = False
        for task in self._tasks.values():
            task.cancel()
        self._tasks.clear()
