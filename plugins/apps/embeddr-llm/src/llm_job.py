"""Core LLM execution handler — ported to petal SDK.

All database operations go through ctx.client (EmbeddrClient).
All events go through ctx.emit().
Runs synchronously in petal's thread pool.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from .context_manager import ContextManager, ContextBudget
from .PROMPTS import SYSTEM_PROMPT
from .tool_manager import ToolManager

logger = logging.getLogger("embeddr.llm.job")

_THINK_RE = re.compile(r"<think>(.*?)</think>", re.DOTALL | re.IGNORECASE)


def _extract_think_block(text: str) -> Tuple[str, str]:
    """Extract <think>...</think> blocks from content.

    Returns (thought, remaining_content).
    """
    match = _THINK_RE.search(text)
    if not match:
        return "", text

    thought = match.group(1).strip()
    remaining = (text[:match.start()] + text[match.end():]).strip()
    return thought, remaining


# ── Token estimation ────────────────────────────────────────────


def _estimate_tokens(value: Any) -> int:
    """Rough token estimate: JSON-encode, count chars / 4."""
    try:
        text = json.dumps(value, default=str)
    except Exception:
        text = str(value)
    return max(1, len(text) // 4)


def _truncate_text_middle(text: str, max_tokens: int) -> str:
    """Truncate text keeping 70% head + 30% tail."""
    max_chars = max_tokens * 4
    if len(text) <= max_chars:
        return text
    head_size = int(max_chars * 0.7)
    tail_size = max_chars - head_size - 60
    if tail_size < 0:
        return text[:max_chars]
    return text[:head_size] + "\n...[truncated to fit context]...\n" + text[-tail_size:]


# ── History helpers ─────────────────────────────────────────────


def normalize_history_for_model(
    history: List[Dict[str, Any]],
    max_tool_chars: int = 2000,
) -> List[Dict[str, Any]]:
    """Normalize message history for strict role alternation.

    Rules:
    - Remove leading non-user messages
    - Enforce user/assistant/tool alternation
    - Allow tool messages only after assistant with tool_calls
    - Merge consecutive same-role messages
    - Truncate tool content
    """
    if not history:
        return []

    # Remove leading non-user messages
    start = 0
    for i, msg in enumerate(history):
        if msg.get("role") == "user":
            start = i
            break
    else:
        return []

    cleaned = history[start:]

    # Enforce alternation and merge
    normalized: List[Dict[str, Any]] = []
    for msg in cleaned:
        role = msg.get("role", "")
        content = str(msg.get("content") or "").strip()

        if role not in ("user", "assistant", "tool"):
            continue

        # Tool messages only allowed after assistant with tool_calls
        if role == "tool":
            if not normalized or normalized[-1].get("role") != "assistant":
                continue
            if max_tool_chars and len(content) > max_tool_chars:
                content = content[:max_tool_chars] + "\n...[truncated]..."
                msg = {**msg, "content": content}

        # Merge consecutive same-role messages
        if normalized and normalized[-1].get("role") == role and role in ("user", "assistant"):
            prev = normalized[-1].get("content", "")
            normalized[-1]["content"] = "\n".join([c for c in [prev, content] if c]).strip()
            continue

        normalized.append(msg)

    return normalized


def _apply_recent_message_window(
    history: List[Dict[str, Any]],
    keep_recent_messages: Optional[int],
    max_tool_chars: int = 2000,
) -> List[Dict[str, Any]]:
    """Truncate history to last N messages if limit is set."""
    if not keep_recent_messages or keep_recent_messages <= 0:
        return history
    if len(history) <= keep_recent_messages:
        return history
    trimmed = history[-keep_recent_messages:]
    return normalize_history_for_model(trimmed, max_tool_chars)


# ── Context fitting ─────────────────────────────────────────────


def _fit_request_to_context(
    messages: List[Dict[str, Any]],
    tools_schema: List[Dict[str, Any]],
    params: Dict[str, Any],
    context_limit_tokens: int,
    aggressive: bool = False,
) -> Dict[str, Any]:
    """Fit messages and tools within the context window budget."""
    completion_budget = max(256, min(context_limit_tokens // 4, params.get("max_tokens", 4096)))
    prompt_budget = context_limit_tokens - completion_budget

    # Select tools subset
    if aggressive:
        fitted_tools = []
    else:
        max_tools = min(8, max(0, prompt_budget // 500))
        fitted_tools = tools_schema[:max_tools]

    tools_tokens = _estimate_tokens(fitted_tools) if fitted_tools else 0
    message_budget = prompt_budget - tools_tokens

    # Fit messages (keep system + recent)
    fitted_messages = _fit_messages_to_budget(messages, message_budget)

    fitted_params = {**params, "max_tokens": min(params.get("max_tokens", 4096), completion_budget)}

    return {
        "messages": fitted_messages,
        "tools_schema": fitted_tools,
        "params": fitted_params,
        "changed": len(fitted_messages) < len(messages) or len(fitted_tools) < len(tools_schema),
    }


def _fit_messages_to_budget(
    messages: List[Dict[str, Any]],
    budget_tokens: int,
) -> List[Dict[str, Any]]:
    """Select recent messages to fit within token budget."""
    if not messages:
        return []

    # Always keep system message
    system_msg = messages[0] if messages and messages[0].get("role") == "system" else None
    rest = messages[1:] if system_msg else messages

    system_tokens = _estimate_tokens(system_msg) if system_msg else 0
    remaining = budget_tokens - system_tokens

    if remaining <= 0:
        return [system_msg] if system_msg else []

    # Add messages from end (most recent first)
    fitted = []
    for msg in reversed(rest):
        msg_tokens = _estimate_tokens(msg)
        if remaining - msg_tokens < 0:
            break
        fitted.insert(0, msg)
        remaining -= msg_tokens

    result = []
    if system_msg:
        result.append(system_msg)
    result.extend(fitted)
    return result


# ── System prompt composition ───────────────────────────────────


def _build_goal_contract(
    goal: str,
    autonomous_loop: bool,
    completion_marker: str = "GOAL_COMPLETE",
) -> str:
    """Build goal instructions for the system prompt."""
    if not goal:
        return ""

    lines = [f"\n## Current Goal\n{goal}\n"]
    if autonomous_loop:
        lines.append(
            "You are in an AUTONOMOUS LOOP pursuing this goal.\n"
            "- Use tools to make progress. Be methodical.\n"
            "- After each tool result, assess progress and decide next action.\n"
            "- Pace yourself — do not rush through tools.\n"
            f"- When the goal is fully achieved, begin your response with: {completion_marker}\n"
            f"- If you cannot complete the goal, explain why.\n"
        )
    return "\n".join(lines)


def _compose_system_prompt(
    system_base: str,
    system_prompt_text: Optional[str],
    system_prompt_mode: Optional[str],
    runtime_contract: str,
    goal_contract: str,
    goal_placement: str = "append",
) -> str:
    """Compose the final system prompt from components."""
    from .uuid_alias import ALIAS_SYSTEM_HINT

    if system_prompt_text and system_prompt_mode == "replace_base":
        prompt = system_prompt_text
    elif system_prompt_text:
        prompt = f"{system_base}\n\n{system_prompt_text}"
    else:
        prompt = system_base

    if runtime_contract:
        prompt = f"{prompt}\n\n{runtime_contract}"

    # Teach the model how to interpret `@N` aliases that appear in tool
    # results. Without this, Gemma/etc. might try to expand the alias to
    # a fake UUID or pass it through verbatim without understanding it.
    prompt = f"{prompt}\n\n{ALIAS_SYSTEM_HINT}"

    if goal_contract:
        if goal_placement == "prepend":
            prompt = f"{goal_contract}\n\n{prompt}"
        else:
            prompt = f"{prompt}\n\n{goal_contract}"

    return prompt


def _build_runtime_tool_contract(tool_names: List[str]) -> str:
    """Create the tool availability section for the system prompt."""
    if not tool_names:
        return ""
    tool_list = "\n".join(f"  - {name}" for name in tool_names[:30])
    return f"## Available Tools\n\nYou have access to these tools:\n{tool_list}\n"


def _response_marks_goal_complete(text: str, marker: str = "GOAL_COMPLETE") -> bool:
    """Check if response begins with the goal completion marker."""
    return text.strip().upper().startswith(marker.upper())


def _build_autonomous_continue_message(
    goal: str,
    last_response: str,
    turn: int,
    max_turns: Optional[int],
    custom_instruction: Optional[str],
    completion_marker: str = "GOAL_COMPLETE",
) -> str:
    """Build the continuation prompt for autonomous goal loops."""
    turn_info = f"Turn {turn + 1}" + (f" of {max_turns}" if max_turns else "")
    parts = [
        f"[{turn_info}] Continue pursuing the goal: {goal}",
        f"Your last response ended with: {last_response[:200]}..." if last_response else "",
    ]
    if custom_instruction:
        parts.append(f"Additional instruction: {custom_instruction}")
    parts.append(
        f"Take the next logical step. Use tools if needed. "
        f"If the goal is fully achieved, begin your response with: {completion_marker}"
    )
    return "\n".join(p for p in parts if p)


def _build_autonomous_tool_followup_message(
    goal: str,
    turn: int,
    max_turns: Optional[int],
    completion_marker: str = "GOAL_COMPLETE",
) -> str:
    """Build prompt after tool execution for next assessment."""
    turn_info = f"Turn {turn + 1}" + (f" of {max_turns}" if max_turns else "")
    return (
        f"[{turn_info}] Tool execution completed. Assess the results in context of the goal: {goal}\n"
        f"Decide your next action. If the goal is fully achieved, begin with: {completion_marker}"
    )


# ── Canonicalize tool calls ─────────────────────────────────────


def _canonicalize_tool_calls(
    tool_manager: ToolManager,
    tool_calls: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """Normalize tool call names and ensure valid JSON args."""
    result = []
    for tc in tool_calls:
        fn = tc.get("function", {})
        raw_name = fn.get("name", "")
        resolved = tool_manager.resolve_tool_name(raw_name)

        raw_args = fn.get("arguments", "{}")
        try:
            if isinstance(raw_args, str):
                json.loads(raw_args)
        except json.JSONDecodeError:
            raw_args = "{}"

        result.append({
            "id": tc.get("id"),
            "type": tc.get("type", "function"),
            "function": {
                "name": resolved,
                "arguments": raw_args if isinstance(raw_args, str) else json.dumps(raw_args),
            },
        })
    return result


# ── Chat artifact management ────────────────────────────────────


def _get_or_create_chat(ctx, chat_id: Optional[str], name: str = "New Chat") -> Dict[str, Any]:
    """Get an existing chat or create a new one via the artifact API.

    Conversations store their full message thread inline in metadata.messages
    (see _append_message) — one artifact per conversation, not per message.
    """
    if chat_id:
        try:
            art = ctx.client.artifacts.get(chat_id)
            return {"id": str(art.id), "metadata": art.metadata_json or {}}
        except Exception:
            logger.debug("Chat %s not found, creating new", chat_id)

    result = ctx.client.artifacts.create(
        type_name="chat:conversation",
        metadata={
            "name": name,
            "provider": "embeddr-llm",
            "messages": [],
        },
    )
    return {"id": result.get("id", ""), "metadata": {"name": name, "messages": []}}


def _append_message(
    ctx,
    chat_id: str,
    role: str,
    content: str,
    tool_calls: Optional[List[Dict[str, Any]]] = None,
    tool_call_id: Optional[str] = None,
    thought: Optional[str] = None,
    extra_metadata: Optional[Dict[str, Any]] = None,
) -> str:
    """Append a message to the conversation's metadata.messages array.

    This replaces the old per-message-artifact model. A conversation is now
    one artifact that owns its full message thread, keeping the artifact
    catalog clean.

    Returns a client-side message UUID so the UI can use it as a React key.
    """
    import uuid
    from datetime import datetime, timezone

    if not chat_id:
        return ""

    msg_id = str(uuid.uuid4())
    msg: Dict[str, Any] = {
        "id": msg_id,
        "role": role,
        "content": content,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    if tool_calls:
        msg["tool_calls"] = tool_calls
    if tool_call_id:
        msg["tool_call_id"] = tool_call_id
    if thought:
        msg["thought"] = thought
    if extra_metadata:
        # Don't let extras overwrite structural fields
        for k, v in extra_metadata.items():
            if k not in msg:
                msg[k] = v

    try:
        art = ctx.client.artifacts.get(chat_id)
        meta = art.metadata_json or {}
    except Exception as e:
        logger.warning("Failed to fetch chat %s for append: %s", chat_id, e)
        return msg_id

    messages = list(meta.get("messages") or [])
    messages.append(msg)
    meta["messages"] = messages

    try:
        ctx.client.artifacts.update_metadata(chat_id, meta)
    except Exception as e:
        logger.warning("Failed to persist message to chat %s: %s", chat_id, e)

    return msg_id


# ── Main handler ────────────────────────────────────────────────


def handle_llm_respond(
    ctx,
    registry,
    inputs: Dict[str, Any],
) -> Dict[str, Any]:
    """Main LLM chat handler with tool calling — synchronous, petal-compatible.

    Args:
        ctx: PluginContext with client and emit access
        registry: ProviderRegistry for LLM providers
        inputs: Dict with prompt, chat_id, goal, model, etc.
    """
    prompt = str(inputs.get("prompt") or "").strip()
    chat_id_input = inputs.get("chat_id")
    goal = str(inputs.get("goal") or "").strip()
    autonomous_loop = bool(inputs.get("autonomous_loop", False))
    goal_placement = str(inputs.get("goal_placement") or "append")
    keep_recent_messages = inputs.get("keep_recent_messages")
    loop_continue_prompt = inputs.get("loop_continue_prompt")
    context_mode = inputs.get("context_mode")
    system_prompt_text = inputs.get("system_prompt")
    system_prompt_artifact_id = inputs.get("system_prompt_artifact_id")
    system_prompt_mode = inputs.get("system_prompt_mode")
    model_name = inputs.get("model")
    provider_id = inputs.get("provider_id")
    params = inputs.get("params") or {}
    max_turns_raw = inputs.get("max_turns")
    max_tool_chars = int(inputs.get("max_tool_chars") or 2000)
    spaces = inputs.get("spaces") or ["default"]

    # Resolve max_turns
    max_turns: Optional[int] = None
    if max_turns_raw is not None:
        raw = str(max_turns_raw).strip().lower()
        if raw in ("none", "unlimited", "infinite", "0"):
            max_turns = None
        else:
            try:
                max_turns = int(max_turns_raw)
                if max_turns <= 0:
                    max_turns = None
            except (ValueError, TypeError):
                max_turns = 10
    else:
        max_turns = 10

    # ── 1. Provider resolution ──────────────────────────────────

    try:
        provider = registry.get_provider(provider_id or None)
    except Exception as e:
        return {"status": "error", "error": f"Provider error: {e}", "turns_used": 0}

    resolved_model = model_name or provider.config.default_model or ""
    if not resolved_model or resolved_model == "default":
        try:
            models = provider.list_models()
            if models:
                resolved_model = models[0].get("id", "default")
        except Exception:
            resolved_model = "default"

    context_limit_tokens = int(
        inputs.get("context_limit_tokens")
        or provider.config.max_context_tokens
        or os.environ.get("EMBEDDR_LLM_CONTEXT_LIMIT", "0")
        or 0
    )

    # ── 2. Chat initialization ──────────────────────────────────

    chat = _get_or_create_chat(ctx, chat_id_input)
    chat_id = chat["id"]

    # Load (or initialize) the UUID alias map for this conversation. The
    # map lives in metadata.alias_map and persists across turns so the
    # model can reliably reference earlier IDs by their short alias.
    from .uuid_alias import UUIDAliasMap
    alias_map = UUIDAliasMap.from_dict(
        (chat.get("metadata") or {}).get("alias_map"),
    )

    # Emit chat started event
    ctx.emit("llm.chat.started", {
        "chat_id": chat_id,
        "model": resolved_model,
        "provider": provider.config.id,
    })

    # ── 3. Add user message ─────────────────────────────────────

    if prompt:
        # Encode any raw UUIDs in the user prompt (e.g. artifact IDs pasted
        # or drag-dropped from panels) through the conversation's alias map
        # so the LLM sees stable `@N` tokens rather than multi-token UUID
        # hashes. Tool call args are decoded back on the way out.
        encoded_prompt = alias_map.encode(prompt)
        _append_message(ctx, chat_id, "user", encoded_prompt)
        ctx.emit("llm.message.user", {"chat_id": chat_id, "content": encoded_prompt[:200]})

    # ── 4. Load history ─────────────────────────────────────────

    from .tools import get_chat_history
    raw_history = get_chat_history(ctx, chat_id, include_internal=True)
    history = normalize_history_for_model(raw_history, max_tool_chars)
    history = _apply_recent_message_window(history, keep_recent_messages, max_tool_chars)

    # ── 5. Context manager setup ────────────────────────────────

    agent_enabled_tools: List[str] = []

    # Load system prompt from artifact if specified
    if system_prompt_artifact_id and not system_prompt_text:
        try:
            sp_art = ctx.client.artifacts.get(system_prompt_artifact_id)
            sp_meta = sp_art.metadata_json or {}
            # Canonical key is `system_prompt`; fall back to legacy aliases.
            system_prompt_text = (
                sp_meta.get("system_prompt")
                or sp_meta.get("text_content")
                or sp_meta.get("text")
                or ""
            )
            agent_enabled_tools = sp_meta.get("enabled_tools") or []
            if not system_prompt_mode:
                system_prompt_mode = "replace_base"
        except Exception:
            pass

    ctx_mgr = ContextManager(
        context_limit=context_limit_tokens,
        budget=ContextBudget(
            reserved=max(256, min(context_limit_tokens // 4, params.get("max_tokens", 4096)))
            if context_limit_tokens > 0 else 512,
        ),
    )

    # Inject workspace artifacts in research mode
    if context_mode == "research":
        try:
            from .tools import get_recent_artifacts
            recent = get_recent_artifacts(ctx, limit=5)
            for art_data in recent:
                ctx_mgr.inject_workspace_artifact(art_data)
        except Exception:
            pass

    # ── 6. Tool discovery ───────────────────────────────────────

    # Pass agent mode's pre-selected tools (if any)
    tool_manager = ToolManager(
        ctx,
        initial_tools=agent_enabled_tools if agent_enabled_tools else None,
    )

    # ── 7. Compose system prompt ────────────────────────────────

    goal_contract = _build_goal_contract(goal, autonomous_loop)
    # No more runtime_contract (tool names in prompt) — LLM discovers via lotus.discover
    final_system_prompt = _compose_system_prompt(
        SYSTEM_PROMPT,
        system_prompt_text,
        system_prompt_mode,
        "",  # No runtime contract — tools are discovered
        goal_contract,
        goal_placement,
    )
    ctx_mgr.set_system_prompt(final_system_prompt)
    if system_prompt_text and system_prompt_mode != "replace_base":
        ctx_mgr.set_agent_prompt(system_prompt_text)
    ctx_mgr.load_history(history)

    # ── 8. Main loop ────────────────────────────────────────────

    turn = 0
    final_response_text = ""
    goal_completed = False
    completion_marker = "GOAL_COMPLETE"

    while max_turns is None or turn < max_turns:
        turn += 1
        ctx_mgr.increment_turn()

        ctx.emit("llm.turn.start", {
            "chat_id": chat_id, "turn": turn,
            "max_turns": max_turns, "model": resolved_model,
        })

        # Get current tool schemas (may change via lotus.activate/deactivate)
        tools_schema = tool_manager.get_openai_tools()
        tool_tokens = tool_manager.estimate_tool_tokens()

        # Budget-aware compilation
        messages = ctx_mgr.compile(tool_tokens=tool_tokens)
        request_tools = tools_schema
        request_params = params

        # ── 8a. Call LLM ────────────────────────────────────────

        use_streaming = _should_stream(provider)

        stream_content_parts: List[str] = []

        def stream_handler(delta_dict: Dict[str, Any]) -> None:
            content_delta = delta_dict.get("content_delta", "")
            if content_delta:
                stream_content_parts.append(content_delta)
                ctx.emit("llm.stream.delta", {
                    "chat_id": chat_id,
                    "content_delta": content_delta,
                    "content": delta_dict.get("content", ""),
                    "turn": turn,
                })

        try:
            response = provider.chat(
                messages=messages,
                model=resolved_model,
                tools=request_tools if request_tools else None,
                temperature=float(request_params.get("temperature", 0.7)),
                max_tokens=int(request_params.get("max_tokens", 4096)),
                stream_handler=stream_handler if use_streaming else None,
                stream=use_streaming,
                **{k: v for k, v in request_params.items()
                   if k not in ("temperature", "max_tokens", "stream")},
            )
        except Exception as e:
            error_msg = str(e)
            logger.error("LLM call failed: %s", error_msg)

            # Try aggressive context fitting on context window errors
            if context_limit_tokens > 0 and ("context" in error_msg.lower() or "n_keep" in error_msg.lower()):
                try:
                    fitted = _fit_request_to_context(
                        messages, tools_schema, params,
                        context_limit_tokens, aggressive=True,
                    )
                    response = provider.chat(
                        messages=fitted["messages"],
                        model=resolved_model,
                        tools=None,
                        temperature=float(fitted["params"].get("temperature", 0.7)),
                        max_tokens=int(fitted["params"].get("max_tokens", 4096)),
                    )
                except Exception as retry_err:
                    return {
                        "status": "error",
                        "chat_id": chat_id,
                        "error": f"LLM call failed after retry: {retry_err}",
                        "turns_used": turn,
                    }
            else:
                return {
                    "status": "error",
                    "chat_id": chat_id,
                    "error": error_msg,
                    "turns_used": turn,
                }

        # ── 8b. Process response ────────────────────────────────

        content = response.content or ""
        thought = response.thought
        tool_calls_raw = response.tool_calls or []

        # Extract <think> blocks from content if provider didn't separate them
        if not thought and "<think>" in content.lower():
            thought, content = _extract_think_block(content)

        # Canonicalize tool names
        if tool_calls_raw:
            tool_calls_raw = _canonicalize_tool_calls(tool_manager, tool_calls_raw)

        # Persist assistant message
        extra_meta: Dict[str, Any] = {"model": response.model or resolved_model}
        if response.usage:
            extra_meta["usage"] = response.usage
        _append_message(
            ctx, chat_id, "assistant", content,
            tool_calls=tool_calls_raw if tool_calls_raw else None,
            thought=thought,
            extra_metadata=extra_meta,
        )

        # Emit assistant message event
        ctx.emit("llm.message.assistant", {
            "chat_id": chat_id, "turn": turn,
            "content": content[:500],
            "has_tool_calls": bool(tool_calls_raw),
            "model": response.model or resolved_model,
        })

        # Update context manager with typed message
        assistant_msg: Dict[str, Any] = {"role": "assistant", "content": content}
        if tool_calls_raw:
            assistant_msg["tool_calls"] = tool_calls_raw
        ctx_mgr.add_message(assistant_msg, msg_type="assistant_response")

        # ── 8c. Handle tool calls ───────────────────────────────

        if tool_calls_raw:
            for tc in tool_calls_raw:
                fn = tc.get("function", {})
                func_name = fn.get("name", "")
                call_id = tc.get("id", "")
                raw_args = fn.get("arguments", "{}")

                # Parse args
                try:
                    args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
                except json.JSONDecodeError:
                    args = {}

                # Resolve alias references back to real UUIDs so the tool
                # receives canonical inputs. Unknown aliases pass through
                # untouched; the tool will surface a "not found" error
                # which the model can self-correct from.
                args = alias_map.decode(args)

                ctx.emit("tool.call.start", {
                    "chat_id": chat_id, "turn": turn,
                    "tool": func_name, "call_id": call_id,
                })

                # Execute tool
                result = tool_manager.execute_tool(func_name, args)

                # Rewrite UUIDs in the result to stable aliases before it
                # re-enters the LLM context. Assigns new aliases as needed
                # and extends the conversation map.
                encoded_result = alias_map.encode(result)

                # Truncate result for message history
                result_str = json.dumps(encoded_result, default=str)
                if len(result_str) > max_tool_chars:
                    result_str = result_str[:max_tool_chars] + "\n...[truncated]..."

                # Persist tool message
                _append_message(
                    ctx, chat_id, "tool", result_str,
                    tool_call_id=call_id,
                )

                ctx.emit("tool.call.result", {
                    "chat_id": chat_id, "turn": turn,
                    "tool": func_name, "call_id": call_id,
                    "result_preview": result_str[:200],
                })

                # Add to context with type tag
                ctx_mgr.add_message({
                    "role": "tool",
                    "content": result_str,
                    "tool_call_id": call_id,
                }, msg_type="tool_result")

            # Persist the alias map if any new aliases were assigned this
            # turn so subsequent turns (and cross-session resumes) see the
            # same IDs.
            if alias_map.dirty:
                try:
                    art = ctx.client.artifacts.get(chat_id)
                    meta = art.metadata_json or {}
                    meta["alias_map"] = alias_map.to_dict()
                    ctx.client.artifacts.update_metadata(chat_id, meta)
                except Exception as e:
                    logger.warning(
                        "Failed to persist alias map on %s: %s", chat_id, e,
                    )

            # Continue loop for tool followup
            if autonomous_loop and goal:
                followup = _build_autonomous_tool_followup_message(
                    goal, turn, max_turns, completion_marker,
                )
                ctx_mgr.add_message({
                    "role": "user", "content": followup,
                }, msg_type="internal_loop")
                _append_message(
                    ctx, chat_id, "user", followup,
                    extra_metadata={"internal": True, "loop_control": "tool_followup"},
                )
            continue

        # ── 8d. No tool calls — check completion ────────────────

        final_response_text = content

        # Check goal completion
        if goal and _response_marks_goal_complete(content, completion_marker):
            goal_completed = True
            ctx.emit("llm.goal_loop.complete", {
                "chat_id": chat_id, "turn": turn, "goal": goal,
            })
            break

        # If autonomous and not done, continue
        if autonomous_loop and goal:
            continue_msg = _build_autonomous_continue_message(
                goal, content, turn, max_turns,
                loop_continue_prompt, completion_marker,
            )
            ctx_mgr.add_message({
                "role": "user", "content": continue_msg,
            }, msg_type="internal_loop")
            _append_message(
                ctx, chat_id, "user", continue_msg,
                extra_metadata={"internal": True, "loop_control": "continue"},
            )
            continue

        # Normal completion (no goal or goal without autonomous)
        break

    # ── 9. Return ───────────────────────────────────────────────

    # Persist alias map unconditionally. The in-loop save only fires on
    # tool-call turns; this catch-all covers user-prompt encoding and
    # text-only responses that skip the tool-call branch.
    if alias_map.dirty:
        try:
            art = ctx.client.artifacts.get(chat_id)
            meta = art.metadata_json or {}
            meta["alias_map"] = alias_map.to_dict()
            ctx.client.artifacts.update_metadata(chat_id, meta)
        except Exception as e:
            logger.warning(
                "Failed to persist alias map on %s: %s", chat_id, e,
            )

    ctx.emit("llm.chat.completed", {
        "chat_id": chat_id,
        "turns_used": turn,
        "goal_completed": goal_completed,
    })

    return {
        "status": "completed",
        "chat_id": chat_id,
        "response_text": final_response_text,
        "turns_used": turn,
        "goal_completed": goal_completed,
    }


# ── Context preview ─────────────────────────────────────────────


def build_context_preview(
    ctx,
    provider,
    model: str,
    chat_id: Optional[str],
    prompt: str,
    inputs: Dict[str, Any],
    preserve_recent_messages: int = 8,
) -> Dict[str, Any]:
    """Preview what context would be sent to the LLM."""
    ctx_mgr = ContextManager()
    ctx_mgr.set_system_prompt(SYSTEM_PROMPT)

    # Load history
    if chat_id:
        from .tools import get_chat_history
        raw_history = get_chat_history(ctx, chat_id, include_internal=True)
        history = normalize_history_for_model(raw_history)
    else:
        history = []

    # Add pending prompt
    if prompt:
        history.append({"role": "user", "content": prompt})

    ctx_mgr.load_history(history)
    messages = ctx_mgr.compile()

    raw_tokens = _estimate_tokens(messages)

    context_limit = int(
        provider.config.max_context_tokens
        or os.environ.get("EMBEDDR_LLM_CONTEXT_LIMIT", "0")
        or 0
    )

    preview: Dict[str, Any] = {
        "model": model,
        "raw_messages_count": len(messages),
        "raw_messages_tokens_estimate": raw_tokens,
        "context_limit_tokens": context_limit,
    }

    if context_limit > 0:
        fill_pct = round((raw_tokens / context_limit) * 100, 1) if context_limit else 0
        preview["request_fill_percent"] = fill_pct
        preview["headroom_tokens"] = max(0, context_limit - raw_tokens)
        preview["compaction_recommended"] = fill_pct > 75

    preview["usage"] = ctx_mgr.estimate_usage()
    preview["debug"] = ctx_mgr.get_debug_info()

    return preview


# ── Chat compaction ──────────────────────────────────────────────


def compact_chat_history(
    ctx,
    provider=None,
    model: str = "",
    chat_id: str = "",
    preserve_recent_messages: int = 8,
    max_summary_tokens: int = 384,
) -> Dict[str, Any]:
    """Compact conversation history by summarizing old messages."""
    if not chat_id:
        return {"ok": False, "error": "chat_id required"}

    from .tools import get_chat_history
    all_messages = get_chat_history(ctx, chat_id, include_internal=True)

    if len(all_messages) <= preserve_recent_messages:
        return {"ok": True, "compacted_count": 0, "message": "Not enough messages to compact"}

    # Split into compactable and preserved
    compactable = all_messages[:-preserve_recent_messages]
    if not compactable:
        return {"ok": True, "compacted_count": 0, "message": "No compactable messages"}

    # Generate summary
    summary = _generate_compaction_summary(provider, model, compactable, max_summary_tokens)

    # Create context pack artifact
    pack_result = ctx.client.artifacts.create(
        type_name="document:context_pack",
        metadata={
            "name": f"Context summary ({len(compactable)} messages)",
            "summary": summary,
            "compacted_count": len(compactable),
            "source_chat_id": chat_id,
        },
    )
    pack_id = pack_result.get("id", "")

    # Link pack to chat
    if pack_id:
        ctx.client.relations.create(
            source_id=pack_id, target_id=chat_id,
            relation_type="part_of", source_namespace="embeddr-llm",
        )

    # Mark compacted messages inline in the conversation's messages array.
    compacted_ids = {m.get("id") for m in compactable if m.get("id")}
    if compacted_ids:
        try:
            art = ctx.client.artifacts.get(chat_id)
            meta = art.metadata_json or {}
            messages = list(meta.get("messages") or [])
            for m in messages:
                if m.get("id") in compacted_ids:
                    m["context_compacted"] = True
                    m["context_pack_id"] = pack_id
            meta["messages"] = messages
            ctx.client.artifacts.update_metadata(chat_id, meta)
        except Exception as e:
            logger.warning("Failed to mark compacted messages on %s: %s", chat_id, e)

    return {
        "ok": True,
        "context_pack_id": pack_id,
        "compacted_count": len(compactable),
        "summary_text": summary,
    }


def _generate_compaction_summary(
    provider,
    model: str,
    messages: List[Dict[str, Any]],
    max_summary_tokens: int = 384,
) -> str:
    """Generate a summary of messages for compaction."""
    if not provider:
        return _build_fallback_summary(messages)

    try:
        summary_prompt = (
            "Summarize the following conversation in ~220 words. "
            "Preserve key facts, decisions, and artifact references (e.g. @1, @2). "
            "Be concise but complete.\n\n"
        )
        for msg in messages:
            role = msg.get("role", "unknown")
            content = str(msg.get("content", ""))[:500]
            summary_prompt += f"**{role}**: {content}\n\n"

        response = provider.chat(
            messages=[
                {"role": "system", "content": "You are a conversation summarizer."},
                {"role": "user", "content": summary_prompt},
            ],
            model=model,
            max_tokens=max_summary_tokens,
            temperature=0.3,
        )
        return response.content or _build_fallback_summary(messages)
    except Exception:
        return _build_fallback_summary(messages)


def _build_fallback_summary(messages: List[Dict[str, Any]]) -> str:
    """Build a summary without LLM (fallback)."""
    parts = [f"Conversation summary ({len(messages)} messages):"]
    for msg in messages[:8]:
        role = msg.get("role", "")
        content = str(msg.get("content", ""))[:100]
        if content:
            parts.append(f"- [{role}] {content}")
    return "\n".join(parts)


# ── Streaming detection ─────────────────────────────────────────


def _should_stream(provider) -> bool:
    """Check if provider supports streaming."""
    cfg = provider.config
    if cfg.supports_streaming:
        return True
    base_url = (cfg.base_url or "").lower()
    return "localhost:1234" in base_url or "lm-studio" in cfg.id.lower()
