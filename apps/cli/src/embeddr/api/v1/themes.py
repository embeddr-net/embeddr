from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends

from embeddr.api.security import require_permission
from embeddr.auth.permissions import Permissions

router = APIRouter(
    dependencies=[Depends(require_permission(Permissions.THEMES_READ))],
)


def _get_themes_root() -> Path | None:
    """Resolve the themes directory.

    Priority:
        1. EMBEDDR_THEMES_DIR env  (explicit override)
        2. <plugins-dir>/themes    (themes ship alongside plugins, the going-forward convention)
        3. <data-dir>/themes       (legacy install location, kept for back-compat)
        4. Monorepo dev fallback   (walk up to pnpm-workspace.yaml, look at plugins/themes)
    """
    configured = (os.environ.get("EMBEDDR_THEMES_DIR") or "").strip()
    if configured:
        p = Path(configured)
        if p.exists():
            return p

    plugins_dir = (os.environ.get("EMBEDDR_PLUGINS_DIR") or "").strip()
    if plugins_dir:
        p = Path(plugins_dir) / "themes"
        if p.exists():
            return p

    try:
        from embeddr.core.config import get_data_dir
        data_themes = Path(get_data_dir()) / "themes"
        if data_themes.exists():
            return data_themes
    except Exception:
        pass

    try:
        for parent in Path(__file__).resolve().parents:
            if (parent / "pnpm-workspace.yaml").exists():
                p = parent / "plugins" / "themes"
                return p if p.exists() else None
    except Exception:
        pass
    return None


@router.get("")
def list_themes() -> dict[str, list[dict[str, Any]]]:
    themes_root = _get_themes_root()
    if not themes_root:
        return {"packs": []}

    packs: list[dict[str, Any]] = []
    for theme_dir in sorted([p for p in themes_root.iterdir() if p.is_dir()]):
        manifest_path = theme_dir / "theme.json"
        if not manifest_path.exists():
            continue
        try:
            payload = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue

        pack = dict(payload)
        icon = pack.pop("icon", None)
        banner = pack.pop("banner", None)
        css_file = pack.pop("cssFile", None)

        if icon and not pack.get("iconUrl"):
            pack["iconUrl"] = f"/themes/{theme_dir.name}/{icon}"
        if banner and not pack.get("bannerUrl"):
            pack["bannerUrl"] = f"/themes/{theme_dir.name}/{banner}"
        if css_file and not pack.get("cssUrl"):
            pack["cssUrl"] = f"/themes/{theme_dir.name}/{css_file}"

        packs.append(pack)

    return {"packs": packs}
