"""Petal WebSocket client — connects to embeddr-server and handles
registration, heartbeats, and job dispatch.

Evolved from embeddr-cli/src/embeddr/worker/client.py, adapted for
the petal protocol (petal:* messages instead of worker:*).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import platform
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

logger = logging.getLogger("embeddr.petal.client")

HEARTBEAT_INTERVAL = 15  # seconds
RECONNECT_DELAY = 5  # seconds
MAX_RECONNECT_DELAY = 60  # seconds


@dataclass
class PetalConfig:
    """Configuration for this petal node."""
    server_url: str
    petal_key: str = ""
    petal_name: str = ""
    tags: list[str] = field(default_factory=list)
    max_concurrent_jobs: int = 4
    http_host: str = "127.0.0.1"
    http_port: int = 9100

    def __post_init__(self):
        if not self.petal_name:
            self.petal_name = platform.node() or "petal"

    @classmethod
    def from_env(cls) -> PetalConfig:
        server_url = os.environ.get("EMBEDDR_SERVER_URL", "")
        petal_key = os.environ.get("EMBEDDR_PETAL_KEY", "")
        petal_name = os.environ.get("EMBEDDR_PETAL_NAME", "")
        tags_raw = os.environ.get("EMBEDDR_PETAL_TAGS", "")
        tags = [t.strip() for t in tags_raw.split(",") if t.strip()] if tags_raw else []
        http_host = os.environ.get("EMBEDDR_PETAL_HOST", "127.0.0.1")
        http_port = int(os.environ.get("EMBEDDR_PETAL_PORT", "9100"))

        return cls(
            server_url=server_url,
            petal_key=petal_key,
            petal_name=petal_name,
            tags=tags,
            http_host=http_host,
            http_port=http_port,
        )

    @property
    def http_url(self) -> str:
        return f"http://{self.http_host}:{self.http_port}"


@dataclass
class PetalHealth:
    """System health metrics."""
    active_jobs: int = 0
    queue_depth: int = 0

    def collect(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "active_jobs": self.active_jobs,
            "queue_depth": self.queue_depth,
        }
        try:
            import psutil
            data["cpu_usage"] = psutil.cpu_percent(interval=0)
            data["memory_usage"] = psutil.virtual_memory().percent
        except ImportError:
            pass
        return data


@dataclass
class PetalState:
    """Runtime state of this petal."""
    connected: bool = False
    registered: bool = False
    petal_id: str = ""
    draining: bool = False
    active_jobs: dict[str, asyncio.Task] = field(default_factory=dict)
    capabilities: list[str] = field(default_factory=list)
    plugins: list[str] = field(default_factory=list)
    plugin_health: list[dict] = field(default_factory=list)
    type_defs: list[dict] = field(default_factory=list)
    config_schemas: list[dict] = field(default_factory=list)
    service_declarations: list[dict] = field(default_factory=list)
    services: dict[str, dict[str, str]] = field(default_factory=dict)


class PetalClient:
    """WebSocket client connecting this petal to embeddr-server.

    Handles registration, heartbeats, job dispatch, and event relay.
    """

    def __init__(
        self,
        config: PetalConfig,
        job_handler: Optional[Callable] = None,
    ):
        self.config = config
        self.job_handler = job_handler
        self.state = PetalState()
        self.health = PetalHealth()
        self._ws = None
        self._running = False
        self._reconnect_delay = RECONNECT_DELAY

    def _ws_url(self) -> str:
        base = self.config.server_url.rstrip("/")
        if base.startswith("https://"):
            base = "wss://" + base[8:]
        elif base.startswith("http://"):
            base = "ws://" + base[7:]
        return f"{base}/api/v1/petals/connect"

    def _headers(self) -> dict[str, str]:
        headers = {}
        if self.config.petal_key:
            headers["X-API-Key"] = self.config.petal_key
        return headers

    async def start(self) -> None:
        self._running = True
        logger.info(
            "Petal '%s' starting, connecting to %s",
            self.config.petal_name,
            self.config.server_url,
        )

        while self._running:
            try:
                await self._connect_and_run()
            except Exception as e:
                logger.error("Connection error: %s", e)

            if not self._running:
                break

            delay = min(self._reconnect_delay, MAX_RECONNECT_DELAY)
            logger.info("Reconnecting in %ds...", delay)
            await asyncio.sleep(delay)
            self._reconnect_delay = min(self._reconnect_delay * 2, MAX_RECONNECT_DELAY)

    async def stop(self) -> None:
        self._running = False
        self.state.connected = False
        self.state.registered = False

        for job_id, task in self.state.active_jobs.items():
            logger.info("Cancelling job %s", job_id)
            task.cancel()
        self.state.active_jobs.clear()

        if self._ws:
            try:
                await self._ws.close()
            except Exception:
                pass

        logger.info("Petal '%s' stopped", self.config.petal_name)

    async def _connect_and_run(self) -> None:
        try:
            import websockets
        except ImportError:
            logger.error("websockets package required. Install with: pip install websockets")
            self._running = False
            return

        ws_url = self._ws_url()
        logger.info("Connecting to %s", ws_url)

        async with websockets.connect(
            ws_url,
            additional_headers=self._headers(),
            ping_interval=20,
            ping_timeout=10,
        ) as ws:
            self._ws = ws
            self.state.connected = True
            self._reconnect_delay = RECONNECT_DELAY
            logger.info("Connected to server")

            await self._send_registration()

            heartbeat_task = asyncio.create_task(self._heartbeat_loop())

            try:
                async for message in ws:
                    await self._handle_message(message)
            finally:
                heartbeat_task.cancel()
                self.state.connected = False
                self.state.registered = False

    async def _send_registration(self) -> None:
        system_info = {
            "hostname": platform.node(),
            "platform": platform.system(),
            "python_version": platform.python_version(),
            "cpu_count": os.cpu_count() or 1,
        }

        try:
            import subprocess
            result = subprocess.run(
                ["nvidia-smi", "--query-gpu=name,memory.total",
                 "--format=csv,noheader,nounits"],
                capture_output=True, text=True, timeout=5,
            )
            if result.returncode == 0 and result.stdout.strip():
                system_info["gpu"] = result.stdout.strip().split("\n")[0]
        except Exception:
            pass

        try:
            import psutil
            system_info["memory_gb"] = round(psutil.virtual_memory().total / (1024 ** 3), 1)
        except ImportError:
            pass

        msg = {
            "type": "petal:register",
            "data": {
                "name": self.config.petal_name,
                "tags": self.config.tags,
                "plugins": self.state.plugins,
                "plugin_health": self.state.plugin_health,
                "capabilities": self.state.capabilities,
                "types": self.state.type_defs,
                "config_schemas": self.state.config_schemas,
                "service_declarations": self.state.service_declarations,
                "trigger_rules": getattr(self.state, "trigger_rules", []),
                "chain_rules": getattr(self.state, "chain_rules", []),
                "services": self.state.services,
                "max_concurrent_jobs": self.config.max_concurrent_jobs,
                "system": system_info,
                "http_url": self.config.http_url,
            },
        }
        await self._send(msg)
        logger.info("Registration sent (http_url=%s)", self.config.http_url)

    async def _heartbeat_loop(self) -> None:
        while self._running and self.state.connected:
            try:
                await asyncio.sleep(HEARTBEAT_INTERVAL)
                metrics = self.health.collect()
                metrics["active_jobs"] = len(self.state.active_jobs)
                await self._send({
                    "type": "petal:heartbeat",
                    "data": metrics,
                })
            except asyncio.CancelledError:
                break
            except Exception as e:
                logger.warning("Heartbeat error: %s", e)

    async def _handle_message(self, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            logger.warning("Invalid JSON: %s", raw[:200])
            return

        msg_type = msg.get("type", "")
        data = msg.get("data", {})

        if msg_type == "petal:registered":
            self.state.registered = True
            self.state.petal_id = data.get("petal_id", "")
            server = data.get("server", {})
            logger.info(
                "Registered with server (petal_id=%s, server=%s %s)",
                self.state.petal_id,
                server.get("name", "?"),
                server.get("version", "?"),
            )

        elif msg_type == "petal:job":
            await self._handle_job(data)

        elif msg_type == "petal:cancel":
            job_id = data.get("job_id")
            if job_id and job_id in self.state.active_jobs:
                self.state.active_jobs[job_id].cancel()

        elif msg_type == "petal:drain":
            self.state.draining = True
            logger.info("Entering drain mode")

        elif msg_type == "petal:event":
            # TODO: forward to local plugin event subscribers
            logger.debug("Event from server: %s", data.get("event_type"))

        elif msg_type == "error":
            logger.error("Error from server: %s", data.get("message", "unknown"))

        else:
            logger.debug("Unhandled message: %s", msg_type)

    async def _handle_job(self, data: dict) -> None:
        job_id = data.get("job_id")
        if not job_id:
            return

        if self.state.draining:
            await self._send({
                "type": "petal:reject",
                "data": {"job_id": job_id, "reason": "draining"},
            })
            return

        if len(self.state.active_jobs) >= self.config.max_concurrent_jobs:
            await self._send({
                "type": "petal:reject",
                "data": {"job_id": job_id, "reason": "at_capacity"},
            })
            return

        logger.info("Accepting job %s (capability=%s)", job_id, data.get("capability"))
        task = asyncio.create_task(self._run_job(job_id, data))
        self.state.active_jobs[job_id] = task

    async def _run_job(self, job_id: str, data: dict) -> None:
        try:
            await self._send({
                "type": "petal:progress",
                "data": {"job_id": job_id, "progress": 0.0, "stage": "starting"},
            })

            if self.job_handler:
                result = await self.job_handler(job_id, data, self._report_progress)
            else:
                result = None

            if result is not None:
                await self._send({
                    "type": "petal:complete",
                    "data": {"job_id": job_id, "output": result},
                })
            else:
                await self._send({
                    "type": "petal:error",
                    "data": {"job_id": job_id, "error": "No handler or handler returned None"},
                })

        except asyncio.CancelledError:
            await self._send({
                "type": "petal:error",
                "data": {"job_id": job_id, "error": "Job cancelled"},
            })
        except Exception as e:
            logger.error("Job %s failed: %s", job_id, e, exc_info=True)
            await self._send({
                "type": "petal:error",
                "data": {"job_id": job_id, "error": str(e)},
            })
        finally:
            self.state.active_jobs.pop(job_id, None)

    async def _report_progress(self, job_id: str, progress: float, stage: str = "") -> None:
        await self._send({
            "type": "petal:progress",
            "data": {"job_id": job_id, "progress": progress, "stage": stage},
        })

    async def emit_event(self, event_type: str, payload: dict = None, source: str = "plugin") -> None:
        """Send a plugin event to the server's event bus."""
        await self._send({
            "type": "petal:event",
            "data": {
                "event_type": event_type,
                "source": source,
                "payload": payload or {},
            },
        })

    async def _send(self, msg: dict) -> None:
        if self._ws:
            try:
                await self._ws.send(json.dumps(msg))
            except Exception as e:
                logger.warning("Send failed: %s", e)
