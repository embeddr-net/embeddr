"""Build CLI — introspect plugins, build frontends, generate registry manifests.

Usage:
    embeddr-petal build                          # build all plugins in workspace
    embeddr-petal build --filter embeddr-http    # build specific plugin
    embeddr-petal build --plugin ./plugins/embeddr-http  # build single plugin dir
"""
from __future__ import annotations

import json
import logging
import os
import re as re_mod
import shutil
import subprocess
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("embeddr.petal.build")

# Vite config template shipped with the SDK
BUILD_TOOLS_DIR = Path(__file__).parent / "build-tools"


def build_workspace(
    workspace_file: Path,
    output_dir: Optional[Path] = None,
    filters: Optional[list[str]] = None,
    skip_frontend: bool = False,
) -> dict[str, Any]:
    """Build all plugins in a workspace.

    Returns a summary dict with counts of built/failed/skipped plugins.
    """
    from embeddr_petal._build.workspace import load_workspace

    ws = load_workspace(workspace_file)
    ws.discover()

    out = output_dir or ws.output
    out.mkdir(parents=True, exist_ok=True)

    summary = {
        "total": 0,
        "inspected": 0,
        "frontend_built": 0,
        "frontend_skipped": 0,
        "frontend_failed": 0,
        "assets_copied": 0,
        "errors": [],
    }

    registry_index: list[dict[str, Any]] = []
    theme_index: list[dict[str, Any]] = []

    for project in ws.plugins:
        if filters and project.name not in filters:
            continue

        summary["total"] += 1
        logger.info("Building %s v%s", project.name, project.version)

        plugin_type = project.embeddr_config.get("type", "plugin")

        if plugin_type == "theme":
            # Theme packs — no Python introspection, just read tokens + CSS
            result = build_theme(
                plugin_dir=project.path,
                output_dir=out / project.name,
                pyproject=project.pyproject,
                embeddr_config=project.embeddr_config,
            )
            if result.get("error"):
                summary["errors"].append(f"{project.name}: {result['error']}")
            else:
                summary["inspected"] += 1
            # Theme packs go in a separate themes index
            theme_pack_path = out / project.name / "theme.json"
            if theme_pack_path.exists():
                theme_data = json.loads(theme_pack_path.read_text())
                theme_index.append(theme_data)
        else:
            # Regular plugin or effect — full introspection + frontend build
            result = build_plugin(
                plugin_dir=project.path,
                output_dir=out / project.name,
                pyproject=project.pyproject,
                embeddr_config=project.embeddr_config,
                skip_frontend=skip_frontend,
            )

            if result.get("error"):
                summary["errors"].append(f"{project.name}: {result['error']}")
            else:
                summary["inspected"] += 1

            if result.get("frontend_built"):
                summary["frontend_built"] += 1
            elif result.get("frontend_skipped"):
                summary["frontend_skipped"] += 1
            elif result.get("frontend_failed"):
                summary["frontend_failed"] += 1

            if result.get("assets_copied"):
                summary["assets_copied"] += 1

            # Generate registry entry
            if result.get("introspection"):
                registry_item = _build_plugin_manifest(
                    project.path, result["introspection"],
                    project.pyproject, project.embeddr_config,
                )
                registry_index.append(registry_item)

                # Write individual plugin registry JSON
                registry_dir = out / "registry" / "plugins"
                registry_dir.mkdir(parents=True, exist_ok=True)
                _write_json(registry_dir / f"{project.name}.json", registry_item)

    # Write master plugin index
    if registry_index:
        registry_dir = out / "registry"
        registry_dir.mkdir(parents=True, exist_ok=True)
        _write_json(registry_dir / "index.json", {"plugins": registry_index})

    # Write theme pack index
    if theme_index:
        themes_dir = out / "themes"
        themes_dir.mkdir(parents=True, exist_ok=True)
        _write_json(themes_dir / "index.json", {"packs": theme_index})

    logger.info(
        "Build complete: %d plugins, %d inspected, %d frontend built, %d errors",
        summary["total"], summary["inspected"],
        summary["frontend_built"], len(summary["errors"]),
    )
    return summary


