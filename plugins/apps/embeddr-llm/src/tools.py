"""Artifact tools — all queries go through ctx.client (EmbeddrClient).

These functions are used both as Lotus capabilities and as LLM tools
during tool-calling conversations.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

logger = logging.getLogger("embeddr.llm.tools")


def search_artifacts(
    ctx,
    query: str,
    limit: int = 10,
    offset: int = 0,
    type_name: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Search artifacts by keyword via the server API."""
    paginated = ctx.client.artifacts.list(
        q=query, type_name=type_name, limit=limit, offset=offset,
    )
    return [
        {
            "id": str(a.id),
            "type": a.type_name,
            "name": (a.metadata_json or {}).get("name", "Untitled") if isinstance(a.metadata_json, dict) else "Untitled",
            "metadata_snippet": str(a.metadata_json)[:200],
        }
        for a in paginated.items
    ]


def inspect_artifact(ctx, artifact_id: str) -> Dict[str, Any]:
    """Get detailed metadata for an artifact."""
    try:
        art = ctx.client.artifacts.get(artifact_id)
        return {
            "id": str(art.id),
            "type": art.type_name,
            "uri": art.uri,
            "created_at": art.created_at.isoformat() if art.created_at else "",
            "metadata": art.metadata_json,
        }
    except Exception as e:
        return {"error": str(e)}


def get_relations(ctx, artifact_id: str) -> List[Dict[str, Any]]:
    """Get incoming/outgoing relations for an artifact."""
    try:
        rels = ctx.client.artifacts.get_relations(artifact_id)
        return [
            {
                "type": r.relation_type,
                "direction": "outgoing" if str(r.source_id) == artifact_id else "incoming",
                "other_id": str(r.target_id if str(r.source_id) == artifact_id else r.source_id),
                "source_namespace": r.source_namespace,
            }
            for r in rels
        ]
    except Exception:
        return []


def get_recent_artifacts(ctx, limit: int = 10) -> List[Dict[str, Any]]:
    """List recently created artifacts."""
    paginated = ctx.client.artifacts.list(limit=limit)
    return [
        {
            "id": str(a.id),
            "type": a.type_name,
            "created_at": str(a.created_at or ""),
            "name": (a.metadata_json or {}).get("name", "Untitled") if isinstance(a.metadata_json, dict) else "Untitled",
        }
        for a in paginated.items
    ]


def get_artifact_graph(
    ctx,
    artifact_id: str,
    include_relations: bool = True,
    include_lineage: bool = True,
    include_annotations: bool = True,
    include_embeddings: bool = True,
    include_features: bool = True,
    limit_per_section: int = 50,
) -> Dict[str, Any]:
    """Inspect artifact details, relations, annotations, and features."""
    try:
        art = ctx.client.artifacts.get(artifact_id)
    except Exception as e:
        return {"error": str(e)}

    result: Dict[str, Any] = {
        "artifact": {
            "id": str(art.id),
            "type": art.type_name,
            "uri": art.uri,
            "created_at": art.created_at.isoformat() if art.created_at else "",
            "metadata": art.metadata_json,
        }
    }

    if include_relations:
        try:
            rels = ctx.client.artifacts.get_relations(artifact_id)
            result["relations"] = [
                {
                    "type": r.relation_type,
                    "direction": "outgoing" if str(r.source_id) == artifact_id else "incoming",
                    "other_id": str(r.target_id if str(r.source_id) == artifact_id else r.source_id),
                    "source_namespace": r.source_namespace,
                }
                for r in rels[:limit_per_section]
            ]
        except Exception:
            result["relations"] = []

    if include_features:
        try:
            features = ctx.client.features.list(artifact_id)
            result["features"] = [
                {
                    "id": str(f.id),
                    "feature_type": f.feature_type,
                    "name": f.name,
                    "producer_plugin": f.producer_plugin,
                    "metadata_json": f.metadata_json,
                }
                for f in features[:limit_per_section]
            ]
        except Exception:
            result["features"] = []

    # Lineage, annotations, embeddings — use raw client calls
    # (SDK gap: EmbeddrClient doesn't have dedicated methods for these)
    if include_annotations:
        try:
            data = ctx.client._get(f"/artifacts/{artifact_id}/annotations")
            if isinstance(data, list):
                result["annotations"] = data[:limit_per_section]
            else:
                result["annotations"] = []
        except Exception:
            result["annotations"] = []

    if include_embeddings:
        try:
            data = ctx.client._get(f"/artifacts/{artifact_id}/embeddings")
            if isinstance(data, list):
                result["embeddings"] = [
                    {
                        "id": e.get("id"),
                        "model_name": e.get("model_name"),
                        "space": e.get("space"),
                        "vector_dim": e.get("vector_dim"),
                    }
                    for e in data[:limit_per_section]
                ]
            else:
                result["embeddings"] = []
        except Exception:
            result["embeddings"] = []

    if include_lineage:
        try:
            data = ctx.client._get(f"/artifacts/{artifact_id}/lineage")
            result["lineage"] = data if isinstance(data, dict) else {}
        except Exception:
            result["lineage"] = {}

    return result


def get_chat_history(
    ctx,
    chat_id: str,
    include_internal: bool = False,
) -> List[Dict[str, Any]]:
    """Get messages for a conversation.

    Messages live inline in the conversation artifact's metadata.messages
    array — one artifact per conversation, no per-message artifacts.
    """
    if not chat_id:
        return []

    try:
        art = ctx.client.artifacts.get(chat_id)
    except Exception:
        return []

    meta = art.metadata_json or {}
    messages = meta.get("messages") or []
    if not isinstance(messages, list):
        return []

    # Filter internal roles if not requested
    if not include_internal:
        messages = [m for m in messages if m.get("role") not in ("system", "thought")]

    # Messages are appended in order; defensive sort only if created_at is present
    if messages and all("created_at" in m for m in messages):
        messages = sorted(messages, key=lambda m: m.get("created_at", ""))

    return messages
