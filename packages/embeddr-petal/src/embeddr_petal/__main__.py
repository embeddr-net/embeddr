"""Embeddr Petal — plugin SDK, runtime, and build tooling.

Usage:
    embeddr-petal serve                          # run petal runtime
    embeddr-petal build                          # build all plugins in workspace
    embeddr-petal build --filter embeddr-http    # build specific plugin
    embeddr-petal inspect plugins/embeddr-http   # inspect a single plugin
    embeddr-petal new my-plugin                  # scaffold a new plugin

Environment variables (for serve):
    EMBEDDR_SERVER_URL    - URL of the Go server (e.g. http://127.0.0.1:8003)
    EMBEDDR_PETAL_HOST    - Host to bind the petal HTTP server (default: 127.0.0.1)
    EMBEDDR_PETAL_PORT    - Port for the petal HTTP server (default: 9100)
    EMBEDDR_PLUGINS_DIR   - Path to plugins directory
    EMBEDDR_PETAL_NAME    - Name for this petal (default: hostname)
    EMBEDDR_PETAL_TAGS    - Comma-separated tags
    EMBEDDR_PETAL_KEY     - API key for authenticating with the server
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from pathlib import Path

def _setup_logging():
    """Configure logging. Uses compact format for cleaner output."""
    # Shorten logger names: embeddr.petal.runtime -> petal.runtime
    class ShortNameFormatter(logging.Formatter):
        def format(self, record):
            record.shortname = record.name.replace("embeddr.", "")
            return super().format(record)

    handler = logging.StreamHandler()
    handler.setFormatter(ShortNameFormatter(
        fmt="%(asctime)s [%(shortname)s] %(message)s",
        datefmt="%H:%M:%S",
    ))
    logging.root.addHandler(handler)
    logging.root.setLevel(logging.INFO)
    # Quiet down noisy loggers
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)

_setup_logging()
logger = logging.getLogger("embeddr.petal")


def cmd_serve(args: argparse.Namespace) -> None:
    """Run the petal runtime server."""
    import uvicorn

    host = args.host or os.environ.get("EMBEDDR_PETAL_HOST", "127.0.0.1")
    port = args.port or int(os.environ.get("EMBEDDR_PETAL_PORT", "9100"))

    server_url = os.environ.get("EMBEDDR_SERVER_URL", "")
    if not server_url:
        logger.error("EMBEDDR_SERVER_URL is required")
        sys.exit(1)

    logger.info("Starting embeddr petal")
    logger.info("  server: %s", server_url)
    logger.info("  listen: %s:%d", host, port)

    uvicorn.run(
        "embeddr_petal.app:create_app",
        factory=True,
        host=host,
        port=port,
        log_level="info",
    )


def cmd_build(args: argparse.Namespace) -> None:
    """Build plugins in the workspace."""
    from embeddr_petal.build import build_workspace, build_plugin
    from embeddr_petal.workspace import _load_plugin_project

    # Single plugin build
    if args.plugin:
        plugin_dir = Path(args.plugin).resolve()
        project = _load_plugin_project(plugin_dir)
        if not project:
            logger.error("Not a valid plugin directory: %s", plugin_dir)
            sys.exit(1)
        out = Path(args.output).resolve() if args.output else plugin_dir / "dist"
        result = build_plugin(
            plugin_dir=project.path,
            output_dir=out,
            pyproject=project.pyproject,
            embeddr_config=project.embeddr_config,
            skip_frontend=args.skip_frontend,
        )
        if result.get("error"):
            logger.error("Build failed: %s", result["error"])
            sys.exit(1)
        print(f"Built {project.name} -> {out}")
        return

    # Workspace build
    workspace_file = _find_workspace(args.workspace)
    if not workspace_file:
        logger.error("No petal.workspace.toml found. Use --workspace to specify.")
        sys.exit(1)

    filters = args.filter or None
    out = Path(args.output).resolve() if args.output else None

    summary = build_workspace(
        workspace_file=workspace_file,
        output_dir=out,
        filters=filters,
        skip_frontend=args.skip_frontend,
    )

    # Print summary
    print(f"\n{'='*50}")
    print(f"  Plugins:          {summary['total']}")
    print(f"  Inspected:        {summary['inspected']}")
    print(f"  Frontend built:   {summary['frontend_built']}")
    print(f"  Frontend skipped: {summary['frontend_skipped']}")
    print(f"  Frontend failed:  {summary['frontend_failed']}")
    print(f"  Assets copied:    {summary['assets_copied']}")
    if summary["errors"]:
        print(f"  Errors:           {len(summary['errors'])}")
        for err in summary["errors"]:
            print(f"    - {err}")
    print(f"{'='*50}")


def cmd_inspect(args: argparse.Namespace) -> None:
    """Inspect a plugin and print its metadata."""
    from embeddr_petal.introspect import introspect_plugin

    plugin_dir = Path(args.plugin_dir).resolve()
    info = introspect_plugin(plugin_dir)

    output = {
        "name": info.name,
        "version": info.version,
        "description": info.description,
        "tags": info.tags,
        "capabilities": info.capabilities,
        "panels": info.panels,
        "pages": info.pages,
        "widgets": info.widgets,
        "docks": info.docks,
        "components": info.components,
        "has_frontend": info.has_frontend,
    }

    if info.errors:
        output["errors"] = info.errors

    print(json.dumps(output, indent=2))


def cmd_new(args: argparse.Namespace) -> None:
    """Scaffold a new plugin."""
    name = args.name
    target = Path(args.output or ".") / name
    if target.exists():
        logger.error("Directory already exists: %s", target)
        sys.exit(1)

    target.mkdir(parents=True)
    (target / "src").mkdir()
    (target / "tests").mkdir()

    safe_name = name.replace("-", "_")

    # pyproject.toml
    (target / "pyproject.toml").write_text(f"""[project]