def build_plugin(
    plugin_dir: Path,
    output_dir: Path,
    pyproject: Optional[dict[str, Any]] = None,
    embeddr_config: Optional[dict[str, Any]] = None,
    skip_frontend: bool = False,
) -> dict[str, Any]:
    """Build a single plugin.

    Returns a result dict with build status and introspection data.
    """
    from embeddr_petal._build.introspect import introspect_plugin

    result: dict[str, Any] = {
        "frontend_built": False,
        "frontend_skipped": False,
        "frontend_failed": False,
        "assets_copied": False,
        "error": None,
        "introspection": None,
    }

    # 1. Introspect
    info = introspect_plugin(plugin_dir)
    if info.errors:
        for err in info.errors:
            logger.error("  introspect error: %s", err)
        result["error"] = "; ".join(info.errors)
        # Continue anyway — we can still copy files

    result["introspection"] = info

    output_dir.mkdir(parents=True, exist_ok=True)

    # 2. Build frontend FIRST — Vite clears output_dir (emptyOutDir: true) and
    #    writes the UMD bundle. Anything copied before this would be wiped.
    fe_config = (embeddr_config or {}).get("frontend", {})
    fe_entry = fe_config.get("entry")
    if not fe_entry:
        # Convention check
        for candidate in ["ui/index.tsx", "ui/index.ts"]:
            if (plugin_dir / candidate).exists():
                fe_entry = candidate
                break

    if fe_entry and not skip_frontend:
        fe_path = plugin_dir / fe_entry
        if fe_path.exists():
            ok = _build_frontend(
                plugin_dir=plugin_dir,
                entry=fe_path,
                output_dir=output_dir,
                plugin_name=info.name or plugin_dir.name,
                fe_config=fe_config,
            )
            if ok:
                result["frontend_built"] = True
                # CSS build is independent of vite: Tailwind v4 + Vite lib
                # mode does not scan source files, so we run the CLI against
                # the plugin's CSS entry as a separate step. Output goes
                # next to index.umd.js so the host can load both.
                _build_frontend_css(
                    plugin_dir=plugin_dir,
                    fe_path=fe_path,
                    output_dir=output_dir,
                    fe_config=fe_config,
                )
            else:
                result["frontend_failed"] = True
        else:
            logger.warning("  frontend entry not found: %s", fe_path)
            result["frontend_skipped"] = True
    else:
        result["frontend_skipped"] = True

    # 3. Copy Python backend AFTER frontend so it survives Vite's emptyOutDir.
    _copy_python_files(plugin_dir, output_dir)

    # 4. Copy assets
    assets_dir = plugin_dir / "assets"
    if assets_dir.exists():
        _copy_assets(assets_dir, output_dir / "assets")
        result["assets_copied"] = True

    # 5. Write plugin manifest (the build artifact)
    manifest = _build_plugin_manifest(
        plugin_dir, info, pyproject or {}, embeddr_config or {},
        output_dir=output_dir,
    )
    _write_json(output_dir / "plugin.json", manifest)

    logger.info("  -> %s built to %s", info.name, output_dir)
    return result


