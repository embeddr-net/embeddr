"""S3 BlobProvider + Resolver — integrates with embeddr.services.blob_registry.

The provider implements the same Protocol as LocalBlobProvider: put_upload,
stat, delete. The resolver translates a BlobRef back into a usable HTTP URL
(either a public-base-url path or a presigned GET).
"""
from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass
from typing import Any, Dict, Optional
from urllib.parse import urlparse

from fastapi import UploadFile
from fastapi.responses import RedirectResponse, Response

from embeddr.services.blob_refs import BlobRef

from .config_helpers import S3Config, build_s3_config, load_raw_config

logger = logging.getLogger("embeddr.plugins.storage.s3")

try:
    import boto3
    from botocore.config import Config as BotoConfig
except Exception:  # pragma: no cover
    boto3 = None  # type: ignore[assignment]
    BotoConfig = None  # type: ignore[assignment]


def _build_client(cfg: S3Config):
    if boto3 is None:
        raise RuntimeError("boto3 is required for S3 storage")

    boto_config = None
    if BotoConfig is not None:
        boto_config = BotoConfig(
            s3={"addressing_style": "path" if cfg.use_path_style else "virtual"}
        )

    return boto3.client(
        "s3",
        endpoint_url=cfg.endpoint_url,
        region_name=cfg.region,
        aws_access_key_id=cfg.access_key_id,
        aws_secret_access_key=cfg.secret_access_key,
        aws_session_token=cfg.session_token,
        config=boto_config,
    )


def _parse_storage_key(path: Optional[str], bucket: str) -> Optional[str]:
    """Extract the object key from an s3://bucket/key URI."""
    if not path or not path.startswith("s3://"):
        return None
    parsed = urlparse(path)
    if parsed.netloc and parsed.netloc != bucket:
        return None
    return parsed.path.lstrip("/")


class _HashingReader:
    """File-like wrapper that sha256s data as it streams to boto3."""

    def __init__(self, fileobj, hasher):
        self._fileobj = fileobj
        self._hasher = hasher
        self._size = 0

    def read(self, size_hint: int = -1):
        chunk = self._fileobj.read(size_hint)
        if chunk:
            self._hasher.update(chunk)
            self._size += len(chunk)
        return chunk

    def seek(self, offset: int, whence: int = 0):
        return self._fileobj.seek(offset, whence)

    def tell(self):
        return self._fileobj.tell()

    @property
    def size(self):
        return self._size

    def close(self):
        close = getattr(self._fileobj, "close", None)
        if close:
            return close()
        return None


@dataclass
class S3BlobProvider:
    """Stores blobs in an S3-compatible object store.

    One provider instance is registered per configured S3 instance, so the
    resolver/registry can route by bucket without re-reading config on the
    hot path. The instance config is still re-loaded each upload so a user
    edit to credentials takes effect on the next call.
    """

    name: str
    instance_name: Optional[str] = None

    def _build_key(self, cfg: S3Config, artifact_id: str, filename: str) -> str:
        safe_name = filename or "upload.bin"
        return f"{cfg.prefix}/{artifact_id}/{safe_name}".lstrip("/")

    def _cfg(self) -> S3Config:
        return build_s3_config(load_raw_config(), self.instance_name)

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
        client = _build_client(cfg)

        upload_file.file.seek(0)
        hasher = hashlib.sha256()
        reader = _HashingReader(upload_file.file, hasher)

        key = key_hint or self._build_key(cfg, artifact_id, filename)
        extra_args: Dict[str, Any] = {}
        if content_type:
            extra_args["ContentType"] = content_type

        client.upload_fileobj(reader, cfg.bucket, key, ExtraArgs=extra_args)

        # BlobRef.provider is what `_select_s3_provider` looks up later, so
        # always pin it to the instance-qualified name. The bare "s3" alias
        # is a convenience for default routing but isn't durable across
        # config changes.
        provider_name = self.name
        if provider_name == "s3" and self.instance_name:
            provider_name = f"s3:{self.instance_name}"

        return BlobRef(
            provider=provider_name,
            bucket=cfg.bucket,
            key=key,
            path=f"s3://{cfg.bucket}/{key}",
            etag=hasher.hexdigest(),
            content_type=content_type,
            size=reader.size,
            artifact_id=artifact_id,
        )

    def stat(self, blob_ref: BlobRef) -> Optional[Dict[str, Any]]:
        cfg = self._cfg()
        client = _build_client(cfg)
        key = blob_ref.key or _parse_storage_key(blob_ref.path, cfg.bucket)
        if not key:
            return None
        head = client.head_object(Bucket=cfg.bucket, Key=key)
        last_modified = head.get("LastModified")
        return {
            "size": head.get("ContentLength"),
            "etag": head.get("ETag"),
            "contentType": head.get("ContentType"),
            "lastModified": last_modified.isoformat() if last_modified else None,
        }

    def delete(self, blob_ref: BlobRef) -> bool:
        # Intentional no-op — keeps parity with the local provider, which
        # also refuses destructive ops to avoid accidental data loss.
        return False


@dataclass
class S3Resolver:
    """Resolves s3:// BlobRefs to fetchable URLs (public or presigned)."""

    name: str = "s3-resolver"
    instance_name: Optional[str] = None

    def _cfg(self) -> S3Config:
        return build_s3_config(load_raw_config(), self.instance_name)

    def resolve(self, blob_ref: BlobRef, purpose: str) -> Dict[str, Any]:
        cfg = self._cfg()
        key = blob_ref.key or _parse_storage_key(blob_ref.path, cfg.bucket)
        if not key:
            return {"ok": False, "error": "missing_key"}

        if cfg.public_base_url:
            url = f"{cfg.public_base_url.rstrip('/')}/{key}"
            return {"ok": True, "url": url, "headers": None, "expiresAt": None}

        client = _build_client(cfg)
        url = client.generate_presigned_url(
            "get_object",
            Params={"Bucket": cfg.bucket, "Key": key},
            ExpiresIn=3600,
        )
        return {"ok": True, "url": url, "headers": None, "expiresAt": None}

    def resolve_response(self, blob_ref: BlobRef, purpose: str) -> Optional[Response]:
        resolved = self.resolve(blob_ref, purpose)
        if not resolved.get("ok"):
            return None
        return RedirectResponse(resolved["url"], headers={"Vary": "Origin"})
