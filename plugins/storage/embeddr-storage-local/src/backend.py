"""Local BlobProvider + Resolver — instance-aware, mirrors the s3 plugin.

Each provider instance owns a base directory; uploads land at
``<base_dir>/artifacts/uploads/<artifact_id>/<filename>`` and the resulting
BlobRef carries ``local://<instance_name>/<rel_path>`` so URIs say both
*which storage* and *which location*. The reserved ``workspace`` instance
is bound to the server's data directory.
"""
from __future__ import annotations

import hashlib
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from fastapi import UploadFile
from fastapi.responses import FileResponse, Response

from embeddr.services.blob_refs import BlobRef

from .config_helpers import (
    LocalConfig,
    build_local_config,
    load_raw_config,
)

logger = logging.getLogger("embeddr.plugins.storage.local")


def _make_local_uri(instance_name: str, base_dir: Path, absolute_path: str) -> str:
    """Build a ``local://<instance>/<rel_path>`` URI for an absolute path.

    Falls back to the raw absolute path when the file is outside the
    instance's base_dir — we never silently lie about location.
    """
    try:
        root = base_dir.resolve()
        abs_path = Path(absolute_path).resolve()
        rel = abs_path.relative_to(root).as_posix()
        return f"local://{instance_name}/{rel}"
    except (ValueError, OSError):
        return absolute_path


def _parse_local_uri(uri: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Return (instance_name, rel_path) for a ``local://`` URI, or (None, None)."""
    if not uri or not uri.startswith("local://"):
        return None, None
    parsed = urlparse(uri)
    instance = parsed.netloc or None
    rel = (parsed.path or "").lstrip("/")
    return instance, rel


@dataclass
class LocalBlobProvider:
    """Streams uploads to disk under an instance's base_dir.

    Resolves config lazily on each call so a UI edit to the instance's
    base_dir takes effect on the next upload without a restart.
    """

    name: str
    instance_name: Optional[str] = None

    def _cfg(self) -> LocalConfig:
        return build_local_config(load_raw_config(), self.instance_name)

    def _dest_path(self, cfg: LocalConfig, artifact_id: str, filename: str) -> Path:
        dest_dir = cfg.base_dir / "artifacts" / "uploads" / artifact_id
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

        cfg = self._cfg()
        dest_path = self._dest_path(cfg, artifact_id, filename)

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

        # BlobRef.provider is what the registry routes by — pin it to the
        # instance-qualified name so durability survives config changes.
        provider_name = self.name
        if provider_name == "local" and self.instance_name:
            provider_name = f"local:{self.instance_name}"

        return BlobRef(
            provider=provider_name,
            bucket=None,
            key=None,
            path=_make_local_uri(cfg.name, cfg.base_dir, str(dest_path)),
            etag=hasher.hexdigest(),
            content_type=content_type,
            size=size,
            artifact_id=artifact_id,
        )

    def _filesystem_path(self, blob_ref: BlobRef) -> Optional[str]:
        instance, rel = _parse_local_uri(blob_ref.path)
        if instance is None:
            # Raw absolute path / legacy URI — let core uri_resolver handle it.
            from embeddr.services.uri_resolver import resolve_uri
            return resolve_uri(blob_ref.path) or blob_ref.path

        cfg = build_local_config(load_raw_config(), instance)
        return str(cfg.base_dir / (rel or ""))

    def stat(self, blob_ref: BlobRef) -> Optional[Dict[str, Any]]:
        path = self._filesystem_path(blob_ref)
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
        # Intentional no-op to mirror s3 — destructive ops require a deliberate
        # admin path, not a default-on capability.
        return False


@dataclass
class LocalProxyResolver:
    """Routes a BlobRef back through the artifact preview/content endpoints."""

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
        instance, rel = _parse_local_uri(blob_ref.path)
        if instance is not None:
            cfg = build_local_config(load_raw_config(), instance)
            path = str(cfg.base_dir / (rel or ""))
        else:
            from embeddr.services.uri_resolver import resolve_uri
            path = resolve_uri(blob_ref.path) or blob_ref.path

        if not path or not os.path.exists(path):
            return None
        return FileResponse(
            path,
            media_type=blob_ref.content_type,
            headers={"Vary": "Origin"},
        )
