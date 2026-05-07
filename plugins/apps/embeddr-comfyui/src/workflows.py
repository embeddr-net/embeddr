"""Pure workflow helper functions — input resolution, visibility filtering, format detection.

These are extracted from the old lotus_handlers.py. They operate on plain dicts
with zero framework dependencies.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence


# ── Input Key Normalization ─────────────────────────────────────

def normalize_workflow_input_key(value: Any) -> str:
    return re.sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def strip_workflow_input_node_suffix(label: str, node_id: str) -> str:
    text = str(label or "").strip()
    suffix = f"({node_id})"
    if text.endswith(suffix):
        text = text[: -len(suffix)].rstrip(" .:-")
    return text.strip()


def dedupe_workflow_input_aliases(values: Sequence[Any]) -> List[str]:
    seen: set[str] = set()
    aliases: List[str] = []
    for value in values:
        text = str(value or "").strip()
        key = normalize_workflow_input_key(text)
        if not text or not key or key in seen:
            continue
        seen.add(key)
        aliases.append(text)
    return aliases


# ── Alias Derivation ────────────────────────────────────────────

def derive_workflow_input_aliases(input_def: Dict[str, Any]) -> List[str]:
    node_id = str(input_def.get("node") or "").strip()
    port = str(input_def.get("port") or "").strip()
    label = str(input_def.get("label") or "").strip()
    group = str(input_def.get("group") or "").strip()
    node_title = str(input_def.get("node_title") or "").strip()

    aliases: List[str] = list(input_def.get("aliases") or [])
    base_label = strip_workflow_input_node_suffix(label, node_id) if label else ""
    port_phrase = port.replace("_", " ").strip()

    if label:
        aliases.append(label)
    if base_label:
        aliases.append(base_label)
    if port:
        aliases.append(port)
    if port_phrase and port_phrase != port:
        aliases.append(port_phrase)
    if node_id and port:
        aliases.append(f"{node_id}.{port}")
    if node_title:
        aliases.append(node_title)
        if port:
            aliases.append(f"{node_title} {port_phrase or port}")
            aliases.append(f"{node_title}.{port}")
    if group and port:
        aliases.append(f"{group} {port_phrase or port}")
    if base_label and "·" in base_label:
        parts = [part.strip() for part in base_label.split("·") if part.strip()]
        aliases.extend(parts)
        if len(parts) >= 2:
            aliases.append(" ".join(parts))

    return dedupe_workflow_input_aliases(aliases)


def build_workflow_input_description(input_def: Dict[str, Any]) -> str:
    node_id = str(input_def.get("node") or "").strip()
    port = str(input_def.get("port") or "").strip()
    label = str(input_def.get("label") or "").strip()
    node_title = str(input_def.get("node_title") or f"node {node_id}").strip()
    node_type = str(input_def.get("node_type") or "").strip()
    display = strip_workflow_input_node_suffix(label, node_id) if label else ""
    if not display:
        display = port.replace("_", " ").strip() or "workflow input"

    description = f"Set {display} for '{node_title}'"
    if node_type:
        description += f" ({node_type})"
    if input_def.get("options_source"):
        description += f". Choose from {input_def['options_source']}."
    elif input_def.get("type") == "enum":
        description += ". Choose one of the available values."
    return description


def augment_workflow_input_def(input_def: Dict[str, Any]) -> Dict[str, Any]:
    label = input_def.get("label") or f"{input_def.get('node')}_{input_def.get('port')}"
    aliases = derive_workflow_input_aliases(input_def)
    enriched = dict(input_def)
    enriched["label"] = label
    enriched["aliases"] = aliases
    if not enriched.get("description"):
        enriched["description"] = build_workflow_input_description(enriched)
    return enriched


# ── Input Index & Resolution ────────────────────────────────────

def build_workflow_input_index(iface: Dict[str, Any]) -> Dict[str, Any]:
    targets: List[Dict[str, Any]] = []
    exact_map: Dict[str, List[Dict[str, Any]]] = {}
    normalized_map: Dict[str, List[Dict[str, Any]]] = {}

    for raw_input in iface.get("exposed_inputs") or []:
        if not isinstance(raw_input, dict):
            continue
        node = str(raw_input.get("node") or "").strip()
        port = str(raw_input.get("port") or "").strip()
        if not node or not port:
            continue

        enriched = augment_workflow_input_def(raw_input)
        accepted_keys = dedupe_workflow_input_aliases(
            [enriched.get("label"), *(enriched.get("aliases") or []), f"{node}.{port}"]
        )

        target = {
            "node": node,
            "port": port,
            "type": enriched.get("type"),
            "label": enriched.get("label"),
            "aliases": enriched.get("aliases") or [],
            "description": enriched.get("description"),
            "accepted_keys": accepted_keys,
        }
        targets.append(target)

        for key in accepted_keys:
            exact_map.setdefault(key, []).append(target)
            normalized_map.setdefault(
                normalize_workflow_input_key(key),
                [],
            ).append(target)

    return {
        "targets": targets,
        "exact": exact_map,
        "normalized": normalized_map,
    }


def dedupe_workflow_input_targets(matches: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen: set[tuple[str, str]] = set()
    unique: List[Dict[str, Any]] = []
    for match in matches:
        key = (str(match.get("node") or ""), str(match.get("port") or ""))
        if key in seen:
            continue
        seen.add(key)
        unique.append(match)
    return unique


def resolve_workflow_input_target(
    input_key: Any,
    *,
    input_index: Dict[str, Any],
) -> tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """Resolve a user-provided input key to a (node, port) target.

    Returns (target, None) on success, (None, ambiguity_info) on ambiguous match,
    (None, None) on no match.
    """
    key = str(input_key or "").strip()
    if not key:
        return None, None

    exact_matches = dedupe_workflow_input_targets(
        input_index.get("exact", {}).get(key) or []
    )
    if len(exact_matches) == 1:
        return exact_matches[0], None
    if len(exact_matches) > 1:
        return None, {"key": key, "matches": exact_matches}

    normalized_key = normalize_workflow_input_key(key)
    normalized_matches = dedupe_workflow_input_targets(
        input_index.get("normalized", {}).get(normalized_key) or []
    )
    if len(normalized_matches) == 1:
        return normalized_matches[0], None
    if len(normalized_matches) > 1:
        return None, {"key": key, "matches": normalized_matches}

    # Fallback: treat as node.port
    if "." in key:
        parts = key.split(".")
        if len(parts) >= 2 and parts[0].strip() and parts[-1].strip():
            return {
                "node": parts[0].strip(),
                "port": parts[-1].strip(),
                "type": None,
                "label": key,
                "aliases": [key],
                "accepted_keys": [key],
            }, None

    return None, None


def workflow_input_examples(input_index: Dict[str, Any], *, limit: int = 12) -> List[str]:
    examples: List[str] = []
    seen: set[str] = set()
    for target in input_index.get("targets") or []:
        for candidate in [
            target.get("label"),
            *(target.get("aliases") or []),
            f"{target.get('node')}.{target.get('port')}",
        ]:
            text = str(candidate or "").strip()
            key = normalize_workflow_input_key(text)
            if not text or not key or key in seen:
                continue
            seen.add(key)
            examples.append(text)
            if len(examples) >= limit:
                return examples
    return examples


def format_workflow_input_help(input_index: Dict[str, Any]) -> str:
    examples = workflow_input_examples(input_index)
    if not examples:
        return "Expected exposed input labels, stable aliases, or node.port."
    return (
        "Expected exposed input labels, stable aliases, or node.port. "
        + "Examples: "
        + ", ".join(examples)
    )


# ── Workflow Visibility & Versioning ────────────────────────────

def workflow_source_key(meta: Dict[str, Any]) -> Optional[str]:
    source = (meta or {}).get("workflow_source") or {}
    key = source.get("source_key")
    if key is None:
        return None
    value = str(key).strip()
    return value or None


def workflow_version(meta: Dict[str, Any]) -> int:
    raw = ((meta or {}).get("workflow_version") or {}).get("version")
    try:
        return int(raw or 0)
    except Exception:
        return 0


def is_workflow_hidden(meta: Dict[str, Any]) -> bool:
    if bool((meta or {}).get("hidden")):
        return True
    version_meta = (meta or {}).get("workflow_version") or {}
    if "is_latest" in version_meta and version_meta.get("is_latest") is False:
        return True
    return False


def _item_meta(item: Dict[str, Any]) -> Dict[str, Any]:
    """Extract metadata from an artifact dict (handles both server response formats)."""
    return item.get("metadata") or item.get("metadata_json") or {}


def _item_sort_key(item: Dict[str, Any]) -> tuple:
    meta = _item_meta(item)
    source = meta.get("workflow_source") or {}
    synced_at = str(source.get("synced_at") or "")
    created_at = str(meta.get("created_at") or "")
    return (
        workflow_version(meta),
        synced_at,
        created_at,
        str(item.get("id") or ""),
    )


def visible_latest_workflows(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Filter a list of workflow artifact dicts to show only visible, latest versions."""
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    ungrouped: List[Dict[str, Any]] = []

    for item in items:
        meta = _item_meta(item)
        key = workflow_source_key(meta)
        if key:
            grouped.setdefault(key, []).append(item)
        else:
            if not is_workflow_hidden(meta):
                ungrouped.append(item)

    visible = list(ungrouped)
    for linked_items in grouped.values():
        if not linked_items:
            continue
        latest = sorted(linked_items, key=_item_sort_key, reverse=True)[0]
        latest_meta = _item_meta(latest)
        if not is_workflow_hidden(latest_meta):
            visible.append(latest)

    visible.sort(
        key=lambda item: (
            str(_item_meta(item).get("name") or "").lower(),
            str(item.get("id") or ""),
        )
    )
    return visible


# ── Payload Format Detection ────────────────────────────────────

def detect_payload_format(payload: Any) -> Optional[str]:
    """Detect if payload is ComfyUI 'editor' or 'api' format."""
    if not isinstance(payload, dict):
        return None
    if "nodes" in payload and "links" in payload:
        return "editor"
    for value in payload.values():
        if isinstance(value, dict) and value.get("class_type"):
            return "api"
    return None
