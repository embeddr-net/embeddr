"""ComfyUI workflow execution — submit prompts and retrieve outputs.

Two modes:
1. run_workflow: compiles inputs, submits prompt via queue_prompt, returns immediately.
   The monitor detects completion and calls retrieve_and_create_outputs.
2. retrieve_and_create_outputs: called by monitor on execution_complete.
   Downloads outputs from ComfyUI history and creates embeddr artifacts.
"""
from __future__ import annotations

import asyncio
import io
import json
import logging
import mimetypes
import os
from threading import Thread
from typing import Any, Dict, List, Optional

from .client import AsyncComfyClient
from .services.compiler import ComfyGraphCompiler
from .workflows import (
    build_workflow_input_index,
    detect_payload_format,
    format_workflow_input_help,
    resolve_workflow_input_target,
    visible_latest_workflows,
)

logger = logging.getLogger("embeddr.comfy.execution")

# Pending prompts: prompt_id → {"event": threading.Event, "result": dict|None}
# execute_workflow blocks on event.wait(); monitor's on_complete sets the result and event.
import threading
_pending_prompts: Dict[str, Dict] = {}

# Provenance: prompt_id → {workflow_artifact_id, workflow_name, inputs, user_inputs, execution_id}
# Written by _submit_workflow_async, read by monitor's on_complete callback.
_prompt_provenance: Dict[str, Dict[str, Any]] = {}


def resolve_pending_prompt(prompt_id: str, result: Dict[str, Any]) -> None:
    """Called by monitor on_complete to unblock a waiting execute_workflow."""
    entry = _pending_prompts.get(prompt_id)
    if entry:
        entry["result"] = result
        entry["event"].set()


# ── Async Bridge ────────────────────────────────────────────────

def _run_async(coro):
    """Run async coroutine from sync petal handler context."""
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None

    if loop and loop.is_running():
        import concurrent.futures
        future = concurrent.futures.Future()

        def _runner():
            try:
                future.set_result(asyncio.run(coro))
            except BaseException as exc:
                future.set_exception(exc)

        t = Thread(target=_runner, daemon=True)
        t.start()
        return future.result(timeout=120)

    return asyncio.run(coro)


def _to_dict(obj):
    if isinstance(obj, dict):
        return obj
    return obj.model_dump() if hasattr(obj, "model_dump") else dict(obj)


# ── Output Helpers ──────────────────────────────────────────────

def _extract_output_files(node_output: dict) -> list:
    files = []
    for key in ("images", "gifs", "audio", "videos", "files"):
        items = node_output.get(key)
        if isinstance(items, list):
            for item in items:
                if isinstance(item, dict) and item.get("filename"):
                    files.append(item)
    return files


def _type_for_mime(mime_type: str) -> str:
    if mime_type.startswith("video/"):
        return "video:comfyui"
    if mime_type.startswith("audio/"):
        return "audio:comfyui"
    return "image:comfyui"


def _upload_artifact(ctx, content, filename, mime_type, type_name, metadata):
    try:
        files = {"file": (filename, io.BytesIO(content), mime_type)}
        data = {
            "type_name": type_name,
            "metadata": json.dumps(metadata, default=str),
        }
        resp = ctx.client._http.post("/artifacts/upload", files=files, data=data)
        resp.raise_for_status()
        result = resp.json()
        return {"id": result.get("id"), "type": type_name, "filename": filename}
    except Exception as e:
        logger.warning("Failed to upload artifact %s: %s", filename, e)
        return None


def _resolve_readable_inputs(ctx, workflow_id: str, compiled: dict) -> dict:
    """Map compiled node.port inputs to human-readable labels using the workflow interface."""
    if not workflow_id or not compiled:
        # Fallback: just flatten node.port → value
        flat = {}
        for nid, ports in compiled.items():
            if isinstance(ports, dict):
                for port, val in ports.items():
                    flat[f"{nid}.{port}"] = val
        return flat

    try:
        art = _to_dict(ctx.client.artifacts.get(workflow_id))
        meta = art.get("metadata_json") or {}
        iface = meta.get("interface") or {}
        exposed = iface.get("exposed_inputs") or []

        # Build node.port → label map
        label_map = {}
        for inp in exposed:
            if not isinstance(inp, dict):
                continue
            node = str(inp.get("node", ""))
            port = str(inp.get("port", ""))
            label = inp.get("label") or f"{node}.{port}"
            if node and port:
                label_map[f"{node}.{port}"] = label

        readable = {}
        for nid, ports in compiled.items():
            if isinstance(ports, dict):
                for port, val in ports.items():
                    key = f"{nid}.{port}"
                    label = label_map.get(key, key)
                    readable[label] = val
        return readable
    except Exception:
        # Fallback
        flat = {}
        for nid, ports in compiled.items():
            if isinstance(ports, dict):
                for port, val in ports.items():
                    flat[f"{nid}.{port}"] = val
        return flat


