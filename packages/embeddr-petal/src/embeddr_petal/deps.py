"""Plugin dependency installer.

Installs a plugin's Python dependencies into the petal's currently-active venv.
The source of truth for deps is the plugin's pyproject.toml (`[project].dependencies`).
We run `uv pip install -e <plugin_dir>` which lets uv resolve and install
everything declared in the plugin's pyproject, plus makes the plugin itself
importable as an editable install.

Falls back to `python -m pip install -e <plugin_dir>` if uv isn't on PATH.
"""
from __future__ import annotations

import asyncio
import logging
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Optional

logger = logging.getLogger("embeddr.petal.deps")


class DepsInstallResult:
    def __init__(
        self,
        *,
        ok: bool,
        stdout: str,
        stderr: str,
        command: str,
        returncode: int,
    ) -> None:
        self.ok = ok
        self.stdout = stdout
        self.stderr = stderr
        self.command = command
        self.returncode = returncode

    def to_dict(self) -> dict:
        return {
            "ok": self.ok,
            "stdout": self.stdout,
            "stderr": self.stderr,
            "command": self.command,
            "returncode": self.returncode,
        }


def _build_install_command(plugin_dir: Path, upgrade: bool = False) -> list[str]:
    """Pick the best available installer command for the current venv."""
    uv_path = shutil.which("uv")
    # `uv pip install` targets the active venv (VIRTUAL_ENV or sys.prefix)
    if uv_path:
        cmd = [uv_path, "pip", "install", "-e", str(plugin_dir)]
        if upgrade:
            cmd.append("--upgrade")
        return cmd
    # Fallback: pip via the current interpreter. Works in any venv, slower than uv.
    cmd = [sys.executable, "-m", "pip", "install", "-e", str(plugin_dir)]
    if upgrade:
        cmd.append("--upgrade")
    return cmd


def _validate_plugin(plugin_dir: Path) -> Optional[str]:
    """Return an error string if the plugin dir is unfit for install, else None."""
    if not plugin_dir.is_dir():
        return f"Plugin directory does not exist: {plugin_dir}"
    pyproject = plugin_dir / "pyproject.toml"
    if not pyproject.is_file():
        return (
            f"Plugin at {plugin_dir} has no pyproject.toml — cannot resolve "
            f"dependencies. Declare deps in [project].dependencies."
        )
    return None


async def install_plugin_deps(
    plugin_dir: Path, *, upgrade: bool = False, timeout: float = 600.0,
) -> DepsInstallResult:
    """Install a plugin's deps into the current petal venv.

    Runs the installer as a subprocess to isolate failures and capture output.
    """
    # Resolve to absolute — relative paths break because uv resolves them
    # relative to cwd, and the runtime stores paths relative to the server.
    plugin_dir = Path(plugin_dir).resolve()

    err = _validate_plugin(plugin_dir)
    if err:
        return DepsInstallResult(
            ok=False, stdout="", stderr=err, command="", returncode=-1,
        )

    cmd = _build_install_command(plugin_dir, upgrade=upgrade)
    cmd_str = " ".join(cmd)
    logger.info("[deps] installing: %s", cmd_str)

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=str(plugin_dir),
        )
        try:
            stdout_bytes, stderr_bytes = await asyncio.wait_for(
                proc.communicate(), timeout=timeout,
            )
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            return DepsInstallResult(
                ok=False,
                stdout="",
                stderr=f"Install timed out after {timeout:.0f}s",
                command=cmd_str,
                returncode=-1,
            )

        stdout = stdout_bytes.decode("utf-8", errors="replace")
        stderr = stderr_bytes.decode("utf-8", errors="replace")
        ok = proc.returncode == 0
        if ok:
            logger.info("[deps] install succeeded for %s", plugin_dir.name)
        else:
            logger.warning(
                "[deps] install failed (rc=%s) for %s:\n%s",
                proc.returncode, plugin_dir.name, stderr,
            )
        return DepsInstallResult(
            ok=ok,
            stdout=stdout,
            stderr=stderr,
            command=cmd_str,
            returncode=proc.returncode if proc.returncode is not None else -1,
        )
    except Exception as e:
        logger.exception("[deps] install crashed: %s", e)
        return DepsInstallResult(
            ok=False,
            stdout="",
            stderr=f"Failed to spawn installer: {e}",
            command=cmd_str,
            returncode=-1,
        )