def _build_frontend(
    plugin_dir: Path,
    entry: Path,
    output_dir: Path,
    plugin_name: str,
    fe_config: dict[str, Any],
) -> bool:
    """Build frontend using Vite with the SDK's template config."""
    vite_config = BUILD_TOOLS_DIR / "vite.plugin.config.ts"
    if not vite_config.exists():
        logger.error("Vite config template not found at %s", vite_config)
        return False

    # Check for pnpm
    if not shutil.which("pnpm"):
        logger.error("pnpm not found — required for frontend builds")
        return False

    # Must match zen-shell's getPluginGlobalName(): pluginId.replace(/[^a-zA-Z0-9]/g, "_") + "Plugin"
    default_global = re_mod.sub(r"[^a-zA-Z0-9]", "_", plugin_name) + "Plugin"
    global_name = fe_config.get("globalName", default_global)
    fmt = fe_config.get("format", "umd")
    defines = fe_config.get("define", {})
    defines.setdefault("__EMBEDDR_PLUGIN__", json.dumps(plugin_name))
    defines.setdefault("process.env.NODE_ENV", '"production"')

    # Per-plugin externals and globals for the Vite/Rollup build.
    # Plugins can declare these in [tool.embeddr.frontend] to externalize
    # dependencies that are provided at runtime, or to bundle their own.
    externals = fe_config.get("externals", [])
    globals_map = fe_config.get("globals", {})

    env = os.environ.copy()
    env["VITE_PLUGIN_ENTRY"] = str(entry)
    # Bundle goes into <output_dir>/dist/ — matches the manifest URL
    # /plugins/<name>/dist/index.umd.js and zen.py's documented convention.
    # Vite's emptyOutDir clears only this dist/ subdir, leaving plugin.py
    # and other python files in output_dir untouched.
    env["VITE_PLUGIN_OUT"] = str(output_dir / "dist")
    env["VITE_PLUGIN_NAME"] = global_name
    env["VITE_PLUGIN_FORMAT"] = fmt
    env["VITE_PLUGIN_ROOT"] = str(plugin_dir)
    env["VITE_PLUGIN_DEFINE_JSON"] = json.dumps(defines)
    env["VITE_PLUGIN_BUNDLE_BASE"] = "index"
    env["VITE_PLUGIN_EXTERNALS_JSON"] = json.dumps(externals)
    env["VITE_PLUGIN_GLOBALS_JSON"] = json.dumps(globals_map)

    # Auto-install plugin-local JS dependencies if package.json exists
    # but node_modules is missing. This lets plugins declare their own
    # npm dependencies (e.g., hls.js) that get bundled into the UMD.
    # Uses npm (not pnpm) because pnpm hoists deps to the workspace root
    # when run inside a monorepo, which defeats plugin-local resolution.
    plugin_pkg = plugin_dir / "package.json"
    plugin_node_modules = plugin_dir / "node_modules"
    if plugin_pkg.exists() and not plugin_node_modules.exists():
        logger.info("  installing plugin JS dependencies: %s", plugin_dir.name)
        install_proc = subprocess.run(
            ["npm", "install", "--no-audit", "--no-fund"],
            cwd=str(plugin_dir),
            capture_output=True,
            text=True,
        )
        if install_proc.returncode != 0:
            logger.error("  npm install failed: %s", (install_proc.stderr or "")[:500])
            return False

    # Use plugin's own node_modules if available, otherwise workspace
    build_root = plugin_dir
    if not (plugin_dir / "node_modules").exists():
        # Walk up to find a node_modules (monorepo root)
        build_root = _find_node_root(plugin_dir) or plugin_dir

    logger.info("  building frontend: %s -> %s", entry.name, output_dir)
    proc = subprocess.run(
        ["pnpm", "vite", "build", "--config", str(vite_config)],
        cwd=str(build_root),
        env=env,
        capture_output=True,
        text=True,
    )

    if proc.returncode != 0:
        logger.error("  frontend build failed (%d)", proc.returncode)
        if proc.stderr:
            logger.error("  %s", proc.stderr[:500])
        return False

    return True


