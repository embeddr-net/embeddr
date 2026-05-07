"""
Local Steered Provider — runs a HuggingFace model in-process with
activation steering via concept lenses.

This provider loads a model directly (e.g. Qwen2.5-3B-Instruct) and
applies SAE-derived steering vectors during generation, enabling
personality/tone control at the representation level.

Concept lenses are exported from the SAE plugin or notebook experiments
as .pt tensor files + .json metadata.

Architecture:
    ┌─────────────────────────────────────────┐
    │  LocalSteeredProvider                    │
    │  ├─ HuggingFace model (AutoModelForCausalLM)
    │  ├─ Tokenizer (AutoTokenizer)            │
    │  ├─ ConceptLens (steering vectors)       │
    │  └─ Forward hooks for activation addition│
    └─────────────────────────────────────────┘

The provider implements the same chat() interface as OpenAICompatProvider,
so the LLM plugin's handle_llm_respond() works unchanged.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from .base import LLMGenerationCancelled, LLMProvider, LLMProviderConfig, ChatResponse

logger = logging.getLogger("embeddr.plugins.llm.providers.local_steered")

# Lazy imports — only loaded when this provider is actually used
_torch = None
_AutoModelForCausalLM = None
_AutoTokenizer = None
_StoppingCriteria = None
_StoppingCriteriaList = None


def _ensure_torch():
    """Lazy import torch and transformers to avoid startup cost."""
    global _torch, _AutoModelForCausalLM, _AutoTokenizer, _StoppingCriteria, _StoppingCriteriaList
    if _torch is not None:
        return

    import torch as _t
    from transformers import (
        AutoModelForCausalLM as _M,
        AutoTokenizer as _T,
        StoppingCriteria as _SC,
        StoppingCriteriaList as _SCL,
    )

    _torch = _t
    _AutoModelForCausalLM = _M
    _AutoTokenizer = _T
    _StoppingCriteria = _SC
    _StoppingCriteriaList = _SCL


def _make_cancel_stopping_criteria(cancel_checker: Any):
    """Build a transformers stopping criterion that polls the cancel flag."""
    _ensure_torch()

    class _CancelStoppingCriteria(_StoppingCriteria):
        def __init__(self, checker: Any):
            self._cancel_checker = checker

        def __call__(self, input_ids, scores, **kwargs):  # pragma: no cover - signature set by transformers
            try:
                return bool(self._cancel_checker and self._cancel_checker())
            except Exception:
                logger.debug("Cancellation check failed inside stopping criteria", exc_info=True)
                return False

    return _CancelStoppingCriteria(cancel_checker)


@dataclass
class ConceptLensConfig:
    """Configuration for a single concept lens applied during generation."""

    name: str
    """Lens name, e.g. 'enchanting'."""

    tensors_path: str
    """Path to the .pt file with steering vectors."""

    metadata_path: str
    """Path to the .json metadata file."""

    strength: float = 5.0
    """Steering strength — directly controls L2 perturbation magnitude.
    strength=5  → add vector of norm 5.0 per token per step
    strength=15 → add vector of norm 15.0 (strong, tested sweet-spot)
    """

    method: str = "signal"
    """Steering method: 'signal' or 'centroid'."""

    enabled: bool = True
    """Whether this lens is currently active."""

    sae_decoder_path: Optional[str] = None
    """Optional path to SAE decoder weights (needed for SAE-signal method)."""

    # ── Steering dynamics ──

    warmup_steps: int = 3
    """Ramp strength over this many initial generation tokens.
    0 = instant full strength, 3 = smooth onset (default)."""

    decay_rate: float = 0.003
    """Per-step strength decay: factor = max(floor, 1 - step * decay_rate).
    0 = no decay, 0.003 = gentle fade over ~230 steps (default)."""

    decay_floor: float = 0.3
    """Minimum decay factor (prevents steering from vanishing entirely)."""

    max_norm_ratio: float = 1.5
    """Norm clamping: steered hidden states are clamped to at most
    max_norm_ratio × original_norm.  Prevents runaway activations.
    0 = disabled, 1.5 = 50% headroom (default)."""

    extra_layers: Optional[List[int]] = None
    """Additional layers to hook beyond the lens's target_layer.
    e.g. [21, 27] for multi-layer steering. Same vector applied."""

    projection: str = "none"
    """Projection mode for the steering vector:
    - 'none':       Add the full vector directly (default, classic behaviour).
    - 'orthogonal': Remove the component parallel to the hidden state.
                    This changes *style* while preserving *content direction*,
                    so the model keeps track of meaning even at high strength.
    - 'oblique':    Remove half the parallel component — a compromise that
                    shifts both style and content gently.
    """

    def to_dict(self) -> Dict[str, Any]:
        d = {
            "name": self.name,
            "tensors_path": self.tensors_path,
            "metadata_path": self.metadata_path,
            "strength": self.strength,
            "method": self.method,
            "enabled": self.enabled,
            "warmup_steps": self.warmup_steps,
            "decay_rate": self.decay_rate,
            "decay_floor": self.decay_floor,
            "max_norm_ratio": self.max_norm_ratio,
            "projection": self.projection,
        }
        if self.sae_decoder_path:
            d["sae_decoder_path"] = self.sae_decoder_path
        if self.extra_layers:
            d["extra_layers"] = self.extra_layers
        return d

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "ConceptLensConfig":
        return cls(
            name=data.get("name", ""),
            tensors_path=data.get("tensors_path", ""),
            metadata_path=data.get("metadata_path", ""),
            strength=data.get("strength", 5.0),
            method=data.get("method", "signal"),
            enabled=data.get("enabled", True),
            sae_decoder_path=data.get("sae_decoder_path"),
            warmup_steps=data.get("warmup_steps", 3),
            decay_rate=data.get("decay_rate", 0.003),
            decay_floor=data.get("decay_floor", 0.3),
            max_norm_ratio=data.get("max_norm_ratio", 1.5),
            extra_layers=data.get("extra_layers"),
            projection=data.get("projection", "none"),
        )


@dataclass
class LoadedLens:
    """A concept lens loaded into memory, ready for steering."""

    config: ConceptLensConfig
    metadata: Dict[str, Any]
    signal_steering_vec: Any  # torch.Tensor
    centroid_decoded: Any  # torch.Tensor
    target_layer: int
    hidden_dim: int


class LocalSteeredProvider(LLMProvider):
    """
    Provider that loads a local HuggingFace model and applies concept-lens
    steering during generation.

    Config extras:
        - model_name: HuggingFace model ID (e.g. "Qwen/Qwen2.5-3B-Instruct")
        - cache_dir: where to cache the model (default: /tmp/hf_cache)
        - device: "cuda", "cpu", or "auto"
        - lenses: list of ConceptLensConfig dicts
        - max_gpu_memory_gb: soft cap on GPU memory for model loading
    """

    def __init__(self, config: LLMProviderConfig):
        super().__init__(config)
        self._model = None
        self._tokenizer = None
        self._device: Optional[str] = None
        self._loaded_lenses: Dict[str, LoadedLens] = {}
        self._lock = threading.Lock()
        self._model_loaded = False

    # ── Properties from extra_params ──

    @property
    def _model_name(self) -> str:
        return (
            self.config.extra_params.get("model_name")
            or self.config.default_model
            or "Qwen/Qwen2.5-3B-Instruct"
        )

    @property
    def _cache_dir(self) -> str:
        return self.config.extra_params.get("cache_dir", "/tmp/hf_cache")

    @property
    def _target_device(self) -> str:
        return self.config.extra_params.get("device", "auto")

    @property
    def _lens_configs(self) -> List[ConceptLensConfig]:
        raw = self.config.extra_params.get("lenses", [])
        return [ConceptLensConfig.from_dict(lc) for lc in raw]

    # ── Model Loading ──

    def _ensure_model(self):
        """Load the model and tokenizer if not already loaded."""
        if self._model_loaded:
            return

        with self._lock:
            if self._model_loaded:
                return

            _ensure_torch()
            torch = _torch

            model_name = self._model_name
            cache_dir = self._cache_dir
            device = self._target_device

            if device == "auto":
                device = "cuda" if torch.cuda.is_available() else "cpu"
            self._device = device

            logger.info(
                "Loading local model: %s on %s (cache: %s)",
                model_name, device, cache_dir,
            )
            t0 = time.time()

            # Determine dtype
            dtype = torch.float16 if device == "cuda" else torch.float32

            self._tokenizer = _AutoTokenizer.from_pretrained(
                model_name,
                cache_dir=cache_dir,
                trust_remote_code=True,
            )
            self._model = _AutoModelForCausalLM.from_pretrained(
                model_name,
                cache_dir=cache_dir,
                torch_dtype=dtype,
                device_map=device if device == "cuda" else None,
                trust_remote_code=True,
            )
            if device != "cuda":
                self._model = self._model.to(device)

            self._model.eval()
            elapsed = time.time() - t0
            logger.info("Model loaded in %.1fs", elapsed)

            # Load concept lenses
            for lc in self._lens_configs:
                if lc.enabled:
                    try:
                        self._load_lens(lc)
                    except Exception as e:
                        logger.error(
                            "Failed to load lens '%s': %s", lc.name, e)

            self._model_loaded = True

    def _load_lens(self, lc: ConceptLensConfig):
        """Load a concept lens from disk."""
        _ensure_torch()
        torch = _torch

        tensors_path = Path(lc.tensors_path)
        metadata_path = Path(lc.metadata_path)

        if not tensors_path.exists():
            raise FileNotFoundError(f"Lens tensors not found: {tensors_path}")
        if not metadata_path.exists():
            raise FileNotFoundError(
                f"Lens metadata not found: {metadata_path}")

        with open(metadata_path) as f:
            metadata = json.load(f)

        tensors = torch.load(
            tensors_path, map_location="cpu", weights_only=True)

        # ── Signal vector resolution ──
        # All signal vectors are normalized to UNIT LENGTH after loading.
        # The strength slider directly controls perturbation L2 magnitude:
        #   strength=5 → add vector of norm 5.0 per token per step
        #   strength=20 → add vector of norm 20.0 (maximum in notebook tests)
        #
        # This matches the notebook experiments where gen-dist steering uses:
        #   steer_unit = steer_vec / steer_vec.norm()
        #   scaled = strength * steer_unit
        #
        # NOTE: Cannot use Python `or` on tensors — "boolean value of Tensor
        # with more than one element is ambiguous". Use `is not None` instead.
        signal_vec = None
        for _key in ("signal_steering_vec", "signal_direction",
                     "raw_direction", "contrastive_direction"):
            _candidate = tensors.get(_key)
            if _candidate is not None:
                signal_vec = _candidate
                break

        # ── Centroid vector resolution ──
        centroid_vec = None
        for _key in ("centroid_decoded", "centroid_direction"):
            _candidate = tensors.get(_key)
            if _candidate is not None:
                centroid_vec = _candidate
                break

        available_keys = list(tensors.keys())
        if signal_vec is None and centroid_vec is None:
            raise ValueError(
                f"Lens '{lc.name}' has no steering vectors. "
                f"Found keys: {available_keys}. "
                f"Expected one of: signal_steering_vec, signal_direction, "
                f"raw_direction, centroid_decoded, centroid_direction"
            )

        # Normalize all vectors to unit length so strength is interpretable
        sig_original_norm = float(
            signal_vec.norm()) if signal_vec is not None else 0.0
        cen_original_norm = float(
            centroid_vec.norm()) if centroid_vec is not None else 0.0

        if signal_vec is not None and sig_original_norm > 1e-6:
            signal_vec = signal_vec / sig_original_norm
        if centroid_vec is not None and cen_original_norm > 1e-6:
            centroid_vec = centroid_vec / cen_original_norm

        loaded = LoadedLens(
            config=lc,
            metadata=metadata,
            signal_steering_vec=signal_vec,
            centroid_decoded=centroid_vec,
            target_layer=metadata.get("target_layer", 21),
            hidden_dim=metadata.get("hidden_dim", 2048),
        )
        self._loaded_lenses[lc.name] = loaded
        logger.info(
            "Loaded lens '%s' (layer=%d, method=%s, strength=%.1f, "
            "original_signal_norm=%.2f, original_centroid_norm=%.2f, "
            "normalized=True, keys=%s)",
            lc.name, loaded.target_layer, lc.method, lc.strength,
            sig_original_norm, cen_original_norm, available_keys,
        )

    # ── Chat Interface ──

    def chat(
        self,
        messages: List[Dict[str, Any]],
        model: Optional[str] = None,
        tools: Optional[List[Dict[str, Any]]] = None,
        temperature: float = 0.7,
        max_tokens: int = 4096,
        cancel_checker: Optional[Any] = None,
        **kwargs: Any,
    ) -> ChatResponse:
        """Generate a steered chat response using the local model."""
        if cancel_checker and cancel_checker():
            raise LLMGenerationCancelled("Stopped by user.")
        self._ensure_model()
        _ensure_torch()
        torch = _torch

        # ── Format messages into the model's chat template ──
        chat_messages = self._format_chat_messages(messages)
        input_text = self._tokenizer.apply_chat_template(
            chat_messages,
            tokenize=False,
            add_generation_prompt=True,
        )

        inputs = self._tokenizer(
            input_text,
            return_tensors="pt",
            truncation=True,
            max_length=max(1, max_tokens * 4),  # leave room for context
        ).to(self._device)
        prompt_len = inputs["input_ids"].shape[1]

        # ── Collect active steering hooks ──
        hooks = []
        active_lenses_info = []
        for lens_name, loaded in self._loaded_lenses.items():
            if not loaded.config.enabled:
                continue

            method = loaded.config.method
            strength = loaded.config.strength

            # Allow per-call override
            call_strength = kwargs.get("steering_strength")
            if call_strength is not None:
                strength = float(call_strength)

            call_method = kwargs.get("steering_method")
            if call_method is not None:
                method = str(call_method)

            # Select the steering vector (all stored as unit vectors)
            if method == "signal" and loaded.signal_steering_vec is not None:
                steer_vec = loaded.signal_steering_vec.to(self._device).float()
            elif loaded.centroid_decoded is not None:
                steer_vec = loaded.centroid_decoded.to(self._device).float()
            else:
                logger.warning(
                    "Lens '%s' has no %s vector, skipping", lens_name, method)
                continue

            # strength directly controls perturbation L2 norm
            # (vectors are unit-normalized at load time)
            scaled_vec = strength * steer_vec
            target_layer = loaded.target_layer

            logger.info(
                "Lens '%s': method=%s, strength=%.1f, vec_norm=%.2f, "
                "scaled_norm=%.2f, target_layer=%d, prompt_len=%d",
                lens_name, method, strength,
                float(steer_vec.norm()), float(scaled_vec.norm()),
                target_layer, prompt_len,
            )

            # Create the hook function
            def make_hook(vec, p_len, layer_idx, name,
                          w_steps, d_rate, d_floor, max_nr, proj_mode):
                """Build a forward hook with warmup, decay, norm clamping,
                and optional orthogonal projection.

                Args:
                    vec: Pre-scaled steering vector (unit * strength).
                    p_len: Prompt token count — skip steering on this pass.
                    layer_idx: Target layer index (for logging).
                    name: Lens name (for logging).
                    w_steps: Warmup steps (ramp from 0→1 over this many tokens).
                    d_rate: Per-step decay rate.
                    d_floor: Minimum decay factor.
                    max_nr: Norm-clamp ratio (0 = disabled).
                    proj_mode: 'none', 'orthogonal', or 'oblique'.
                """
                _step = [0]

                def hook_fn(module, input, output):
                    hidden = output[0] if isinstance(output, tuple) else output
                    _step[0] += 1

                    # ── Prompt encoding pass: SKIP ──
                    # Step 1: hidden.shape[1] ≈ prompt_len (full context).
                    # Don't steer prompt tokens — this corrupts conversation
                    # history and causes multi-turn degeneration.
                    if hidden.shape[1] >= p_len:
                        if hidden.shape[1] > p_len:
                            # Rare: no KV-cache mode, steer only generated part
                            applied = vec.to(hidden.device, dtype=hidden.dtype)
                            hidden[:, p_len:, :] += applied
                        else:
                            # Pure prompt processing — skip entirely
                            return output

                    else:
                        # ── Autoregressive generation step ──
                        # hidden.shape[1] == 1 with KV-cache
                        gen_step = _step[0] - 1  # 0-indexed generation step

                        # Warmup: ramp strength to avoid jarring initial tokens
                        if w_steps > 0 and gen_step < w_steps:
                            warmup_factor = (gen_step + 1) / w_steps
                        else:
                            warmup_factor = 1.0

                        # Decay: gently reduce strength over long generations
                        if d_rate > 0:
                            decay_factor = max(
                                d_floor, 1.0 - gen_step * d_rate)
                        else:
                            decay_factor = 1.0

                        scale = warmup_factor * decay_factor
                        applied = (vec * scale).to(hidden.device,
                                                   dtype=hidden.dtype)

                        # ── Orthogonal projection ──
                        # Project steering vector to be perpendicular to the
                        # hidden state direction.  This modifies *style* while
                        # preserving the *content* (meaning) direction.
                        #
                        #   h_dir  = h / ||h||
                        #   parallel = (s · h_dir) * h_dir
                        #   orthogonal = s - parallel
                        #
                        # 'oblique' removes only half the parallel component.
                        if proj_mode in ("orthogonal", "oblique"):
                            h_flat = hidden[:, :, :].float()
                            h_norm = h_flat.norm(dim=-1, keepdim=True) + 1e-8
                            h_dir = h_flat / h_norm
                            a_float = applied.float()
                            # dot product per token
                            parallel_mag = (
                                a_float * h_dir).sum(dim=-1, keepdim=True)
                            parallel = parallel_mag * h_dir
                            if proj_mode == "orthogonal":
                                applied = (a_float - parallel).to(hidden.dtype)
                            else:  # oblique — remove half
                                applied = (a_float - 0.5 *
                                           parallel).to(hidden.dtype)

                        # ── Norm clamping ──
                        # Prevent steered hidden states from diverging too far
                        # from the model's natural activation manifold.
                        if max_nr > 0:
                            orig_norm = hidden[:, :, :].norm(
                                dim=-1, keepdim=True)
                            hidden[:, :, :] += applied
                            new_norm = hidden[:, :, :].norm(
                                dim=-1, keepdim=True)
                            max_allowed = orig_norm * max_nr
                            clamp = (max_allowed / (new_norm + 1e-8)
                                     ).clamp(max=1.0)
                            hidden[:, :, :] *= clamp
                        else:
                            hidden[:, :, :] += applied

                    # Log first generation step for diagnostics
                    if _step[0] == 2:
                        logger.info(
                            "Steering '%s' L%d active: hidden dtype=%s, "
                            "vec norm=%.2f, prompt_len=%d, "
                            "warmup=%d, decay=%.4f, clamp=%.1f, proj=%s",
                            name, layer_idx, hidden.dtype,
                            float(vec.norm()), p_len,
                            w_steps, d_rate, max_nr, proj_mode,
                        )

                    if isinstance(output, tuple):
                        return (hidden,) + output[1:]
                    return hidden
                return hook_fn

            # ── Register hooks on target layer(s) ──
            # Support multi-layer steering via extra_layers config
            target_layers = [target_layer]
            if loaded.config.extra_layers:
                target_layers.extend(loaded.config.extra_layers)

            for tl in target_layers:
                layer_module = self._get_layer_module(tl)
                if layer_module is None:
                    logger.warning("Could not find layer %d in model", tl)
                    continue

                h = layer_module.register_forward_hook(
                    make_hook(
                        scaled_vec, prompt_len, tl, lens_name,
                        loaded.config.warmup_steps,
                        loaded.config.decay_rate,
                        loaded.config.decay_floor,
                        loaded.config.max_norm_ratio,
                        loaded.config.projection,
                    )
                )
                hooks.append(h)

            layers_str = ",".join(str(l) for l in target_layers)
            active_lenses_info.append(
                f"{lens_name}(L[{layers_str}],{method},str={strength:.1f},"
                f"clamp={loaded.config.max_norm_ratio},proj={loaded.config.projection})"
            )

        if active_lenses_info:
            logger.info("Steering active: %s", ", ".join(active_lenses_info))

        # ── Generate ──
        stopping_criteria = None
        if cancel_checker:
            stopping_criteria = _StoppingCriteriaList([
                _make_cancel_stopping_criteria(cancel_checker),
            ])

        try:
            with torch.no_grad():
                output_ids = self._model.generate(
                    **inputs,
                    max_new_tokens=min(max_tokens, 2048),
                    temperature=max(0.01, temperature),
                    top_p=0.9,
                    do_sample=temperature > 0.01,
                    pad_token_id=self._tokenizer.eos_token_id,
                    stopping_criteria=stopping_criteria,
                )
        finally:
            # Always remove hooks
            for h in hooks:
                h.remove()

        if active_lenses_info:
            n_new = output_ids.shape[1] - prompt_len
            logger.info(
                "Generation complete: %d new tokens, %d hooks were active",
                n_new, len(hooks),
            )

        # Decode only the new tokens
        new_tokens = output_ids[0, prompt_len:]
        content = self._tokenizer.decode(
            new_tokens, skip_special_tokens=True).strip()
        if cancel_checker and cancel_checker():
            raise LLMGenerationCancelled("Stopped by user.")

        # ── Handle tool calls (parse from generated text if model supports them) ──
        tool_calls = None
        if tools:
            tool_calls = self._parse_tool_calls(content)
            if tool_calls:
                # If we found tool calls, remove them from the content
                content = self._strip_tool_calls_from_content(content)

        return ChatResponse(
            content=content,
            tool_calls=tool_calls,
            finish_reason="stop",
            model=self._model_name,
            usage={
                "prompt_tokens": prompt_len,
                "completion_tokens": len(new_tokens),
                "total_tokens": prompt_len + len(new_tokens),
            },
        )

    def _format_chat_messages(self, messages: List[Dict[str, Any]]) -> List[Dict[str, str]]:
        """Convert OpenAI-format messages to HuggingFace chat template format."""
        formatted = []
        for msg in messages:
            role = msg.get("role", "user")
            content = msg.get("content", "")

            # Map tool messages to user messages for models that don't support them
            if role == "tool":
                tool_id = msg.get("tool_call_id", "unknown")
                content = f"[Tool Result ({tool_id})]: {content}"
                role = "user"

            # Skip empty messages
            if not content and role != "assistant":
                continue

            formatted.append({"role": role, "content": content or ""})

        # Ensure we have at least one message
        if not formatted:
            formatted = [{"role": "user", "content": "Hello"}]

        return formatted

    def _get_layer_module(self, layer_idx: int):
        """Get the transformer layer module by index. Handles various model architectures."""
        model = self._model

        # Try common layer access patterns
        # Qwen2, LLaMA, Mistral: model.model.layers[i]
        if hasattr(model, "model") and hasattr(model.model, "layers"):
            layers = model.model.layers
            if layer_idx < len(layers):
                return layers[layer_idx]

        # GPT-2, GPT-Neo: model.transformer.h[i]
        if hasattr(model, "transformer") and hasattr(model.transformer, "h"):
            layers = model.transformer.h
            if layer_idx < len(layers):
                return layers[layer_idx]

        # Phi: model.model.layers[i] (same as Qwen2)
        # Already covered above

        logger.warning(
            "Unknown model architecture for layer access: %s. "
            "Tried model.model.layers and model.transformer.h",
            type(model).__name__,
        )
        return None

    def _parse_tool_calls(self, content: str) -> Optional[List[Dict[str, Any]]]:
        """
        Parse tool calls from generated text.

        Many local models emit tool calls as JSON blocks in their output
        when they've been shown the tool schemas. We try to extract these.
        """
        import re

        # Look for function call patterns like:
        # <tool_call>{"name": "func", "arguments": {...}}</tool_call>
        # or {"function_call": {"name": "func", "arguments": {...}}}
        patterns = [
            r'<tool_call>\s*(\{.*?\})\s*</tool_call>',
            r'```json\s*(\{.*?"name".*?"arguments".*?\})\s*```',
            r'<\|tool_call\|>\s*(\{.*?\})',
        ]

        tool_calls = []
        for pattern in patterns:
            matches = re.findall(pattern, content, re.DOTALL)
            for match in matches:
                try:
                    data = json.loads(match)
                    name = data.get("name") or data.get(
                        "function", {}).get("name")
                    args = data.get("arguments") or data.get(
                        "function", {}).get("arguments", {})
                    if name:
                        if isinstance(args, dict):
                            args = json.dumps(args)
                        tool_calls.append({
                            "id": f"call_{hash(name) % 10000:04d}",
                            "type": "function",
                            "function": {
                                "name": name,
                                "arguments": args if isinstance(args, str) else "{}",
                            },
                        })
                except (json.JSONDecodeError, AttributeError):
                    continue

        return tool_calls if tool_calls else None

    def _strip_tool_calls_from_content(self, content: str) -> str:
        """Remove parsed tool call blocks from content."""
        import re
        for pattern in [
            r'<tool_call>.*?</tool_call>',
            r'<\|tool_call\|>\s*\{.*?\}',
        ]:
            content = re.sub(pattern, '', content, flags=re.DOTALL).strip()
        return content

    # ── Model listing ──

    def list_models(self) -> List[Dict[str, Any]]:
        """Return the configured local model as the only available model."""
        return [{
            "id": self._model_name,
            "object": "model",
            "owned_by": "local",
            "provider_id": self.config.id,
            "provider_name": self.config.name,
        }]

    def health_check(self) -> bool:
        """Check if model can be loaded."""
        try:
            self._ensure_model()
            return self._model is not None
        except Exception as e:
            logger.debug("Health check failed: %s", e)
            return False

    # ── Lens Management (runtime) ──

    def add_lens(self, lens_config: ConceptLensConfig):
        """Add or update a concept lens at runtime."""
        self._ensure_model()
        self._load_lens(lens_config)

    def remove_lens(self, lens_name: str):
        """Remove a concept lens."""
        self._loaded_lenses.pop(lens_name, None)

    def set_lens_strength(self, lens_name: str, strength: float):
        """Adjust a lens's steering strength at runtime."""
        if lens_name in self._loaded_lenses:
            self._loaded_lenses[lens_name].config.strength = strength

    def set_lens_enabled(self, lens_name: str, enabled: bool):
        """Enable/disable a lens at runtime."""
        if lens_name in self._loaded_lenses:
            self._loaded_lenses[lens_name].config.enabled = enabled

    def set_lens_projection(self, lens_name: str, projection: str):
        """Change a lens's projection mode at runtime.
        Valid modes: 'none', 'orthogonal', 'oblique'.
        """
        valid = ("none", "orthogonal", "oblique")
        if projection not in valid:
            raise ValueError(
                f"Invalid projection mode '{projection}'. Must be one of {valid}")
        if lens_name in self._loaded_lenses:
            self._loaded_lenses[lens_name].config.projection = projection

    def get_active_lenses(self) -> List[Dict[str, Any]]:
        """Return info about currently loaded lenses."""
        return [
            {
                "name": l.config.name,
                "enabled": l.config.enabled,
                "strength": l.config.strength,
                "method": l.config.method,
                "target_layer": l.target_layer,
                "projection": l.config.projection,
                "warmup_steps": l.config.warmup_steps,
                "decay_rate": l.config.decay_rate,
                "decay_floor": l.config.decay_floor,
                "max_norm_ratio": l.config.max_norm_ratio,
                "extra_layers": l.config.extra_layers,
            }
            for l in self._loaded_lenses.values()
        ]

    def unload(self):
        """Free model memory."""
        _ensure_torch()
        if self._model is not None:
            del self._model
            self._model = None
            self._model_loaded = False
            _torch.cuda.empty_cache()
            logger.info("Local steered model unloaded")