# ── Output Retrieval (called by monitor on completion) ──────────

async def retrieve_and_create_outputs(
    ctx,
    prompt_id: str,
    endpoint_url: str,
    api_key: Optional[str],
    backend_type: str,
    provenance: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Download outputs from ComfyUI history and create embeddr artifacts.

    Called by the monitor's on_complete callback when a prompt finishes.
    """
    client = AsyncComfyClient(url=endpoint_url, api_key=api_key, backend_type=backend_type)
    try:
        # Retry once if history is empty (race with filesystem flush)
        outputs = {}
        for attempt in range(3):
            try:
                history = await client.get_history(prompt_id)
                prompt_data = (history or {}).get(prompt_id) or {}
                outputs = prompt_data.get("outputs") or {}
                if outputs:
                    break
            except Exception as e:
                logger.warning("History fetch failed for %s (attempt %d): %s", prompt_id, attempt + 1, e)
            await asyncio.sleep(1.0)

        if not outputs:
            logger.info("No outputs in history for prompt %s", prompt_id)
            ctx.emit("comfy.retrieval.empty", {
                "prompt_id": prompt_id,
                "endpoint_url": endpoint_url,
            }, "comfyui")
            return []

        created = []
        for node_id, node_output in outputs.items():
            for file_info in _extract_output_files(node_output):
                filename = file_info.get("filename")
                if not filename:
                    continue
                subfolder = file_info.get("subfolder") or ""
                folder_type = file_info.get("type") or "output"
                if folder_type == "temp":
                    continue

                try:
                    content = await client.download_output(filename, subfolder, folder_type)
                except Exception as e:
                    logger.warning("Failed to download %s: %s", filename, e)
                    continue
                if not content:
                    continue

                mime_type, _ = mimetypes.guess_type(filename)
                if not mime_type:
                    mime_type = "image/png" if filename.lower().endswith(".png") else "application/octet-stream"

                art_type = _type_for_mime(mime_type)
                metadata = {
                    "filename": filename,
                    "mime_type": mime_type,
                    "source": "comfyui",
                    "prompt_id": prompt_id,
                    "node_id": node_id,
                    "comfy_meta": file_info,
                    "workflow_artifact_id": provenance.get("workflow_artifact_id"),
                    "workflow_name": provenance.get("workflow_name"),
                }

                art = _upload_artifact(ctx, content, filename, mime_type, art_type, metadata)
                if art:
                    wf_id = provenance.get("workflow_artifact_id")
                    if wf_id and art.get("id"):
                        try:
                            ctx.client.relations.create(
                                source_id=wf_id,
                                target_id=art["id"],
                                relation_type="generates",
                                source_namespace="comfyui",
                            )
                        except Exception:
                            pass

                    # Attach comfyui:generation feature with both compiled inputs
                    # (for rerunning) and human-readable labels (for display).
                    compiled = provenance.get("inputs") or {}

                    # Build readable summary by resolving node.port → label
                    readable = _resolve_readable_inputs(ctx, provenance.get("workflow_artifact_id"), compiled)

                    try:
                        ctx.client.features.attach(
                            artifact_id=art["id"],
                            feature_type="comfyui:generation",
                            name="generation_params",
                            data={
                                "workflow_id": provenance.get("workflow_artifact_id"),
                                "workflow_name": provenance.get("workflow_name"),
                                "execution_id": provenance.get("execution_id"),
                                "prompt_id": prompt_id,
                                "inputs": compiled,
                                "readable_inputs": readable,
                            },
                            producer_plugin="embeddr-comfyui",
                        )
                    except Exception as e:
                        logger.error("Failed to attach generation feature to %s: %s", art.get("id","?"), e)

                    # Emit comfy.artifact_created (NOT artifact.created) so the
                    # reactive renderable updates without re-triggering the pipeline.
                    # The Go server's upload handler already emits artifact.created
                    # for trigger processing.
                    ctx.emit("comfy.artifact_created", {
                        "id": art["id"],
                        "artifact_id": art["id"],
                        "type_name": art_type,
                        "filename": filename,
                        "prompt_id": prompt_id,
                        "source": "comfyui",
                        "workflow_artifact_id": provenance.get("workflow_artifact_id"),
                        "workflow_name": provenance.get("workflow_name"),
                    }, "comfyui")

                    created.append(art)

        artifact_ids = [a["id"] for a in created if a.get("id")]
        logger.info("Retrieved %d artifacts for prompt %s", len(created), prompt_id)

        # Mark the tracked execution as completed
        exec_id = provenance.get("execution_id")
        if exec_id:
            try:
                ctx.client.executions.update_status(exec_id, "completed", outputs={
                    "prompt_id": prompt_id,
                    "artifact_ids": artifact_ids,
                    "artifact_count": len(created),
                })
            except Exception as e:
                logger.debug("Failed to update execution status: %s", e)

        ctx.emit("comfy.retrieval.complete", {
            "prompt_id": prompt_id,
            "execution_id": exec_id,
            "endpoint_url": endpoint_url,
            "artifact_count": len(created),
            "artifact_ids": artifact_ids,
        }, "comfyui")

        return created

    finally:
        await client.close()


# ── Submit Workflow (non-blocking) ──────────────────────────────

async def _submit_workflow_async(
    ctx,
    plugin,
    workflow_id: Optional[str],
    workflow_name: Optional[str],
    user_inputs: Dict[str, Any],
    endpoint_key: str,
    endpoint_strategy: Optional[str],
) -> Dict[str, Any]:
    """Compile inputs, submit prompt to ComfyUI, return immediately."""
    from .config import coerce_config, pick_endpoint
    from .monitor import get_monitor_client_id

    cfg = coerce_config(ctx.config)

    # Resolve workflow artifact
    art = None
    if workflow_id:
        try:
            art = _to_dict(ctx.client.artifacts.get(workflow_id))
        except Exception:
            return {"ok": False, "status": "error", "message": f"Invalid workflow_id: {workflow_id}"}

    if not art and workflow_name:
        requested = str(workflow_name).strip().lower()
        paginated = ctx.client.artifacts.list(type_name="action:comfy.workflow", limit=500)
        items = [_to_dict(a) for a in paginated.items]
        visible = visible_latest_workflows(items)
        for item in visible:
            meta = item.get("metadata_json") or {}
            if str(meta.get("name") or "").strip().lower() == requested:
                art = item
                break

    if not art:
        return {"ok": False, "status": "error", "message": "Workflow not found"}

    meta = art.get("metadata_json") or {}
    payload = meta.get("payload")
    if not payload:
        return {"ok": False, "status": "error", "message": "Workflow has no payload"}

    fmt = detect_payload_format(payload)
    if not fmt:
        return {"ok": False, "status": "error", "message": "Invalid workflow payload format"}

    # Resolve endpoint
    ep_inputs = {"endpoint_key": endpoint_key}
    if endpoint_strategy:
        ep_inputs["endpoint_strategy"] = endpoint_strategy
    endpoint_url, api_key, backend_type = pick_endpoint(cfg, ep_inputs)

    client = AsyncComfyClient(url=endpoint_url, api_key=api_key, backend_type=backend_type)
    try:
        if not await client.is_available():
            return {"ok": False, "status": "error", "message": f"ComfyUI endpoint unavailable: {endpoint_url}"}

        # Convert editor → API format if needed
        if fmt == "editor":
            try:
                object_info = await client.get_object_info()
                from .services.parser import ComfyWorkflowParser
                parser = ComfyWorkflowParser(object_info)
                payload = parser.convert_editor_to_api(payload)
            except Exception as e:
                return {"ok": False, "status": "error", "message": f"Failed to convert editor workflow: {e}"}

        # Resolve user inputs to node.port targets
        iface = meta.get("interface") or {}
        input_index = build_workflow_input_index(iface)

        compiled_inputs: Dict[str, Any] = {}
        invalid_keys: list[str] = []
        ambiguous_inputs: list[dict] = []
        payload_dict = payload if isinstance(payload, dict) else {}

        for input_key, input_val in (user_inputs or {}).items():
            if isinstance(input_val, dict) and input_key in payload_dict:
                compiled_inputs[input_key] = input_val
                continue
            resolved_target, ambiguous = resolve_workflow_input_target(input_key, input_index=input_index)
            if ambiguous:
                ambiguous_inputs.append(ambiguous)
                continue
            if resolved_target:
                node, port = resolved_target["node"], resolved_target["port"]
                if node not in compiled_inputs:
                    compiled_inputs[node] = {}
                compiled_inputs[node][port] = input_val
                continue
            invalid_keys.append(input_key)

        if ambiguous_inputs:
            return {
                "ok": False, "status": "error",
                "message": "Ambiguous input keys: " + "; ".join(
                    f"{i.get('key')} -> " + ", ".join(
                        f"{m.get('label')} ({m.get('node')}.{m.get('port')})" for m in i.get("matches", [])
                    ) for i in ambiguous_inputs
                ) + ". " + format_workflow_input_help(input_index),
            }

        if invalid_keys:
            return {
                "ok": False, "status": "error",
                "message": "Invalid input keys: " + ", ".join(invalid_keys) + ". " + format_workflow_input_help(input_index),
            }

        # Compile
        if compiled_inputs:
            compiler = ComfyGraphCompiler(client)
            payload = await compiler.compile(payload, compiled_inputs)

        # Use the monitor's client_id so ComfyUI sends events to our WebSocket
        client_id = get_monitor_client_id(endpoint_url) or "embeddr-petal"

        # Pre-generate a placeholder so we can register the pending event
        # BEFORE submitting (prevents race with fast monitor completion)

        # Submit prompt
        prompt_id = await client.queue_prompt(payload, client_id=client_id)
        if not prompt_id:
            return {"ok": False, "status": "error", "message": "ComfyUI did not return a prompt_id"}

        logger.info("Queued prompt %s on %s (client_id=%s)", prompt_id, endpoint_url, client_id)

        wf_id = art.get("id") or workflow_id

        # Create a tracked execution so it shows in the debug panel as "running"
        exec_id = None
        try:
            exec_result = ctx.client.executions.create(
                job_type="comfyui.generate",
                plugin_name="embeddr-comfyui",
                inputs={
                    "prompt_id": prompt_id,
                    "workflow_id": wf_id,
                    "workflow_name": meta.get("name"),
                    "endpoint_url": endpoint_url,
                    "user_inputs": user_inputs,
                },
                resource_class="gpu",
            )
            exec_id = exec_result.get("id")
            if exec_id:
                ctx.client.executions.update_status(exec_id, "running")
        except Exception as e:
            logger.debug("Failed to create execution record: %s", e)

        # Record provenance so monitor's on_complete can create artifacts with context
        provenance = {
            "workflow_artifact_id": wf_id,
            "workflow_name": meta.get("name"),
            "inputs": compiled_inputs,
            "user_inputs": user_inputs,
            "execution_id": exec_id,
        }
        _prompt_provenance[prompt_id] = provenance

        ctx.emit("comfy.execution_start", {
            "prompt_id": prompt_id,
            "execution_id": exec_id,
            "workflow_artifact_id": wf_id,
            "workflow_name": meta.get("name"),
            "endpoint_url": endpoint_url,
            "user_inputs": user_inputs,
        }, "comfyui")

        return {
            "ok": True,
            "status": "queued",
            "prompt_id": prompt_id,
            "execution_id": exec_id,
            "endpoint_url": endpoint_url,
            "workflow_id": wf_id,
        }

    finally:
        await client.close()


def execute_workflow(
    ctx,
    plugin,
    workflow_id: Optional[str] = None,
    workflow_name: Optional[str] = None,
    user_inputs: Optional[Dict[str, Any]] = None,
    endpoint_key: str = "",
    endpoint_strategy: Optional[str] = None,
    wait_for_completion: bool = True,
) -> Dict[str, Any]:
    """Submit prompt to ComfyUI and block until completion.

    The monitor's on_complete callback calls resolve_pending_prompt() which
    unblocks this function with the final artifact results.
    """
    # Submit the prompt (async)
    try:
        submit_result = _run_async(
            _submit_workflow_async(
                ctx=ctx, plugin=plugin,
                workflow_id=workflow_id, workflow_name=workflow_name,
                user_inputs=user_inputs or {},
                endpoint_key=endpoint_key, endpoint_strategy=endpoint_strategy,
            )
        )
    except Exception as e:
        logger.error("_submit_workflow_async failed: %s", e, exc_info=True)
        return {"ok": False, "status": "error", "message": str(e)}

    if not submit_result.get("ok"):
        return submit_result

    prompt_id = submit_result.get("prompt_id")
    if not prompt_id or not wait_for_completion:
        return submit_result

    # Register a pending prompt and block until monitor resolves it
    event = threading.Event()
    _pending_prompts[prompt_id] = {"event": event, "result": None}

    timeout = float(os.environ.get("EMBEDDR_COMFY_TIMEOUT_S", "300"))
    logger.warning("[EXEC] BLOCKING on prompt %s (wait=%s, pending=%d)", prompt_id, wait_for_completion, len(_pending_prompts))

    completed = event.wait(timeout=timeout)

    entry = _pending_prompts.pop(prompt_id, {})
    result = entry.get("result")
    logger.warning("[EXEC] UNBLOCKED prompt %s (completed=%s, has_result=%s)", prompt_id, completed, bool(result))

    if not completed:
        return {
            "ok": False,
            "status": "error",
            "message": f"Timeout waiting for ComfyUI completion after {timeout}s",
            "prompt_id": prompt_id,
        }

    if result:
        return result

    return {
        "ok": True,
        "status": "completed",
        "prompt_id": prompt_id,
        "artifact_ids": [],
    }


# ── Cancel ──────────────────────────────────────────────────────

async def _cancel_comfy_runs_async(ctx, plugin, endpoint_key, endpoint_strategy, clear_pending, interrupt_active, prompt_ids):
    from .config import coerce_config, pick_endpoint

    cfg = coerce_config(ctx.config)
    ep_inputs = {"endpoint_key": endpoint_key}
    if endpoint_strategy:
        ep_inputs["endpoint_strategy"] = endpoint_strategy
    endpoint_url, api_key, backend_type = pick_endpoint(cfg, ep_inputs)

    client = AsyncComfyClient(url=endpoint_url, api_key=api_key, backend_type=backend_type)
    try:
        if not await client.is_available():
            return {"ok": False, "status": "error", "message": f"ComfyUI endpoint unavailable: {endpoint_url}"}

        queue_before = await client.get_queue()
        before_counts = _extract_queue_counts(queue_before)
        deleted, cleared, interrupted = 0, False, False

        if prompt_ids:
            delete_result = await client.delete_queue_items(prompt_ids)
            deleted = int(delete_result.get("deleted", 0)) if isinstance(delete_result, dict) else len(prompt_ids)
        if clear_pending:
            await client.clear_queue()
            cleared = True
        if interrupt_active:
            await client.interrupt()
            interrupted = True

        queue_after = await client.get_queue()
        after_counts = _extract_queue_counts(queue_after)

        return {
            "ok": True, "status": "completed", "endpoint_url": endpoint_url,
            "cleared_pending": cleared, "deleted_prompt_ids": deleted,
            "interrupted_active": interrupted, "before": before_counts, "after": after_counts,
        }
    except Exception as exc:
        return {"ok": False, "status": "error", "message": str(exc), "endpoint_url": endpoint_url}
    finally:
        await client.close()


def _extract_queue_counts(queue_data):
    if not isinstance(queue_data, dict):
        return {"running": 0, "pending": 0, "total": 0}
    qr = queue_data.get("queue_running")
    qp = queue_data.get("queue_pending")
    running = len(qr) if isinstance(qr, list) else int(queue_data.get("running", 0))
    pending = len(qp) if isinstance(qp, list) else int(queue_data.get("pending", 0))
    return {"running": max(0, running), "pending": max(0, pending), "total": max(0, running + pending)}


def cancel_comfy_runs(ctx, plugin, endpoint_key="", endpoint_strategy=None, clear_pending=True, interrupt_active=False, prompt_ids=None):
    return _run_async(_cancel_comfy_runs_async(ctx, plugin, endpoint_key, endpoint_strategy, clear_pending, interrupt_active, prompt_ids or []))
