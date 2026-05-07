from typing import List

from embeddr_core.models.lotus import LotusCapability, LotusKind

LOGO_URL = "/embeddr-storage-local/static/assets/logo.svg"


def get_local_storage_capabilities(plugin_name: str, version: str) -> List[LotusCapability]:
    return [
        LotusCapability(
            id=f"{plugin_name}.provider",
            kind=LotusKind.provider,
            title="Local Provider",
            description="Local, same-host storage provider.",
            plugin=plugin_name,
            version=version,
            tags=["provider", "local", "storage"],
            data={
                "type": "provider",
                "plugin": plugin_name,
                "provider": "local",
                "provider_kind": "local",
                "ui": {"iconUrl": LOGO_URL, "badge": "Local"},
            },
        ),
        LotusCapability(
            id=f"{plugin_name}.blob_storage",
            kind=LotusKind.storage,
            title="Local Blob Storage",
            description="Local filesystem blob storage (content bytes).",
            plugin=plugin_name,
            version=version,
            tags=["storage", "blob", "local"],
            slot="storage.blob",
            data={
                "type": "storage",
                "ui": {"iconUrl": LOGO_URL, "badge": "Local"},
                "layer": "blob_storage",
                "provider": "local",
                "provider_kind": "local",
                "ops": ["put", "get", "head", "presign_get"],
                "capabilities": {
                    "content_addressed": True,
                    "streaming": True,
                    "multipart": False,
                },
            },
        )
    ]
