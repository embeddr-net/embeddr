"""Petal FastAPI app — HTTP execution endpoint + WebSocket connection to server.

The petal app:
1. Loads plugins via the runtime
2. Connects to the Go server (WebSocket)
3. Reports capabilities
4. Serves POST /execute for job dispatch
5. Serves GET /health and GET /manifest for introspection
"""
from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import FileResponse
from starlette.responses import Response

from embeddr_petal.client import PetalClient, PetalConfig
from embeddr_petal.deps import install_plugin_deps
from embeddr_petal.runtime import PetalRuntime

logger = logging.getLogger("embeddr.petal.app")


@asynccontextmanager
async def petal_lifespan(app: FastAPI):
    server_url = os.environ.get("EMBEDDR_SERVER_URL", "")
    plugins_dir = os.environ.get("EMBEDDR_PLUGINS_DIR", "")
    api_key = os.environ.get("EMBEDDR_PETAL_KEY", "")

    # Initialize runtime
    runtime = PetalRuntime(
        server_url=server_url,
        api_key=api_key or None,
        plugins_dir=plugins_dir or None,
    )
    runtime.discover_and_load()

    app.state.runtime = runtime

    # Build petal config
    config = PetalConfig.from_env()

    # Job handler that routes to the runtime
    async def _job_handler(job_id: str, data: dict, report_progress):
        capability = data.get("capability") or data.get("job_type", "")
        inputs = data.get("inputs") or data.get("input", {})
        await report_progress(job_id, 0.1, "executing")
        # Run in thread pool (plugins are sync)
        import functools
        result = await asyncio.get_event_loop().run_in_executor(
            None, functools.partial(runtime.execute, capability, inputs),
        )
        await report_progress(job_id, 1.0, "complete")
        return result

    # Create and configure petal client
    client = PetalClient(config=config, job_handler=_job_handler)

    # Wire event bus BEFORE initialize() so on_startup plugins can emit
    runtime.event_bus.set_petal_client(client)
    runtime.event_bus.set_loop(asyncio.get_event_loop())

    # Start WebSocket connection in background (before initialize so ws is up)
    client_task = asyncio.create_task(client.start())
    # Give the WebSocket a moment to connect before plugins start
    await asyncio.sleep(0.5)

    # NOW initialize plugins (calls on_load + on_startup with working bus)
    runtime.initialize()

    cap_ids = [c.id for c in runtime.capabilities]
    plugin_names = [p.name for p in runtime.plugins]
    def _type_def_with_plugin(td):
        d = td.model_dump(exclude_defaults=True)
        plugin_name = getattr(td, "_plugin_name", None)
        if plugin_name:
            d["registered_by"] = plugin_name
        return d
    type_defs = [_type_def_with_plugin(td) for td in runtime.type_defs]
    client.state.capabilities = cap_ids
    client.state.plugins = plugin_names
    client.state.plugin_health = runtime.get_health_summary()
    client.state.type_defs = type_defs
    client.state.config_schemas = runtime.config_schemas
    client.state.service_declarations = runtime.service_declarations
    client.state.trigger_rules = runtime.trigger_rules
    client.state.chain_rules = runtime.chain_rules

    app.state.petal_client = client

    # Re-send registration now that capabilities are known
    asyncio.create_task(client._send_registration())

    # Let plugins mount routes/sub-apps on the petal's FastAPI instance.
    # This is how transports (MCP, GraphQL, etc.) register their endpoints
    # without the petal knowing about specific protocols.
    for plugin in runtime.plugins:
        mount_fn = getattr(plugin, "mount", None)
        if mount_fn:
            try:
                mount_fn(app)
            except Exception as e:
                logger.error("Plugin %s mount failed: %s", plugin.name, e, exc_info=True)

    # After petal registration, notify plugins that need server access
    # (e.g., transports discovering capabilities to expose)
    async def _post_registration():
        for _ in range(50):  # up to 5s
            if client.state.registered:
                break
            await asyncio.sleep(0.1)
        for plugin in runtime.plugins:
            hook = getattr(plugin, "on_petal_registered", None)
            if hook:
                try:
                    hook()
                except Exception as e:
                    logger.error("Plugin %s on_petal_registered failed: %s", plugin.name, e)

    asyncio.create_task(_post_registration())

    logger.info(
        "Petal ready — %d plugins, %d capabilities",
        len(runtime.plugins), len(runtime.capabilities),
    )

    try:
        yield
    finally:
        await client.stop()
        client_task.cancel()
        try:
            await client_task
        except asyncio.CancelledError:
            pass
        runtime.shutdown()
        logger.info("Petal shutdown complete")