def _build_frontend_css(
    plugin_dir: Path,
    fe_path: Path,
    output_dir: Path,
    fe_config: dict[str, Any],
) -> bool:
    """Run Tailwind CLI on the plugin's CSS entry, writing dist/style.css.

    Convention: alongside the JS entry, look for ``styles.css`` in the
    same directory (e.g., ``ui/styles.css`` next to ``ui/index.tsx``).
    Plugins can override this via ``[tool.embeddr.frontend].css``.

    The Tailwind v4 CLI scans files referenced by ``@source`` directives
    in the CSS entry — it does not depend on Vite's module graph (which
    is why this works where ``@tailwindcss/vite`` does not in lib mode).

    No-op (returns False) if no CSS entry exists. That's a normal case
    for plugins that don't ship UI styles.
    """
    css_rel = fe_config.get("css")
    if css_rel:
        css_input = plugin_dir / css_rel
    else:
        # Convention: <entry-dir>/styles.css next to the JS entry.
        css_input = fe_path.parent / "styles.css"

    if not css_input.exists():
        return False

    css_output = output_dir / "dist" / "style.css"
    css_output.parent.mkdir(parents=True, exist_ok=True)

    # Resolve a node_modules root that has @tailwindcss/cli available. The
    # CLI is declared in the workspace root devDependencies; pnpm hoists
    # it there, so we run from build_root.
    build_root = plugin_dir if (plugin_dir / "node_modules").exists() else (
        _find_node_root(plugin_dir) or plugin_dir
    )

    logger.info("  building plugin CSS: %s -> %s", css_input.name, css_output)
    proc = subprocess.run(
        [
            "pnpm", "exec", "tailwindcss",
            "-i", str(css_input),
            "-o", str(css_output),
            "--minify",
        ],
        cwd=str(build_root),
        capture_output=True,
        text=True,
    )

    if proc.returncode != 0:
        logger.error("  plugin CSS build failed (%d)", proc.returncode)
        if proc.stderr:
            logger.error("  %s", proc.stderr[:500])
        # Don't tear down the whole build for a CSS failure — the JS bundle
        # is still useful, just unstyled. Caller logs and continues.
        return False

    return True


def _find_node_root(start: Path) -> Optional[Path]:
    """Walk up from start to find a directory with node_modules."""
    current = start
    for _ in range(10):
        if (current / "node_modules").exists():
            return current
        parent = current.parent
        if parent == current:
            break
        current = parent
    return None


def _copy_python_files(src: Path, dest: Path) -> None:
    """Copy Python source files, preserving directory structure."""
    skip_dirs = {"__pycache__", ".venv", "node_modules", "dist", "build", ".git", "tests"}
    for root, dirs, files in os.walk(src):
        dirs[:] = [d for d in dirs if d not in skip_dirs]
        rel_root = Path(root).relative_to(src)
        for name in files:
            if not name.endswith(".py"):
                continue
            src_path = Path(root) / name
            dest_path = dest / rel_root / name
            dest_path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_path, dest_path)


def _copy_assets(src: Path, dest: Path) -> None:
    """Copy asset files."""
    extensions = {".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".gif"}
    dest.mkdir(parents=True, exist_ok=True)
    for item in src.rglob("*"):
        if item.is_file() and item.suffix.lower() in extensions:
            rel = item.relative_to(src)
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, target)


