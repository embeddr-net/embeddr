from __future__ import annotations

from typing import Any, Dict, List, Optional
import asyncio
from datetime import datetime, timedelta, timezone
import json
import logging
import mimetypes
import os
import re
from pathlib import Path

from ..client import AsyncComfyClient

logger = logging.getLogger("embeddr.comfy.introspector")

LORA_METADATA_ENV_KEYS = (
    "EMBEDDR_COMFYUI_LORA_DIRS",
    "COMFYUI_LORA_DIRS",
    "COMFYUI_LORA_PATHS",
)
MODEL_DIR_ENV_KEYS = (
    "EMBEDDR_COMFYUI_MODELS_DIR",
    "COMFYUI_MODELS_DIR",
    "COMFYUI_MODEL_DIRS",
)
COMMON_LORA_ROOT_PATTERNS = (
    "~/ComfyUI/models/loras",
    "~/models/loras",
    "~/Models/loras",
    "/run/media/*/*/Models/loras",
    "/run/media/*/*/models/loras",
    "/media/*/*/Models/loras",
    "/media/*/*/models/loras",
    "/mnt/*/Models/loras",
    "/mnt/*/models/loras",
)
ADJACENT_PREVIEW_EXTENSIONS = (
    ".jpeg",
    ".jpg",
    ".png",
    ".webp",
    ".avif",
    ".mp4",
    ".webm",
    ".mov",
    ".m4v",
)


def _split_path_like_values(raw: str) -> List[str]:
    chunks = re.split(r"[\n\r,;]+", raw or "")
    parts: List[str] = []
    for chunk in chunks:
        for inner in str(chunk).split(os.pathsep):
            cleaned = inner.strip().strip('"').strip("'")
            if cleaned:
                parts.append(cleaned)
    return parts


def _normalize_lora_name(raw: str) -> str:
    return str(raw or "").replace("\\", "/").strip().strip("/")


def _prettify_name(raw: str) -> str:
    cleaned = re.sub(r"[_\-]+", " ", str(raw or "")).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned or str(raw or "").strip()


def _dedupe_strings(values: List[str]) -> List[str]:
    out: List[str] = []
    seen = set()
    for value in values:
        cleaned = str(value or "").strip()
        lowered = cleaned.lower()
        if not cleaned or lowered in seen:
            continue
        seen.add(lowered)
        out.append(cleaned)
    return out


