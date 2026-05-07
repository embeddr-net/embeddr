"""Context manager — budget-aware compilation with message type handling.

Manages the LLM context window as distinct layers:
  - System prompt (core identity)
  - Agent prompt (custom system prompt from agent mode)
  - Memory (workspace context, retrieved memories)
  - Messages (conversation history, with type-aware compaction)
  - Reserved (free space for model response)

Each layer has a token budget. Messages are selected from most-recent backward,
with different handling by message type:
  - user_message: always included in full
  - assistant_response: included in full
  - tool_result: full if recent (≤2 turns old), compact summary if older
  - internal_loop: skipped entirely (autonomous control messages)
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

logger = logging.getLogger("embeddr.llm.context")


def _estimate_tokens(value: Any) -> int:
    try:
        text = json.dumps(value, default=str)
    except Exception:
        text = str(value)
    return max(1, len(text) // 4)


@dataclass
class ContextBudget:
    """Token budget allocation per context layer."""
    system: int = 500
    agent: int = 300
    memory: int = 200
    reserved: int = 512


@dataclass
class MessageEntry:
    """A message in the conversation history with type metadata."""
    role: str = ""
    content: str = ""
    msg_type: str = "user_message"
    tool_calls: Optional[List[Dict[str, Any]]] = None
    tool_call_id: Optional[str] = None
    turn: int = 0
    token_estimate: int = 0


class ContextManager:
    """Budget-aware context manager for LLM conversations."""

    def __init__(
        self,
        context_limit: int = 0,
        budget: Optional[ContextBudget] = None,
    ):
        self._context_limit = context_limit
        self._budget = budget or ContextBudget()
        self._system_prompt: str = ""
        self._agent_prompt: str = ""
        self._memory_entries: List[str] = []
        self._history: List[MessageEntry] = []
        self._current_turn: int = 0
        self.last_compiled_context: List[Dict[str, Any]] = []
        self._last_budget_info: Dict[str, Any] = {}

    def set_system_prompt(self, text: str) -> None:
        self._system_prompt = text

    def set_agent_prompt(self, text: str) -> None:
        self._agent_prompt = text

    def add_memory(self, content: str) -> None:
        if content.strip():
            self._memory_entries.append(content)

    def inject_workspace_artifact(self, artifact_data: Dict[str, Any]) -> None:
        content = (
            f"[Workspace Artifact] ID: {artifact_data.get('id')} "
            f"Type: {artifact_data.get('type')} "
            f"Name: {artifact_data.get('name', '')}"
        )
        self.add_memory(content)

    def load_history(self, messages: List[Dict[str, Any]]) -> None:
        self._history = []
        for msg in messages:
            self.add_message(msg)

    def add_message(self, msg: Dict[str, Any], msg_type: str = "") -> None:
        role = msg.get("role", "user")
        if not msg_type:
            msg_type = self._classify_message(msg)

        entry = MessageEntry(
            role=role,
            content=msg.get("content", ""),
            msg_type=msg_type,
            tool_calls=msg.get("tool_calls"),
            tool_call_id=msg.get("tool_call_id"),
            turn=self._current_turn,
        )
        entry.token_estimate = _estimate_tokens(entry.content)
        self._history.append(entry)

    def increment_turn(self) -> None:
        self._current_turn += 1

    @staticmethod
    def _classify_message(msg: Dict[str, Any]) -> str:
        role = msg.get("role", "")
        if msg.get("internal") or msg.get("loop_control"):
            return "internal_loop"
        if role == "user":
            return "user_message"
        elif role == "assistant":
            return "assistant_response"
        elif role == "tool":
            return "tool_result"
        return "user_message"

    def compile(self, tool_tokens: int = 0) -> List[Dict[str, Any]]:
        """Budget-aware context compilation."""
        # Build merged system message
        system_parts: List[str] = []
        if self._system_prompt:
            system_parts.append(self._system_prompt)
        if self._agent_prompt:
            system_parts.append(self._agent_prompt)
        if self._memory_entries:
            memory_text = "\n".join(f"[Context] {m}" for m in self._memory_entries)
            system_parts.append(memory_text)

        system_content = "\n\n".join(system_parts)
        system_tokens = _estimate_tokens(system_content)

        # Calculate message budget
        if self._context_limit > 0:
            fixed_cost = system_tokens + tool_tokens + self._budget.reserved
            message_budget = max(200, self._context_limit - fixed_cost)
        else:
            message_budget = 999999

        # Select messages from history (recent-first, type-aware)
        selected: List[Dict[str, Any]] = []
        tokens_used = 0

        for entry in reversed(self._history):
            if entry.msg_type == "internal_loop":
                continue

            # Compact old tool results
            if entry.msg_type == "tool_result":
                turns_ago = self._current_turn - entry.turn
                if turns_ago > 2 and entry.token_estimate > 50:
                    content = entry.content[:200]
                    if len(entry.content) > 200:
                        content += "... [truncated]"
                    cost = _estimate_tokens(content)
                else:
                    content = entry.content
                    cost = entry.token_estimate
            else:
                content = entry.content
                cost = entry.token_estimate

            if tokens_used + cost > message_budget:
                if not selected and entry.role == "user":
                    pass  # Always include most recent user message
                else:
                    break

            msg: Dict[str, Any] = {"role": entry.role, "content": content}
            if entry.tool_calls:
                msg["tool_calls"] = entry.tool_calls
            if entry.tool_call_id:
                msg["tool_call_id"] = entry.tool_call_id

            selected.insert(0, msg)
            tokens_used += cost

        # Assemble
        result: List[Dict[str, Any]] = []
        if system_content:
            result.append({"role": "system", "content": system_content})
        result.extend(selected)

        self.last_compiled_context = result
        self._last_budget_info = {
            "context_limit": self._context_limit,
            "system_tokens": system_tokens,
            "tool_tokens": tool_tokens,
            "reserved": self._budget.reserved,
            "message_budget": message_budget,
            "messages_used_tokens": tokens_used,
            "messages_selected": len(selected),
            "messages_total": len(self._history),
        }
        return result

    def estimate_usage(self) -> Dict[str, Any]:
        return {
            "system_tokens": _estimate_tokens(self._system_prompt),
            "agent_tokens": _estimate_tokens(self._agent_prompt),
            "memory_tokens": _estimate_tokens(self._memory_entries),
            "history_messages": len(self._history),
            "history_tokens": sum(e.token_estimate for e in self._history),
            "current_turn": self._current_turn,
        }

    def get_debug_info(self) -> Dict[str, Any]:
        type_counts: Dict[str, int] = {}
        for e in self._history:
            type_counts[e.msg_type] = type_counts.get(e.msg_type, 0) + 1
        return {
            "message_types": type_counts,
            "budget": self._last_budget_info,
            "usage": self.estimate_usage(),
        }