def _build_plugin_manifest(
    plugin_dir: Path,
    info: Any,
    pyproject: dict[str, Any],
    embeddr_config: dict[str, Any],
    output_dir: Optional[Path] = None,
) -> dict[str, Any]:
    """Build the plugin.json manifest (build artifact for registry)."""
    def _asset_ref(value: Any) -> Optional[str]:
        if not value:
            return None
        ref = str(value).strip().lstrip("./")
        if ref.startswith("assets/"):
            ref = ref[len("assets/"):]
        return ref or None

    project = pyproject.get("project", {})
    registry = embeddr_config.get("registry", {})

    manifest: dict[str, Any] = {
        "id": info.name,
        "name": registry.get("display_name") or embeddr_config.get("display_name") or info.name,
        "description": info.description or project.get("description", ""),
        "version": info.version,
        "author": embeddr_config.get("author") or registry.get("author", ""),
        "author_url": registry.get("author_url", ""),
        "license": embeddr_config.get("license") or registry.get("license", ""),
        "tags": info.tags or embeddr_config.get("tags", []),
        "capabilities": info.capabilities,
        "panels": info.panels,
        "pages": info.pages,
        "widgets": info.widgets,
        "docks": info.docks,
        "frontend_components": info.components,
        "renderables": info.renderables,
        "has_frontend": info.has_frontend,
    }

    # Asset URLs (relative to plugin directory in registry)
    logo = _asset_ref(registry.get("logo") or embeddr_config.get("logo"))
    if logo:
        manifest["logo_url"] = f"/plugins/{info.name}/assets/{logo}"

    banner = _asset_ref(registry.get("banner"))
    if banner:
        manifest["banner_url"] = f"/plugins/{info.name}/assets/{banner}"

    screenshots = [_asset_ref(s) for s in registry.get("screenshots", [])]
    screenshots = [s for s in screenshots if s]
    if screenshots:
        manifest["screenshots"] = [
            f"/plugins/{info.name}/assets/{s}" for s in screenshots
        ]

    # Frontend bundle URL
    if info.has_frontend:
        manifest["url"] = f"/plugins/{info.name}/dist/index.umd.js"
        # Plugin-shipped CSS: vite emits dist/style.css when the entry
        # imports a CSS file processed by @tailwindcss/vite. Host loads it
        # via ensureStylesheet at plugin load time, isolating plugin
        # styles from host source.
        if output_dir and (output_dir / "dist" / "style.css").exists():
            manifest["css_url"] = f"/plugins/{info.name}/dist/style.css"

    return manifest


def build_theme(
    plugin_dir: Path,
    output_dir: Path,
    pyproject: Optional[dict[str, Any]] = None,
    embeddr_config: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Build a theme pack — reads theme.json + theme.css, generates ThemePack JSON."""
    config = embeddr_config or {}
    project = (pyproject or {}).get("project", {})
    theme_config = config.get("theme", {})

    name = project.get("name", plugin_dir.name)
    version = project.get("version", "0.0.0")
    display_name = config.get("display_name", name)

    result: dict[str, Any] = {"error": None}

    # Read tokens from theme.json
    tokens_file = theme_config.get("tokens", "theme.json")
    tokens_path = plugin_dir / tokens_file
    tokens = {}
    if tokens_path.exists():
        try:
            tokens = json.loads(tokens_path.read_text(encoding="utf-8"))
        except Exception as e:
            result["error"] = f"Failed to read {tokens_file}: {e}"
            return result
    else:
        logger.warning("  no %s found in %s", tokens_file, plugin_dir)

    # Read optional CSS
    css_content = None
    css_file = theme_config.get("css")
    if css_file:
        css_path = plugin_dir / css_file
        if css_path.exists():
            css_content = css_path.read_text(encoding="utf-8")

    # Build ThemePack JSON (matches frontend's ThemePack type)
    modes = theme_config.get("modes", list(tokens.keys()))
    theme_pack: dict[str, Any] = {
        "id": name,
        "name": display_name,
        "version": version,
        "author": config.get("author", ""),
        "description": project.get("description", ""),
        "modes": modes,
        "tokens": tokens,
    }
    if css_content:
        theme_pack["css"] = css_content

    # Asset URLs
    icon = theme_config.get("icon")
    if icon:
        theme_pack["iconUrl"] = f"/plugins/{name}/{icon}"
    banner = theme_config.get("banner")
    if banner:
        theme_pack["bannerUrl"] = f"/plugins/{name}/{banner}"

    # Write output
    output_dir.mkdir(parents=True, exist_ok=True)
    _write_json(output_dir / "theme.json", theme_pack)

    # Copy assets
    assets_dir = plugin_dir / "assets"
    if assets_dir.exists():
        _copy_assets(assets_dir, output_dir / "assets")

    logger.info("  -> theme %s built (%s modes: %s)", name, len(modes), modes)
    return result


def _write_json(path: Path, data: Any) -> None:
    """Write JSON to a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