def _coerce_str(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def _coerce_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y", "on"}
    return False


def _coerce_int(value: Any) -> Optional[int]:
    try:
        if value is None or value == "":
            return None
        return int(value)
    except Exception:
        return None


def _coerce_float(value: Any) -> Optional[float]:
    try:
        if value is None or value == "":
            return None
        return float(value)
    except Exception:
        return None


def _strip_html(value: Any) -> Optional[str]:
    text = _coerce_str(value)
    if not text:
        return None
    text = re.sub(r"(?i)<br\s*/?>", "\n", text)
    text = re.sub(r"(?i)</p>", "\n\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text or None


def _preview_kind_from_media_type(media_type: Optional[str]) -> Optional[str]:
    if not media_type:
        return None
    if media_type.startswith("image/"):
        return "image"
    if media_type.startswith("video/"):
        return "video"
    return "unknown"


class ComfyIntrospector:
    def __init__(self, client: AsyncComfyClient):
        self.client = client
        self._object_info_cache: Optional[Dict[str, Any]] = None
        self._object_info_cache_time: datetime = datetime.min
        self._object_info_cache_ttl = timedelta(minutes=5)
        self._object_lock = asyncio.Lock()

        self._lora_catalog_cache: Optional[Dict[str, Any]] = None
        self._lora_detail_cache: Dict[str, Dict[str, Any]] = {}
        self._lora_preview_cache: Dict[str, Dict[str, Optional[str]]] = {}
        self._lora_catalog_time: datetime = datetime.min
        self._lora_catalog_ttl = timedelta(minutes=5)
        self._lora_lock = asyncio.Lock()

    def _catalog_is_fresh(self) -> bool:
        return (
            self._lora_catalog_cache is not None
            and datetime.now(timezone.utc) - self._lora_catalog_time < self._lora_catalog_ttl
        )

    def invalidate(self) -> None:
        self._object_info_cache = None
        self._object_info_cache_time = datetime.min
        self._lora_catalog_cache = None
        self._lora_detail_cache = {}
        self._lora_preview_cache = {}
        self._lora_catalog_time = datetime.min

    async def get_object_info(self) -> Dict[str, Any]:
        """Returns the raw object_info dictionary, refreshed if stale."""
        async with self._object_lock:
            if (
                self._object_info_cache
                and datetime.now() - self._object_info_cache_time < self._object_info_cache_ttl
            ):
                return self._object_info_cache

            try:
                info = await self.client.get_object_info()
                self._object_info_cache = info
                self._object_info_cache_time = datetime.now()
                return info
            except Exception as exc:
                logger.error("Failed to fetch object info: %s", exc)
                return self._object_info_cache or {}

    async def get_node_definition(self, node_type: str) -> Optional[Dict[str, Any]]:
        info = await self.get_object_info()
        return info.get(node_type)

    async def get_enum_values(self, node_type: str, input_name: str) -> List[str]:
        node = await self.get_node_definition(node_type)
        if not node:
            return []

        input_def = node.get("input", {}).get("required", {}).get(input_name)
        if not input_def:
            input_def = node.get("input", {}).get("optional", {}).get(input_name)
        if not input_def:
            return []

        type_spec = input_def[0]
        if isinstance(type_spec, list):
            return type_spec
        return []

    async def get_checkpoints(self) -> List[str]:
        return await self.get_enum_values("CheckpointLoaderSimple", "ckpt_name")

    async def get_samplers(self) -> List[str]:
        return await self.get_enum_values("KSampler", "sampler_name")

    async def get_schedulers(self) -> List[str]:
        return await self.get_enum_values("KSampler", "scheduler")

    async def get_loras(self) -> List[str]:
        return await self.get_enum_values("LoraLoader", "lora_name")

    def _candidate_lora_roots(self) -> List[Path]:
        candidates: List[Path] = []

        def add_candidate(raw_value: Optional[str], *, append_loras: bool = False) -> None:
            if not raw_value:
                return
            for value in _split_path_like_values(raw_value):
                path = Path(value).expanduser()
                if append_loras and path.name.lower() != "loras":
                    candidates.append(path / "loras")
                candidates.append(path)

        for key in LORA_METADATA_ENV_KEYS:
            add_candidate(os.environ.get(key))
        for key in MODEL_DIR_ENV_KEYS:
            add_candidate(os.environ.get(key), append_loras=True)
        for pattern in COMMON_LORA_ROOT_PATTERNS:
            expanded = Path(pattern).expanduser()
            if "*" in str(expanded):
                candidates.extend(Path("/").glob(str(expanded).lstrip("/")))
            else:
                candidates.append(expanded)

        deduped: List[Path] = []
        seen = set()
        for candidate in candidates:
            try:
                resolved = candidate.expanduser().resolve(strict=False)
            except Exception:
                resolved = candidate.expanduser()
            key = str(resolved)
            if key in seen or not resolved.exists() or not resolved.is_dir():
                continue
            seen.add(key)
            deduped.append(resolved)
        return deduped

    def _resolve_metadata_path(self, raw_name: str, roots: List[Path]) -> Optional[Path]:
        normalized = _normalize_lora_name(raw_name)
        if not normalized or not roots:
            return None

        rel_path = Path(normalized)
        stem_rel = rel_path.with_suffix("") if rel_path.suffix else rel_path
        metadata_candidates = [
            Path(f"{stem_rel}.metadata.json"),
            Path(f"{rel_path}.metadata.json"),
        ]

        for root in roots:
            for rel_candidate in metadata_candidates:
                candidate = root / rel_candidate
                if candidate.exists() and candidate.is_file():
                    return candidate
        return None

    def _load_metadata(self, metadata_path: Optional[Path]) -> Optional[Dict[str, Any]]:
        if not metadata_path or not metadata_path.exists():
            return None
        try:
            with metadata_path.open("r", encoding="utf-8") as handle:
                data = json.load(handle)
            if isinstance(data, dict):
                return data
        except Exception as exc:
            logger.debug("Failed to parse LoRA metadata %s: %s", metadata_path, exc)
        return None

    def _resolve_preview_path(
        self,
        metadata_path: Optional[Path],
        metadata: Optional[Dict[str, Any]],
        raw_name: str,
        roots: List[Path],
    ) -> Optional[Path]:
        preview_url = _coerce_str((metadata or {}).get("preview_url"))
        if preview_url:
            preview_path = Path(preview_url).expanduser()
            if preview_path.exists() and preview_path.is_file():
                return preview_path
            if metadata_path:
                relative_candidate = metadata_path.parent / preview_url
                if relative_candidate.exists() and relative_candidate.is_file():
                    return relative_candidate

        base_candidates: List[Path] = []
        if metadata_path:
            metadata_name = metadata_path.name
            if metadata_name.endswith(".metadata.json"):
                base_candidates.append(
                    metadata_path.with_name(metadata_name[: -len(".metadata.json")])
                )
        normalized = _normalize_lora_name(raw_name)
        if normalized:
            rel_path = Path(normalized)
            stem_rel = rel_path.with_suffix("") if rel_path.suffix else rel_path
            for root in roots:
                base_candidates.append(root / stem_rel)

        for base in base_candidates:
            for extension in ADJACENT_PREVIEW_EXTENSIONS:
                candidate = Path(f"{base}{extension}")
                if candidate.exists() and candidate.is_file():
                    return candidate
        return None

    def _build_lora_summary(
        self,
        raw_name: str,
        metadata_path: Optional[Path],
        metadata: Optional[Dict[str, Any]],
        preview_path: Optional[Path],
    ) -> Dict[str, Any]:
        normalized = _normalize_lora_name(raw_name)
        path = Path(normalized)
        file_name = path.name
        stem = path.stem if path.suffix else file_name
        segments = [part for part in normalized.split("/") if part]
        folder_segments = segments[:-1]
        civitai = (metadata or {}).get("civitai") if isinstance(metadata, dict) else {}
        civitai_model = (
            civitai.get("model") if isinstance(civitai.get("model"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        creator = (
            civitai.get("creator") if isinstance(civitai.get("creator"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        stats = (
            civitai.get("stats") if isinstance(civitai.get("stats"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        preview_media_type = (
            mimetypes.guess_type(str(preview_path))[0] if preview_path else None
        )
        tags = _dedupe_strings(
            list((metadata or {}).get("tags") or [])
            + list(civitai_model.get("tags") or [])
        )

        display_name = (
            _coerce_str((metadata or {}).get("model_name"))
            or _coerce_str(civitai_model.get("name"))
            or _coerce_str(civitai.get("name"))
            or _prettify_name(stem)
        )
        description = (
            _strip_html((metadata or {}).get("modelDescription"))
            or _strip_html(civitai_model.get("description"))
            or _strip_html(civitai.get("description"))
        )

        return {
            "raw": normalized,
            "path": normalized,
            "segments": segments,
            "folder_segments": folder_segments,
            "folder": "/".join(folder_segments),
            "file_name": file_name,
            "stem": stem,
            "display_name": display_name,
            "base_model": _coerce_str((metadata or {}).get("base_model"))
            or _coerce_str(civitai.get("baseModel"))
            or _coerce_str(civitai_model.get("baseModel")),
            "tags": tags,
            "has_metadata": metadata_path is not None,
            "has_preview": preview_path is not None,
            "preview_media_type": preview_media_type,
            "preview_kind": _preview_kind_from_media_type(preview_media_type),
            "preview_nsfw_level": _coerce_int((metadata or {}).get("preview_nsfw_level"))
            or _coerce_int(civitai.get("nsfwLevel")),
            "from_civitai": _coerce_bool((metadata or {}).get("from_civitai"))
            or bool(civitai),
            "favorite": _coerce_bool((metadata or {}).get("favorite")),
            "exclude": _coerce_bool((metadata or {}).get("exclude")),
            "metadata_source": _coerce_str((metadata or {}).get("metadata_source")),
            "size": _coerce_int((metadata or {}).get("size")),
            "modified": _coerce_float((metadata or {}).get("modified")),
            "description": description,
            "creator_name": _coerce_str((creator or {}).get("username")),
            "download_count": _coerce_int((stats or {}).get("downloadCount")),
            "rating": _coerce_float((stats or {}).get("rating")),
        }

    def _build_lora_detail(
        self,
        summary: Dict[str, Any],
        metadata: Optional[Dict[str, Any]],
        preview_path: Optional[Path],
    ) -> Dict[str, Any]:
        civitai = (metadata or {}).get("civitai") if isinstance(metadata, dict) else {}
        civitai_model = (
            civitai.get("model") if isinstance(civitai.get("model"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        creator = (
            civitai.get("creator") if isinstance(civitai.get("creator"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        stats = (
            civitai.get("stats") if isinstance(civitai.get("stats"), dict) else {}
        ) if isinstance(civitai, dict) else {}
        images = civitai.get("images") if isinstance(civitai, dict) else []
        files = civitai.get("files") if isinstance(civitai, dict) else []
        trained_words = civitai.get("trainedWords") if isinstance(civitai, dict) else []

        detail_images: List[Dict[str, Any]] = []
        for image in images[:6] if isinstance(images, list) else []:
            if not isinstance(image, dict):
                continue
            meta = image.get("meta") if isinstance(image.get("meta"), dict) else {}
            detail_images.append(
                {
                    "url": _coerce_str(image.get("url")),
                    "nsfw_level": _coerce_int(image.get("nsfwLevel")),
                    "width": _coerce_int(image.get("width")),
                    "height": _coerce_int(image.get("height")),
                    "prompt": _coerce_str(meta.get("prompt")),
                }
            )

        detail_files: List[Dict[str, Any]] = []
        for file_item in files[:6] if isinstance(files, list) else []:
            if not isinstance(file_item, dict):
                continue
            detail_files.append(
                {
                    "name": _coerce_str(file_item.get("name")),
                    "type": _coerce_str(file_item.get("type")),
                    "size_kb": _coerce_float(file_item.get("sizeKB")),
                    "download_url": _coerce_str(file_item.get("downloadUrl")),
                }
            )

        return {
            **summary,
            "notes": _coerce_str((metadata or {}).get("notes")),
            "description": summary.get("description"),
            "trained_words": _dedupe_strings(list(trained_words or [])),
            "download_url": _coerce_str((metadata or {}).get("downloadUrl"))
            or _coerce_str(civitai.get("downloadUrl")),
            "creator": {
                "username": _coerce_str((creator or {}).get("username")),
                "image": _coerce_str((creator or {}).get("image")),
            },
            "stats": {
                "downloads": _coerce_int((stats or {}).get("downloadCount")),
                "rating": _coerce_float((stats or {}).get("rating")),
                "ratings": _coerce_int((stats or {}).get("ratingCount")),
                "thumbs_up": _coerce_int((stats or {}).get("thumbsUpCount")),
            },
            "local_preview_available": preview_path is not None,
            "source_images": detail_images,
            "files": detail_files,
            "raw_metadata": metadata or {},
            "metadata_file": str(metadata.get("file_path"))
            if isinstance(metadata, dict) and metadata.get("file_path")
            else None,
            "metadata_model_name": _coerce_str((metadata or {}).get("model_name"))
            or _coerce_str(civitai_model.get("name")),
        }

    def _build_lora_catalog_sync(self, lora_values: List[str]) -> Dict[str, Any]:
        roots = self._candidate_lora_roots()
        items: List[Dict[str, Any]] = []
        detail_cache: Dict[str, Dict[str, Any]] = {}
        preview_cache: Dict[str, Dict[str, Optional[str]]] = {}
        metadata_count = 0
        preview_count = 0

        unique_values = sorted({_normalize_lora_name(value) for value in lora_values if value})
        for raw_name in unique_values:
            metadata_path = self._resolve_metadata_path(raw_name, roots)
            metadata = self._load_metadata(metadata_path)
            preview_path = self._resolve_preview_path(metadata_path, metadata, raw_name, roots)
            summary = self._build_lora_summary(raw_name, metadata_path, metadata, preview_path)
            preview_media_type = (
                str(summary.get("preview_media_type")).strip()
                if summary.get("preview_media_type")
                else None
            )
            detail_cache[raw_name] = self._build_lora_detail(summary, metadata, preview_path)
            preview_cache[raw_name] = {
                "path": str(preview_path) if preview_path else None,
                "media_type": preview_media_type,
            }
            if metadata_path:
                metadata_count += 1
            if preview_path:
                preview_count += 1
            items.append(summary)

        items.sort(
            key=lambda item: (
                str(item.get("folder") or "").lower(),
                str(item.get("display_name") or "").lower(),
            )
        )
        return {
            "items": items,
            "total": len(items),
            "metadata_count": metadata_count,
            "preview_count": preview_count,
            "discovered_roots": [str(root) for root in roots],
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "detail_cache": detail_cache,
            "preview_cache": preview_cache,
        }

    async def get_lora_catalog(self) -> Dict[str, Any]:
        async with self._lora_lock:
            if self._catalog_is_fresh():
                return self._lora_catalog_cache or {
                    "items": [],
                    "total": 0,
                    "metadata_count": 0,
                    "preview_count": 0,
                    "discovered_roots": [],
                    "generated_at": datetime.now(timezone.utc).isoformat(),
                }

            lora_values = await self.get_loras()
            payload = await asyncio.to_thread(self._build_lora_catalog_sync, lora_values)
            self._lora_detail_cache = payload.pop("detail_cache", {})
            self._lora_preview_cache = payload.pop("preview_cache", {})
            self._lora_catalog_cache = payload
            self._lora_catalog_time = datetime.now(timezone.utc)
            return self._lora_catalog_cache

    async def get_lora_detail(self, raw_name: str) -> Optional[Dict[str, Any]]:
        normalized = _normalize_lora_name(raw_name)
        if not normalized:
            return None

        if not self._catalog_is_fresh() or normalized not in self._lora_detail_cache:
            await self.get_lora_catalog()
        return self._lora_detail_cache.get(normalized)

    async def get_lora_preview(self, raw_name: str) -> Optional[Dict[str, Optional[str]]]:
        normalized = _normalize_lora_name(raw_name)
        if not normalized:
            return None

        if not self._catalog_is_fresh() or normalized not in self._lora_preview_cache:
            await self.get_lora_catalog()
        preview = self._lora_preview_cache.get(normalized)
        if not preview:
            return None
        preview_path = _coerce_str(preview.get("path"))
        if not preview_path or not Path(preview_path).exists():
            return None
        return preview
