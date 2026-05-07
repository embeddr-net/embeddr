from __future__ import annotations

import hashlib
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Any, Optional

from fastapi import UploadFile
from fastapi.responses import FileResponse, Response

from embeddr_core.plugin_interface import EmbeddrPlugin, PluginIntent
from embeddr.core.config import get_data_dir
from embeddr.services.blob_registry import register_provider, register_resolver
from embeddr.services.blob_refs import BlobRef
from embeddr.services.uri_resolver import make_workspace_uri, resolve_uri

logger = logging.getLogger("embeddr.plugins.storage.local")


@dataclass
class LocalBlobProvider:
    name: str
    base_dir: Path

    def _dest_path(self, artifact_id: str, filename: str) -> Path:
        dest_dir = self.base_dir / "artifacts" / "uploads" / artifact_id
        dest_dir.mkdir(parents=True, exist_ok=True)
        return dest_dir / (filename or "upload.bin")

    def put_upload(
        self,
        *,
        artifact_id: str,
        filename: str,
        content_type: Optional[str],
        upload_file: UploadFile,
        confirmed: bool,
        key_hint: Optional[str] = None,
    ) -> BlobRef:
        if not confirmed:
            raise RuntimeError("confirmation_required")

        # DESTRUCTIVE: writes to disk
        dest_path = self._dest_path(artifact_id, filename)

        upload_file.file.seek(0)
        hasher = hashlib.sha256()
        size = 0
        with open(dest_path, "wb") as out:
            while True:
                chunk = upload_file.file.read(1024 * 1024)
                if not chunk:
                    break
                out.write(chunk)
                hasher.update(chunk)
                size += len(chunk)

        return BlobRef(
            provider=self.name,
            bucket=None,
            key=None,
            path=make_workspace_uri(str(dest_path)),
            etag=hasher.hexdigest(),
            content_type=content_type,
            size=size,
            artifact_id=artifact_id,
        )

    def stat(self, blob_ref: BlobRef) -> Optional[Dict[str, Any]]:
        path = resolve_uri(blob_ref.path) or blob_ref.path
        if not path or not os.path.exists(path):
            return None
        stat = os.stat(path)
        return {
            "size": stat.st_size,
            "etag": blob_ref.etag,
            "contentType": blob_ref.content_type,
            "lastModified": stat.st_mtime,
        }

    def delete(self, blob_ref: BlobRef) -> bool:
        # Optional: not implemented to avoid accidental destructive ops.
        return False


@dataclass
class LocalProxyResolver:
    name: str = "local-proxy"

    def resolve(self, blob_ref: BlobRef, purpose: str) -> Dict[str, Any]:
        if blob_ref.artifact_id:
            base = f"/api/artifacts/{blob_ref.artifact_id}"
            if purpose == "preview":
                return {"ok": True, "url": f"{base}/preview", "headers": None, "expiresAt": None}
            return {"ok": True, "url": f"{base}/content", "headers": None, "expiresAt": None}

        if blob_ref.path:
            return {"ok": True, "url": blob_ref.path, "headers": None, "expiresAt": None}

        return {"ok": False, "error": "blob_ref_unresolvable"}

    def resolve_response(self, blob_ref: BlobRef, purpose: str) -> Optional[Response]:
        path = resolve_uri(blob_ref.path) or blob_ref.path
        if not path or not os.path.exists(path):
            return None
        return FileResponse(
            path,
            media_type=blob_ref.content_type,
            headers={"Vary": "Origin"},
        )


class LocalStoragePlugin(EmbeddrPlugin):
    @property
    def name(self) -> str:
        return "embeddr-storage-local"

    @property
    def version(self) -> str:
        return "0.1.0"

    @property
    def intents(self):
        return [PluginIntent.REGISTER_CAPABILITY]

    def register_lotus(self):
        from .lotus_capabilities import get_local_storage_capabilities
        return get_local_storage_capabilities(plugin_name=self.name, version=self.version)

    def on_load(self, context=None) -> None:
        base_dir = Path(get_data_dir())
        provider = LocalBlobProvider(name="local", base_dir=base_dir)
        register_provider(provider)
        register_resolver("resolver.local",
                          LocalProxyResolver(), providers=["local"])
        logger.info("Registered local blob provider and resolver")
