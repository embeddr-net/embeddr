"""Tool manager — discovery-first tool loading for LLM.

Instead of dumping all capabilities into the LLM's context, the tool manager
maintains a catalog (all capabilities) and an active set (what the LLM can call).

The LLM starts with three virtual meta-tools:
  - lotus.discover — search for tools by keyword/intent
  - lotus.activate — load discovered tools into the active set
  - lotus.deactivate — unload tools to free context space

Agent system prompts can pre-load tools via `enabled_tools`.
"""
from __future__ import annotations

import json
import logging
import re
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("embeddr.llm.tool_manager")


def _canonicalize_name(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", ".", name.lower()).strip(".")


def _estimate_tokens(value: Any) -> int:
    try:
        text = json.dumps(value, default=str)
    except Exception:
        text = str(value)
    return max(1, len(text) // 4)


# ── Infrastructure filter ───────────────────────────────────────

_INFRA_PREFIXES = {
    "storage.", "thumbnail.", "embedding.", "search.index", "search.reindex",
    "search.info", "search.query",
    "resolve:",
}

_SELF_SKIP = {
    "embeddr-llm.respond", "embeddr-llm.compact_chat", "embeddr-llm.preview_context",
    "embeddr-llm.wait", "embeddr-llm.add_lens", "embeddr-llm.remove_lens",
    "embeddr-llm.set_lens_strength", "embeddr-llm.set_lens_projection",
    "embeddr-llm.toggle_lens", "embeddr-llm.add_provider", "embeddr-llm.update_provider",
    "embeddr-llm.remove_provider", "embeddr-llm.set_active_provider",
    "embeddr-llm.list_providers", "embeddr-llm.list_models",
    "embeddr-llm.list_provider_models", "embeddr-llm.check_provider_health",
    "embeddr-llm.list_lenses", "embeddr-llm.save_system_prompt",
    "embeddr-llm.delete_system_prompt", "embeddr-llm.list_system_prompts",
    "embeddr-llm.create_conversation", "embeddr-llm.delete_conversation",
    "embeddr-llm.list_conversations", "embeddr-llm.get_chat_history",
}

_LEGACY_ALIASES: Dict[str, str] = {
    "search": "search.text",
    "inspect": "embeddr-llm.inspect_artifact",
    "get_relations": "embeddr-llm.get_relations",
    "get_recent": "embeddr-llm.get_recent",
}


def _is_infra_tool(cap_id: str) -> bool:
    if cap_id in _SELF_SKIP:
        return True
    for prefix in _INFRA_PREFIXES:
        if cap_id.startswith(prefix):
            return True
    return False


# ── Schema conversion ───────────────────────────────────────────


def _build_schema_for_cap(cap) -> Dict[str, Any]:
    """Convert a LotusCapability to an OpenAI function-call schema."""
    raw_inputs = cap.inputs or {}
    if not isinstance(raw_inputs, dict):
        raw_inputs = {}

    if raw_inputs.get("type") == "object" and "properties" in raw_inputs:
        parameters = raw_inputs
    else:
        properties = {}
        for param_name, param_def in raw_inputs.items():
            if param_name == "kwargs":
                continue
            if isinstance(param_def, dict):
                prop: Dict[str, Any] = {"type": param_def.get("type", "string")}
                if "description" in param_def:
                    prop["description"] = param_def["description"]
                properties[param_name] = prop
            else:
                properties[param_name] = {"type": "string"}
        parameters = {"type": "object", "properties": properties}

    desc = cap.description or cap.id
    instructions = getattr(cap, "instructions", None) or ""
    if instructions:
        desc = f"{desc}\n\n{instructions}"

    return {
        "type": "function",
        "function": {
            "name": cap.id,
            "description": desc,
            "parameters": parameters,
        },
    }


# ── Core virtual tool schemas ────────────────────────────────────


def _build_core_schemas() -> List[Dict[str, Any]]:
    """Build OpenAI function schemas for the discovery meta-tools."""
    return [
        {
            "type": "function",
            "function": {
                "name": "lotus.discover",
                "description": (
                    "Search for available tools by keyword or intent. "
                    "Returns matching tools with descriptions and usage instructions. "
                    "Use this to find tools before trying to call them."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "description": "Keywords or intent (e.g. 'generate image', 'search artifacts', 'display media')",
                        },
                        "limit": {
                            "type": "integer",
                            "description": "Max results to return (default 5)",
                        },
                    },
                    "required": ["query"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "lotus.activate",
                "description": (
                    "Load tools into your active set so you can call them. "
                    "Pass tool IDs from lotus.discover results."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "tool_ids": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Tool IDs to activate (e.g. ['search.text', 'embeddr-comfyui.run_workflow'])",
                        },
                    },
                    "required": ["tool_ids"],
                },
            },
        },
        {
            "type": "function",
            "function": {
                "name": "lotus.deactivate",
                "description": "Remove tools from your active set to free context space.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "tool_ids": {
                            "type": "array",
                            "items": {"type": "string"},
                            "description": "Tool IDs to deactivate",
                        },
                    },
                    "required": ["tool_ids"],
                },
            },
        },
    ]