def create_app() -> FastAPI:
    app = FastAPI(
        title="Embeddr Petal",
        lifespan=petal_lifespan,
        docs_url=None,
        redoc_url=None,
    )

    @app.get("/health")
    async def health():
        client: PetalClient = app.state.petal_client
        runtime: PetalRuntime = app.state.runtime
        return {
            "status": "healthy" if client.state.connected else "disconnected",
            "petal_name": client.config.petal_name,
            "petal_id": client.state.petal_id,
            "connected": client.state.connected,
            "registered": client.state.registered,
            "plugins": [p.name for p in runtime.plugins],
            "plugin_health": runtime.get_health_summary(),
            "capabilities": [c.id for c in runtime.capabilities],
            "active_jobs": len(client.state.active_jobs),
        }

    @app.get("/manifest")
    async def manifest():
        runtime: PetalRuntime = app.state.runtime
        host = os.environ.get("EMBEDDR_PETAL_HOST", "127.0.0.1")
        port = os.environ.get("EMBEDDR_PETAL_PORT", "9100")
        base_url = f"http://{host}:{port}"
        return runtime.get_manifest(base_url)

    @app.get("/themes")
    async def list_themes():
        """Return theme packs from theme-type plugins."""
        runtime: PetalRuntime = app.state.runtime
        packs = []
        if runtime.plugins_dir:
            from pathlib import Path
            import json as jsonlib
            import tomllib
            # Collect candidate dirs: flat and one-level nested
            root = Path(runtime.plugins_dir)
            candidates = []
            for entry in sorted(root.iterdir()):
                if not entry.is_dir():
                    continue
                if (entry / "theme.json").exists():
                    candidates.append(entry)
                else:
                    for sub in sorted(entry.iterdir()):
                        if sub.is_dir() and (sub / "theme.json").exists():
                            candidates.append(sub)
            for d in candidates:
                theme_json = d / "theme.json"
                pyproject = d / "pyproject.toml"
                if theme_json.exists() and pyproject.exists():
                    try:
                        with open(pyproject, "rb") as f:
                            pp = tomllib.load(f)
                        ec = pp.get("tool", {}).get("embeddr", {})
                        if ec.get("type") != "theme":
                            continue
                        proj = pp.get("project", {})
                        tc = ec.get("theme", {})
                        tokens = jsonlib.loads(theme_json.read_text())

                        pack = {
                            "id": proj.get("name", d.name),
                            "name": ec.get("display_name", d.name),
                            "version": proj.get("version", "0.0.0"),
                            "author": ec.get("author", ""),
                            "description": proj.get("description", ""),
                            "modes": tc.get("modes", list(tokens.keys())),
                            "tokens": tokens,
                        }
                        icon = tc.get("icon")
                        if icon:
                            pack["iconUrl"] = f"/plugins/{d.name}/{icon}"
                        css_file = tc.get("css")
                        if css_file and (d / css_file).exists():
                            pack["css"] = (d / css_file).read_text()
                        packs.append(pack)
                    except Exception:
                        pass
        return {"packs": packs}

    @app.get("/plugins")
    async def list_plugins():
        """Return plugin manifests in the shape zen-shell expects."""
        runtime: PetalRuntime = app.state.runtime
        host = os.environ.get("EMBEDDR_PETAL_HOST", "127.0.0.1")
        port = os.environ.get("EMBEDDR_PETAL_PORT", "9100")
        base_url = f"http://{host}:{port}"
        return [p.manifest(base_url) for p in runtime.plugins]

    @app.get("/plugins/{plugin_name}/{path:path}")
    async def serve_plugin_file(plugin_name: str, path: str):
        """Serve static files from a plugin or theme directory."""
        from pathlib import Path as P

        runtime: PetalRuntime = app.state.runtime

        # Try loaded plugins first
        base_dir = runtime.get_plugin_dir(plugin_name)

        # Fall back to any directory in plugins_dir matching the name (flat or nested)
        if base_dir is None and runtime.plugins_dir:
            root = P(runtime.plugins_dir)
            # Check flat first, then one level nested (e.g. themes/embeddr-dark)
            for candidate in [root / plugin_name, *root.glob(f"*/{plugin_name}")]:
                if candidate.is_dir():
                    base_dir = candidate
                    break

        if base_dir is None:
            return Response(status_code=404, content="Plugin not found")

        file_path = base_dir / path
        if not file_path.exists() or not file_path.is_file():
            return Response(status_code=404, content="File not found")

        suffix = file_path.suffix.lower()
        content_types = {
            ".js": "application/javascript",
            ".css": "text/css",
            ".json": "application/json",
            ".map": "application/json",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".ico": "image/x-icon",
            ".webp": "image/webp",
        }
        return FileResponse(
            str(file_path),
            media_type=content_types.get(suffix, "application/octet-stream"),
        )

    @app.post("/execute")
    async def execute(payload: dict):
        """Execute a capability. Runs in a thread pool to avoid blocking the
        event loop — critical for plugins that call back into the server
        (e.g. stocks calling http.fetch_text via lotus.invoke)."""
        import functools

        runtime: PetalRuntime = app.state.runtime
        capability = payload.get("capability") or payload.get("job_type", "")
        inputs = payload.get("inputs") or payload.get("input", {})
        try:
            loop = asyncio.get_event_loop()
            result = await loop.run_in_executor(
                None, functools.partial(runtime.execute, capability, inputs),
            )
            return {"status": "completed", "outputs": result}
        except Exception as e:
            logger.error("Execution failed: %s", e, exc_info=True)
            return {"status": "error", "error": str(e)}

    @app.post("/admin/plugins/{plugin_name}/install-deps")
    async def install_plugin_deps_endpoint(plugin_name: str, payload: dict | None = None):
        """Install or update a plugin's Python dependencies.

        Reads the plugin's pyproject.toml and installs `[project].dependencies`
        into the current petal venv via `uv pip install -e <plugin_dir>` (or
        pip fallback). After install, re-runs the plugin's health check so the
        caller can see whether missing_deps are now satisfied.

        Body (optional):
            {"upgrade": true}  # pass --upgrade to resolve newer versions
        """
        runtime: PetalRuntime = app.state.runtime
        plugin_dir = runtime.get_plugin_dir(plugin_name)
        if plugin_dir is None:
            return Response(
                status_code=404,
                content=f'{{"ok":false,"error":"plugin not found: {plugin_name}"}}',
                media_type="application/json",
            )

        upgrade = bool((payload or {}).get("upgrade", False))
        result = await install_plugin_deps(plugin_dir, upgrade=upgrade)

        # Invalidate Python's import finder caches so freshly-installed packages
        # are discoverable. Without this, importlib.util.find_spec() keeps
        # returning None for packages that weren't present at startup.
        import importlib
        importlib.invalidate_caches()

        # Re-run health for this plugin (best-effort — plugin may not be loaded
        # if the initial import failed; fall back to reporting install result only)
        health_after = None
        for plugin in runtime.plugins:
            if plugin.name == plugin_name:
                try:
                    new_health = plugin.check_health()
                    runtime.plugin_health[plugin_name] = new_health
                    health_after = new_health.model_dump()
                except Exception as e:
                    logger.error("post-install health check failed: %s", e)
                break

        # Push the refreshed health to the server so /api/v1/petals reflects
        # the new state without waiting for the next heartbeat/register cycle.
        try:
            client = app.state.petal_client
            client.state.plugin_health = runtime.get_health_summary()
            await client._send_registration()
        except Exception as e:
            logger.warning("failed to push updated health to server: %s", e)

        return {
            "ok": result.ok,
            "plugin": plugin_name,
            "install": result.to_dict(),
            "health": health_after,
        }

    @app.get("/")
    async def root():
        return {"mode": "petal", "message": "Embeddr Petal. Use /health for status."}

    return app
