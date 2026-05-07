"""Workspace configuration — discovers and manages petal plugin projects.

A workspace is a directory containing a petal.workspace.toml that defines
which plugin directories to scan and where build output goes.
"""
from __future__ import annotations

import json
import logging
import tomllib
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("embeddr.petal.workspace")


@dataclass
class PluginProject:
    """A discovered plugin project with its parsed config."""
    name: str
    version: str
    path: Path
    pyproject: dict[str, Any]
    embeddr_config: dict[str, Any]

    @property
    def display_name(self) -> str:
        return self.embeddr_config.get("display_name", self.name)

    @property
    def frontend_entry(self) -> Optional[Path]:
        fe = self.embeddr_config.get("frontend", {})
        entry = fe.get("entry")
        if entry:
            p = self.path / entry
            return p if p.exists() else None
        # Convention: ui/index.tsx
        for candidate in ["ui/index.tsx", "ui/index.ts"]:
            p = self.path / candidate
            if p.exists():
                return p
        return None

    @property
    def has_frontend(self) -> bool:
        return self.frontend_entry is not None

    @property
    def assets_dir(self) -> Optional[Path]:
        d = self.path / "assets"
        return d if d.exists() else None

    @property
    def registry_config(self) -> dict[str, Any]:
        return self.embeddr_config.get("registry", {})

    @property
    def tags(self) -> list[str]:
        return self.embeddr_config.get("tags", [])

    @property
    def author(self) -> str:
        return self.embeddr_config.get("author", "")

    @property
    def license(self) -> str:
        return self.embeddr_config.get("license", "")


@dataclass
class Workspace:
    """A petal plugin workspace."""
    name: str
    root: Path
    output: Path
    plugin_dirs: list[Path]
    plugins: list[PluginProject] = field(default_factory=list)

    def discover(self) -> list[PluginProject]:
        """Scan plugin directories for valid plugin projects."""
        self.plugins = []
        for plugin_dir in self.plugin_dirs:
            abs_dir = (self.root / plugin_dir).resolve()
            if not abs_dir.exists():
                logger.warning("Plugin directory does not exist: %s", abs_dir)
                continue
            for entry in sorted(abs_dir.iterdir()):
                if not entry.is_dir() or entry.name.startswith((".", "_")):
                    continue
                project = _load_plugin_project(entry)
                if project:
                    self.plugins.append(project)
                    logger.info("Discovered plugin: %s v%s at %s",
                                project.name, project.version, project.path)
        return self.plugins


def load_workspace(workspace_file: Path) -> Workspace:
    """Load a petal.workspace.toml file."""
    if not workspace_file.exists():
        raise FileNotFoundError(f"Workspace file not found: {workspace_file}")

    with open(workspace_file, "rb") as f:
        data = tomllib.load(f)

    ws = data.get("workspace", {})
    root = workspace_file.parent.resolve()

    plugin_dirs = []
    for pd in data.get("plugin_dirs", []):
        plugin_dirs.append(Path(pd["path"]))

    return Workspace(
        name=ws.get("name", "petal-workspace"),
        root=root,
        output=(root / ws.get("output", "dist")).resolve(),
        plugin_dirs=plugin_dirs,
    )


def _load_plugin_project(plugin_dir: Path) -> Optional[PluginProject]:
    """Try to load a plugin project from a directory.

    A valid plugin project has a pyproject.toml with [tool.embeddr] config,
    OR a plugin.py file (convention-based discovery for simpler plugins).
    """
    pyproject_path = plugin_dir / "pyproject.toml"

    if pyproject_path.exists():
        with open(pyproject_path, "rb") as f:
            pyproject = tomllib.load(f)

        project = pyproject.get("project", {})
        embeddr = pyproject.get("tool", {}).get("embeddr", {})

        name = project.get("name", plugin_dir.name)
        version = project.get("version", "0.0.0")

        return PluginProject(
            name=name,
            version=version,
            path=plugin_dir,
            pyproject=pyproject,
            embeddr_config=embeddr,
        )

    # Fallback: bare plugin.py without pyproject.toml
    plugin_py = plugin_dir / "plugin.py"
    if plugin_py.exists():
        embeddr_config: dict[str, Any] = {}
        legacy_config = plugin_dir / "embeddr.plugin.json"
        if legacy_config.exists():
            try:
                with open(legacy_config, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    embeddr_config = raw
            except Exception as e:
                logger.debug("Failed to read %s: %s", legacy_config, e)
        return PluginProject(
            name=plugin_dir.name,
            version="0.0.0",
            path=plugin_dir,
            pyproject={},
            embeddr_config=embeddr_config,
        )

    return None