name = "{name}"
version = "0.1.0"
description = ""
dependencies = ["embeddr-petal"]

[tool.embeddr]
tags = []
author = ""
license = "Apache-2.0"
""")

    # plugin.py
    (target / "plugin.py").write_text(f'''"""Plugin: {name}"""
from embeddr_petal import Plugin, action


class {_to_class_name(name)}(Plugin):
    name = "{name}"
    version = "0.1.0"
    description = ""

    @action("{safe_name}.hello", description="Hello world action")
    def hello(self, ctx, name: str = "world") -> dict:
        return {{"message": f"Hello, {{name}}!"}}
''')

    # tests
    (target / "tests" / "__init__.py").write_text("")
    (target / "tests" / "test_plugin.py").write_text(f'''"""Tests for {name}."""


def test_hello():
    from plugin import {_to_class_name(name)}

    plugin = {_to_class_name(name)}()
    caps = plugin.capabilities()
    assert len(caps) == 1
    assert caps[0].id == "{safe_name}.hello"
''')

    print(f"Created plugin: {target}")
    print(f"  plugin.py        — your plugin code")
    print(f"  pyproject.toml   — package config")
    print(f"  tests/           — test directory")
    print(f"\nNext steps:")
    print(f"  cd {target}")
    print(f"  embeddr-petal inspect .")


def _to_class_name(name: str) -> str:
    """Convert 'embeddr-stocks' to 'EmbeddrStocksPlugin'."""
    parts = name.replace("_", "-").split("-")
    return "".join(p.capitalize() for p in parts) + "Plugin"


def _find_workspace(explicit: str | None) -> Path | None:
    """Find petal.workspace.toml, searching up from cwd."""
    if explicit:
        p = Path(explicit)
        return p if p.exists() else None

    current = Path.cwd()
    for _ in range(10):
        candidate = current / "petal.workspace.toml"
        if candidate.exists():
            return candidate
        parent = current.parent
        if parent == current:
            break
        current = parent
    return None


def main():
    parser = argparse.ArgumentParser(
        prog="embeddr-petal",
        description="Embeddr Petal — plugin SDK, runtime, and build tooling",
    )
    subparsers = parser.add_subparsers(dest="command")

    # serve
    serve_p = subparsers.add_parser("serve", help="Run the petal runtime")
    serve_p.add_argument("--host", default=None)
    serve_p.add_argument("--port", type=int, default=None)

    # build
    build_p = subparsers.add_parser("build", help="Build plugins")
    build_p.add_argument("--workspace", "-w", default=None, help="Path to petal.workspace.toml")
    build_p.add_argument("--plugin", "-p", default=None, help="Build a single plugin directory")
    build_p.add_argument("--output", "-o", default=None, help="Output directory")
    build_p.add_argument("--filter", "-f", action="append", help="Only build these plugin names")
    build_p.add_argument("--skip-frontend", action="store_true", help="Skip frontend builds")

    # inspect
    inspect_p = subparsers.add_parser("inspect", help="Inspect a plugin")
    inspect_p.add_argument("plugin_dir", help="Plugin directory to inspect")

    # new
    new_p = subparsers.add_parser("new", help="Scaffold a new plugin")
    new_p.add_argument("name", help="Plugin name (e.g. embeddr-stocks)")
    new_p.add_argument("--output", "-o", default=None, help="Parent directory for new plugin")

    args = parser.parse_args()

    if args.command == "serve":
        cmd_serve(args)
    elif args.command == "build":
        cmd_build(args)
    elif args.command == "inspect":
        cmd_inspect(args)
    elif args.command == "new":
        cmd_new(args)
    else:
        # Default: serve (backward compat)
        parser.print_help()


if __name__ == "__main__":
    main()
