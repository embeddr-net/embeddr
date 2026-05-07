import time
import httpx
import asyncio
import mimetypes
import logging
from typing import Dict, Any, Optional
from urllib.parse import quote

# Minimal config assumption for plugin isolation
# Realistically this should come from plugin config or context
import os

COMFYUI_URL = os.environ.get("COMFYUI_URL")
logger = logging.getLogger(__name__)


class AsyncComfyClient:
    def __init__(self, url: str = None, *, api_key: Optional[str] = None, backend_type: str = "local"):
        base = url or COMFYUI_URL
        if not base:
            raise ValueError("ComfyUI URL is not configured")
        self.url = base.rstrip("/")
        self.api_key = api_key
        self.is_cloud = backend_type == "cloud"

        headers = {}
        if self.api_key:
            headers["X-API-Key"] = self.api_key

        self.client = httpx.AsyncClient(
            base_url=self.url,
            timeout=60,
            headers=headers,
            follow_redirects=True,
        )

    async def close(self):
        await self.client.aclose()

    async def is_available(self) -> bool:
        try:
            resp = await self.client.get("/api/system_stats" if self.is_cloud else "/system_stats", timeout=5)
            return resp.status_code == 200
        except Exception as e:
            logger.debug(f"Comfy check failed: {e}")
            return False

    async def queue_prompt(
        self, workflow_graph: Dict[str, Any], client_id: Optional[str] = None
    ) -> str:
        p: Dict[str, Any] = {"prompt": workflow_graph}
        if client_id:
            p["client_id"] = client_id

        endpoint = "/api/prompt" if self.is_cloud else "/prompt"
        resp = await self.client.post(endpoint, json=p)
        resp.raise_for_status()
        return resp.json()["prompt_id"]

    async def get_history(self, prompt_id: str) -> Dict[str, Any]:
        if self.is_cloud:
            return await self.get_history_v2(prompt_id)
        resp = await self.client.get(f"/history/{prompt_id}")
        resp.raise_for_status()
        return resp.json()

    async def get_history_v2(self, prompt_id: str) -> Dict[str, Any]:
        """Cloud-specific history endpoint with richer output data."""
        resp = await self.client.get(f"/api/history_v2/{prompt_id}")
        resp.raise_for_status()
        return resp.json()

    async def get_job_status(self, job_id: str) -> Dict[str, Any]:
        """Cloud-only: poll job status without WebSocket."""
        resp = await self.client.get(f"/api/job/{job_id}/status")
        resp.raise_for_status()
        return resp.json()

    async def get_queue(self) -> Dict[str, Any]:
        resp = await self.client.get("/api/queue" if self.is_cloud else "/queue")
        resp.raise_for_status()
        return resp.json()

    async def clear_queue(self) -> Dict[str, Any]:
        """Clear pending queue items in ComfyUI."""
        endpoint = "/api/queue" if self.is_cloud else "/queue"
        resp = await self.client.post(endpoint, json={"clear": True})
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, dict) else {"ok": True}

    async def delete_queue_items(self, prompt_ids: list[str]) -> Dict[str, Any]:
        """Delete specific prompt IDs from ComfyUI queue."""
        ids = [str(pid).strip()
               for pid in (prompt_ids or []) if str(pid).strip()]
        if not ids:
            return {"ok": True, "deleted": 0}
        endpoint = "/api/queue" if self.is_cloud else "/queue"
        resp = await self.client.post(endpoint, json={"delete": ids})
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, dict):
            data.setdefault("deleted", len(ids))
            return data
        return {"ok": True, "deleted": len(ids)}

    async def interrupt(self) -> Dict[str, Any]:
        """Interrupt active execution in ComfyUI."""
        endpoint = "/api/interrupt" if self.is_cloud else "/interrupt"
        resp = await self.client.post(endpoint, json={})
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, dict) else {"ok": True}

    async def get_object_info(self) -> Dict[str, Any]:
        """Get object info (node definitions) from ComfyUI."""
        endpoint = "/api/object_info" if self.is_cloud else "/object_info"
        resp = await self.client.get(endpoint)
        resp.raise_for_status()
        return resp.json()

    async def download_output(self, filename: str, subfolder: str = "", folder_type: str = "output") -> bytes:
        """Download an output file. Handles cloud 302 redirects to GCS automatically."""
        endpoint = "/api/view" if self.is_cloud else "/view"
        resp = await self.client.get(
            endpoint,
            params={
                "filename": filename,
                "subfolder": subfolder,
                "type": folder_type,
            },
        )
        resp.raise_for_status()
        return resp.content

    async def list_userdata_workflows(
        self,
        *,
        recurse: bool = True,
        split: bool = False,
        full_info: bool = True,
    ) -> list[Dict[str, Any]]:
        """List workflow files from ComfyUI userdata/workflows."""
        resp = await self.client.get(
            "/api/userdata",
            params={
                "dir": "workflows",
                "recurse": "true" if recurse else "false",
                "split": "true" if split else "false",
                "full_info": "true" if full_info else "false",
            },
        )
        resp.raise_for_status()
        data = resp.json()
        if isinstance(data, list):
            return data
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            return data["items"]
        return []

    async def get_userdata_workflow(self, workflow_path: str) -> Dict[str, Any]:
        """Load a workflow JSON from ComfyUI userdata/workflows by relative path."""
        relative_path = str(workflow_path or "").strip().lstrip("/")
        if relative_path.startswith("workflows/"):
            relative_path = relative_path[len("workflows/"):]
        encoded = quote(f"workflows/{relative_path}", safe="")
        resp = await self.client.get(f"/api/userdata/{encoded}")
        resp.raise_for_status()
        data = resp.json()
        if not isinstance(data, dict):
            raise ValueError("ComfyUI workflow payload must be a JSON object")
        return data

    async def upload_image(
        self, image_data: bytes, filename: str, overwrite: bool = False
    ) -> Dict[str, Any]:
        """Upload an image to ComfyUI."""
        content_type, _ = mimetypes.guess_type(filename)
        if content_type is None:
            content_type = "application/octet-stream"

        files = {"image": (filename, image_data, content_type)}
        data = {"overwrite": "true" if overwrite else "false"}

        endpoint = "/api/upload/image" if self.is_cloud else "/upload/image"
        resp = await self.client.post(endpoint, files=files, data=data)
        resp.raise_for_status()
        return resp.json()

    async def install_embeddr_artifact(
        self,
        artifact_id: str,
        *,
        library_kind: Optional[str] = None,
        file_name: Optional[str] = None,
        overwrite: bool = False,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "artifact_id": str(artifact_id).strip(),
            "overwrite": bool(overwrite),
        }
        if library_kind:
            payload["library_kind"] = str(library_kind).strip()
        if file_name:
            payload["file_name"] = str(file_name).strip()

        resp = await self.client.post("/embeddr/install-artifact", json=payload)
        resp.raise_for_status()
        return resp.json()

    def ws_url(self, client_id: str) -> str:
        """Build WebSocket URL, including auth token for cloud."""
        base = self.url.replace("http://", "ws://").replace("https://", "wss://")
        ws = f"{base}/ws?clientId={client_id}"
        if self.is_cloud and self.api_key:
            ws += f"&token={self.api_key}"
        return ws
