"""
Provider registry — manages configured LLM providers.

Loads provider configs from:
1. Server plugin config (primary, via petal config_model)
2. Environment variables (fallback for default provider)
"""

from __future__ import annotations

import logging
import os
from typing import Any, Dict, List, Optional

from .base import LLMProvider, LLMProviderConfig
from .openai_compat import OpenAICompatProvider
from .local_steered import LocalSteeredProvider

logger = logging.getLogger("embeddr.llm.providers.registry")

# Provider class mapping by kind
PROVIDER_CLASSES: Dict[str, type] = {
    "openai_compat": OpenAICompatProvider,
    "local_steered": LocalSteeredProvider,
}


def _env_default_provider() -> Optional[LLMProviderConfig]:
    """
    Build a default provider from environment variables.

    Ensures backward compatibility — if EMBEDDR_LLM_API_BASE is set,
    we create a provider from it even without server config.
    """
    base_url = os.environ.get("EMBEDDR_LLM_API_BASE", "").strip()
    api_key = os.environ.get("EMBEDDR_LLM_API_KEY", "").strip()

    if not base_url and not api_key:
        if os.environ.get("OPENAI_API_KEY"):
            return LLMProviderConfig(
                id="openai-env",
                name="OpenAI (from env)",
                kind="openai_compat",
                base_url="",
                api_key=os.environ["OPENAI_API_KEY"],
                default_model="gpt-4o-mini",
                enabled=True,
                supports_tools=True,
            )
        return None

    return LLMProviderConfig(
        id="env-default",
        name="Default (from env)",
        kind="openai_compat",
        base_url=base_url or "http://localhost:1234/v1",
        api_key=api_key or "not-needed",
        default_model=os.environ.get("EMBEDDR_LLM_DEFAULT_MODEL", ""),
        enabled=True,
        supports_tools=True,
    )


class ProviderRegistry:
    """
    Central registry for LLM providers.

    Manages provider configs and creates provider instances.
    """

    def __init__(self):
        self._configs: Dict[str, LLMProviderConfig] = {}
        self._instances: Dict[str, LLMProvider] = {}
        self._active_provider_id: Optional[str] = None

    def load_defaults(self):
        """Load providers from environment variables."""
        env_provider = _env_default_provider()
        if env_provider and env_provider.id not in self._configs:
            self._configs[env_provider.id] = env_provider

        # If no providers, create default LM Studio entry (unless cloud mode)
        if not self._configs and os.environ.get("EMBEDDR_CLOUD_MODE", "").lower() not in ("1", "true", "yes"):
            self._configs["lm-studio"] = LLMProviderConfig(
                id="lm-studio",
                name="LM Studio (Local)",
                kind="openai_compat",
                base_url="http://localhost:1234/v1",
                api_key="lm-studio",
                default_model="",
                enabled=True,
                supports_tools=True,
            )

        # Set active provider to first enabled one
        if not self._active_provider_id:
            for cfg in self._configs.values():
                if cfg.enabled:
                    self._active_provider_id = cfg.id
                    break

        logger.info(
            "Loaded %d provider(s), active=%s",
            len(self._configs),
            self._active_provider_id,
        )

    def load_from_config_model(self, config) -> None:
        """Load providers from a validated LLMConfig model (petal config_model)."""
        for p in config.providers:
            cfg = LLMProviderConfig.from_dict(p.model_dump() if hasattr(p, "model_dump") else dict(p))
            self._configs[cfg.id] = cfg

        if config.active_provider_id:
            self._active_provider_id = config.active_provider_id

    def load_from_db_config(self, config_value: Dict[str, Any]):
        """Load providers from a raw config dict."""
        providers = config_value.get("providers", [])
        active_id = config_value.get("active_provider_id")

        for p in providers:
            if not isinstance(p, dict) or not p.get("id"):
                continue
            cfg = LLMProviderConfig.from_dict(p)
            self._configs[cfg.id] = cfg

        if active_id:
            self._active_provider_id = active_id

    def get_config(self, provider_id: str) -> Optional[LLMProviderConfig]:
        return self._configs.get(provider_id)

    def get_provider(self, provider_id: Optional[str] = None) -> LLMProvider:
        """Get a provider instance by ID, or the active provider."""
        pid = provider_id or self._active_provider_id
        if not pid:
            raise ValueError("No provider specified and no active provider set")

        if pid in self._instances:
            return self._instances[pid]

        config = self._configs.get(pid)
        if not config:
            raise ValueError(f"Unknown provider: {pid}")
        if not config.enabled:
            raise ValueError(f"Provider {pid} is disabled")

        provider_cls = PROVIDER_CLASSES.get(config.kind)
        if not provider_cls:
            raise ValueError(
                f"Unknown provider kind: {config.kind}. "
                f"Available: {list(PROVIDER_CLASSES.keys())}"
            )

        instance = provider_cls(config)
        self._instances[pid] = instance
        return instance

    def list_providers(self) -> List[LLMProviderConfig]:
        return list(self._configs.values())

    def list_enabled_providers(self) -> List[LLMProviderConfig]:
        return [c for c in self._configs.values() if c.enabled]

    @property
    def active_provider_id(self) -> Optional[str]:
        return self._active_provider_id

    @active_provider_id.setter
    def active_provider_id(self, value: Optional[str]):
        if value and value not in self._configs:
            raise ValueError(f"Unknown provider: {value}")
        self._active_provider_id = value

    def add_provider(self, config: LLMProviderConfig) -> LLMProviderConfig:
        self._configs[config.id] = config
        self._instances.pop(config.id, None)
        if config.enabled and not self._active_provider_id:
            self._active_provider_id = config.id
        return config

    def remove_provider(self, provider_id: str) -> bool:
        existed = provider_id in self._configs
        self._configs.pop(provider_id, None)
        self._instances.pop(provider_id, None)
        if self._active_provider_id == provider_id:
            self._active_provider_id = None
            for cfg in self._configs.values():
                if cfg.enabled:
                    self._active_provider_id = cfg.id
                    break
        return existed

    def to_config_dict(self) -> Dict[str, Any]:
        return {
            "providers": [c.to_dict() for c in self._configs.values()],
            "active_provider_id": self._active_provider_id,
        }

    def list_all_models(self) -> List[Dict[str, Any]]:
        all_models: List[Dict[str, Any]] = []
        for cfg in self._configs.values():
            if not cfg.enabled:
                continue
            try:
                provider = self.get_provider(cfg.id)
                models = provider.list_models()
                all_models.extend(models)
            except Exception as e:
                logger.warning("Failed to list models for %s: %s", cfg.id, e)
        return all_models