_CORE_TOOL_IDS = {"lotus.discover", "lotus.activate", "lotus.deactivate"}


# ── Tool Manager ─────────────────────────────────────────────────


class ToolManager:
    """Discovery-first tool manager.

    Maintains a full catalog of capabilities for search and an active set
    of tools that the LLM can actually call.
    """

    def __init__(
        self,
        ctx,
        initial_tools: Optional[List[str]] = None,
    ):
        self._ctx = ctx

        # Full catalog — all non-infra capabilities
        self._catalog: Dict[str, Any] = {}
        self._catalog_index: List[Tuple[str, str]] = []

        # Active tool set — what the LLM can call right now
        self._active_tools: Dict[str, Dict[str, Any]] = {}

        # Core virtual tools — always available
        self._core_schemas = _build_core_schemas()

        # Name resolution index
        self._name_index: Dict[str, str] = {}

        # Build catalog from server
        self._build_catalog()

        # Pre-activate tools from agent mode
        if initial_tools:
            self._activate_initial(initial_tools)

    def _build_catalog(self) -> None:
        """Fetch all capabilities and build search index."""
        try:
            paginated = self._ctx.client.lotus.list(limit=500)
            caps = paginated.items
        except Exception as e:
            logger.warning("Failed to build tool catalog: %s", e)
            return

        for cap in caps:
            cap_id = cap.id
            kind = cap.kind or ""

            if kind not in ("action", "query"):
                continue
            if _is_infra_tool(cap_id):
                continue

            self._catalog[cap_id] = cap
            self._name_index[_canonicalize_name(cap_id)] = cap_id

            # Build searchable text for discovery
            searchable = " ".join([
                cap.description or "",
                getattr(cap, "instructions", "") or "",
                " ".join(getattr(cap, "tags", []) or []),
                cap_id,
                cap.plugin or "",
            ]).lower()
            self._catalog_index.append((cap_id, searchable))

        logger.info("Tool catalog: %d capabilities", len(self._catalog))

    def _activate_initial(self, tool_ids: List[str]) -> None:
        """Pre-activate tools from agent mode enabled_tools list."""
        for tool_id in tool_ids:
            cap = self._catalog.get(tool_id)
            if cap:
                self._active_tools[tool_id] = _build_schema_for_cap(cap)
        if self._active_tools:
            logger.info("Pre-activated %d tools from agent mode", len(self._active_tools))

    # ── Discovery ────────────────────────────────────────────────

    def discover(self, query: str, limit: int = 5) -> List[Dict[str, Any]]:
        """Search catalog by keyword. Returns compact tool summaries."""
        if not query.strip():
            return []

        keywords = [k.lower() for k in query.split() if len(k) > 1]
        if not keywords:
            return []

        scored: List[Tuple[int, str]] = []
        for cap_id, searchable in self._catalog_index:
            score = sum(1 for kw in keywords if kw in searchable)
            if score > 0:
                scored.append((score, cap_id))

        scored.sort(key=lambda x: -x[0])
        results = []
        for score, cap_id in scored[:limit]:
            cap = self._catalog[cap_id]
            results.append({
                "id": cap_id,
                "plugin": cap.plugin or "",
                "description": (cap.description or "")[:200],
                "instructions": (getattr(cap, "instructions", "") or "")[:300],
                "tags": getattr(cap, "tags", []) or [],
                "already_active": cap_id in self._active_tools,
            })

        return results

    def activate(self, tool_ids: List[str]) -> Dict[str, Any]:
        """Add tools to the active set.

        Also auto-activates sibling tools from the same plugin to ensure
        prerequisite tools (like resolve_workflow_inputs for run_workflow)
        are available.
        """
        activated = []
        already_active = []
        not_found = []

        # Collect requested + sibling tools
        all_ids = list(tool_ids)
        plugins_to_coactivate: set = set()
        for tool_id in tool_ids:
            cap = self._catalog.get(tool_id)
            if not cap:
                resolved = self.resolve_tool_name(tool_id)
                cap = self._catalog.get(resolved)
            if cap and cap.plugin:
                plugins_to_coactivate.add(cap.plugin)

        # Add sibling tools from same plugin(s)
        for cap_id, cap in self._catalog.items():
            if cap.plugin in plugins_to_coactivate and cap_id not in all_ids:
                all_ids.append(cap_id)

        for tool_id in all_ids:
            if tool_id in self._active_tools:
                if tool_id in tool_ids:
                    already_active.append(tool_id)
                continue

            cap = self._catalog.get(tool_id)
            if not cap:
                resolved = self.resolve_tool_name(tool_id)
                cap = self._catalog.get(resolved)

            if cap:
                self._active_tools[cap.id] = _build_schema_for_cap(cap)
                activated.append(cap.id)
            elif tool_id in tool_ids:
                not_found.append(tool_id)

        return {
            "ok": True,
            "activated": activated,
            "already_active": already_active,
            "not_found": not_found,
            "active_count": len(self._active_tools),
        }

    def deactivate(self, tool_ids: List[str]) -> Dict[str, Any]:
        """Remove tools from the active set."""
        deactivated = []
        for tool_id in tool_ids:
            if tool_id in _CORE_TOOL_IDS:
                continue
            if tool_id in self._active_tools:
                del self._active_tools[tool_id]
                deactivated.append(tool_id)

        return {
            "ok": True,
            "deactivated": deactivated,
            "active_count": len(self._active_tools),
        }

    # ── Tool access ──────────────────────────────────────────────

    def get_openai_tools(self) -> List[Dict[str, Any]]:
        """Return schemas for core meta-tools + active tools."""
        return self._core_schemas + list(self._active_tools.values())

    def list_tool_names(self) -> List[str]:
        """Return IDs of all active tools (including core)."""
        return list(_CORE_TOOL_IDS) + list(self._active_tools.keys())

    def estimate_tool_tokens(self) -> int:
        """Estimate token cost of current tool schemas."""
        return _estimate_tokens(self.get_openai_tools())

    def resolve_tool_name(self, name: str) -> str:
        """Resolve a potentially hallucinated tool name."""
        if name in self._active_tools or name in _CORE_TOOL_IDS or name in self._catalog:
            return name

        alias = _LEGACY_ALIASES.get(name)
        if alias and (alias in self._catalog or alias in self._active_tools):
            return alias

        canonical = _canonicalize_name(name)
        resolved = self._name_index.get(canonical)
        if resolved:
            return resolved

        name_suffix = name.rsplit(".", 1)[-1].lower()
        for cap_id in self._catalog:
            if cap_id.rsplit(".", 1)[-1].lower() == name_suffix:
                return cap_id

        return name

    # ── Execution ────────────────────────────────────────────────

    def execute_tool(self, name: str, arguments: Dict[str, Any]) -> Dict[str, Any]:
        """Execute a tool call."""
        resolved = self.resolve_tool_name(name)

        # Handle virtual meta-tools
        if resolved == "lotus.discover":
            results = self.discover(
                arguments.get("query", ""),
                int(arguments.get("limit", 5)),
            )
            return {"ok": True, "tools": results, "count": len(results)}

        if resolved == "lotus.activate":
            tool_ids = arguments.get("tool_ids", [])
            if isinstance(tool_ids, str):
                tool_ids = [tool_ids]
            return self.activate(tool_ids)

        if resolved == "lotus.deactivate":
            tool_ids = arguments.get("tool_ids", [])
            if isinstance(tool_ids, str):
                tool_ids = [tool_ids]
            return self.deactivate(tool_ids)

        # Check if tool is active (or at least in catalog for previously-active tools)
        if resolved not in self._active_tools:
            if resolved in self._catalog:
                # Tool exists but not activated — auto-activate and proceed
                self.activate([resolved])
                logger.info("Auto-activated tool %s on first call", resolved)
            else:
                return {
                    "ok": False,
                    "error": f"Tool '{name}' is not loaded. Use lotus.discover to find tools, then lotus.activate to load them.",
                }

        # Execute via server
        try:
            result = self._ctx.client.lotus.invoke(resolved, arguments)
            return result if isinstance(result, dict) else {"result": result}
        except Exception as e:
            logger.error("Tool execution failed for %s: %s", resolved, e)
            return {"ok": False, "error": str(e)}
