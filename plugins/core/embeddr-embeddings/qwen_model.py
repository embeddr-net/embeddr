import gc
import io
import logging
import threading
import unicodedata
import os
from logging import Logger
from dataclasses import dataclass
from typing import Optional, List, Union, Dict, Any

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

# Suppress noisy libav/audio errors since we only care about vision
try:
    import av
    av.logging.set_level(av.logging.ERROR)
except ImportError:
    pass

# imports from user snippet
try:
    from transformers.models.qwen3_vl.modeling_qwen3_vl import Qwen3VLPreTrainedModel, Qwen3VLModel, Qwen3VLConfig
    from transformers.models.qwen3_vl.processing_qwen3_vl import Qwen3VLProcessor
except ImportError:
    # Fallback/Mock for environment where these might not be available directly
    # (e.g. if loaded via AutoModel trust_remote_code in older versions)
    # But user requirements specify new versions
    Qwen3VLPreTrainedModel = object
    Qwen3VLModel = None
    Qwen3VLConfig = None
    Qwen3VLProcessor = None

from transformers.modeling_outputs import ModelOutput
from transformers.processing_utils import Unpack
from transformers.utils import TransformersKwargs
from transformers.cache_utils import Cache
from transformers import AutoProcessor, CLIPModel
try:
    from transformers.utils.generic import check_model_inputs
except ImportError:
    # Older transformers versions might not have this decorator
    def check_model_inputs(func): return func

from qwen_vl_utils.vision_process import process_vision_info

_embedder = None
_lock = threading.Lock()
_resource_manager = None  # Will be set via initialize

MODEL_NAME = "Qwen/Qwen3-VL-Embedding-2B"

logger: Logger = logging.getLogger(__name__)


def initialize_resource_tracking(rm):
    global _resource_manager
    _resource_manager = rm
    if _resource_manager:
        from embeddr_core.services.resource_manager import ManagedResource, ResourceStatus
        _resource_manager.register_resource(ManagedResource(
            id=f"model:{MODEL_NAME}",
            name="Qwen3-VL Embedding",
            plugin_name="embeddr-embeddings",
            type="embedding",
            status=ResourceStatus.IDLE,
            metadata={"model_name": MODEL_NAME}
        ))
        _resource_manager.register_unload_handler(
            f"model:{MODEL_NAME}", unload_model)


# Constants for configuration - lowered for embedding performance
MAX_LENGTH = 32768
IMAGE_BASE_FACTOR = 16
IMAGE_FACTOR = IMAGE_BASE_FACTOR * 2
MIN_PIXELS = 4 * IMAGE_FACTOR * IMAGE_FACTOR
# Roughly 448x448, ideal for fast embeddings
MAX_PIXELS = 196 * IMAGE_FACTOR * IMAGE_FACTOR
FPS = 1
MAX_FRAMES = 16
FRAME_MAX_PIXELS = 128 * IMAGE_FACTOR * IMAGE_FACTOR  # Lowered for video too
MAX_TOTAL_PIXELS = 8 * FRAME_MAX_PIXELS
PAD_TOKEN = "<|endoftext|>"

# Define output structure for embeddings


@dataclass
class Qwen3VLForEmbeddingOutput(ModelOutput):
    last_hidden_state: Optional[torch.FloatTensor] = None
    attention_mask: Optional[torch.Tensor] = None

# Define model class to compute embeddings
# Must inherit from Qwen3VLPreTrainedModel if available


class Qwen3VLForEmbedding(Qwen3VLPreTrainedModel):
    _checkpoint_conversion_mapping = {}
    accepts_loss_kwargs = False
    config_class = Qwen3VLConfig  # Use the proper config class

    def __init__(self, config):
        super().__init__(config)
        self.model = Qwen3VLModel(config)
        self.post_init()

    def get_input_embeddings(self):
        return self.model.get_input_embeddings()

    def set_input_embeddings(self, value):
        self.model.set_input_embeddings(value)

    def set_decoder(self, decoder):
        self.model.set_decoder(decoder)

    def get_decoder(self):
        return self.model.get_decoder()

    # Extract video features from model
    def get_video_features(self, pixel_values_videos: torch.FloatTensor,
                           video_grid_thw: Optional[torch.LongTensor] = None):
        return self.model.get_video_features(pixel_values_videos, video_grid_thw)

    # Extract image features from model
    def get_image_features(self, pixel_values: torch.FloatTensor,
                           image_grid_thw: Optional[torch.LongTensor] = None):
        return self.model.get_image_features(pixel_values, image_grid_thw)

    # Make modules accessible through properties
    @property
    def language_model(self):
        return self.model.language_model

    @property
    def visual(self):
        return self.model.visual

    # Forward pass through model with input parameters
    # @check_model_inputs
    def forward(self,
                input_ids: torch.LongTensor = None,
                attention_mask: Optional[torch.Tensor] = None,
                position_ids: Optional[torch.LongTensor] = None,
                past_key_values: Optional[Cache] = None,
                inputs_embeds: Optional[torch.FloatTensor] = None,
                pixel_values: Optional[torch.Tensor] = None,
                pixel_values_videos: Optional[torch.FloatTensor] = None,
                image_grid_thw: Optional[torch.LongTensor] = None,
                video_grid_thw: Optional[torch.LongTensor] = None,
                cache_position: Optional[torch.LongTensor] = None,
                logits_to_keep: Union[int, torch.Tensor] = 0,
                **kwargs: Unpack[TransformersKwargs],
                ) -> Union[tuple, Qwen3VLForEmbeddingOutput]:
        # Pass inputs through the model
        outputs = self.model(
            input_ids=input_ids,
            pixel_values=pixel_values,
            pixel_values_videos=pixel_values_videos,
            image_grid_thw=image_grid_thw,
            video_grid_thw=video_grid_thw,
            position_ids=position_ids,
            attention_mask=attention_mask,
            past_key_values=past_key_values,
            inputs_embeds=inputs_embeds,
            cache_position=cache_position,
            **kwargs,
        )
        # Return the model output
        return Qwen3VLForEmbeddingOutput(
            last_hidden_state=outputs.last_hidden_state,
            attention_mask=attention_mask,
        )


def sample_frames(frames: List[Union[str, Image.Image]], num_segments: int, max_segments: int) -> List[str]:
    duration = len(frames)
    frame_id_array = np.linspace(0, duration - 1, num_segments, dtype=int)
    frame_id_list = frame_id_array.tolist()
    last_frame_id = frame_id_list[-1]

    # Create a list of sampled frames
    sampled_frames = []
    for frame_idx in frame_id_list:
        try:
            sampled_frames.append(frames[frame_idx])
        except (IndexError, KeyError):
            break
    # Ensure the sampled list meets the required segment count
    while len(sampled_frames) < num_segments:
        sampled_frames.append(frames[last_frame_id])
    return sampled_frames[:max_segments]

# Define embedder class for processing inputs and generating embeddings


class Qwen3VLEmbedder():
    def __init__(
        self,
        model_name_or_path: str,
        max_length: int = MAX_LENGTH,
        min_pixels: int = MIN_PIXELS,
        max_pixels: int = MAX_PIXELS,
        total_pixels: int = MAX_TOTAL_PIXELS,
        fps: float = FPS,
        num_frames: int = MAX_FRAMES,
        max_frames: int = MAX_FRAMES,
        default_instruction: str = "Represent the user's input.",
        **kwargs
    ):
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

        self.max_length = max_length
        self.min_pixels = min_pixels
        self.max_pixels = max_pixels
        self.total_pixels = total_pixels
        self.fps = fps
        self.num_frames = num_frames
        self.max_frames = max_frames

        self.default_instruction = default_instruction
        self.model_name = model_name_or_path

        # Determine best dtype
        if "dtype" not in kwargs:
            if torch.cuda.is_available():
                if torch.cuda.is_bf16_supported():
                    kwargs["dtype"] = torch.bfloat16
                else:
                    kwargs["dtype"] = torch.float16
            else:
                kwargs["dtype"] = torch.float32

        logger.info(
            f"Loading Qwen3VLEmbedder {model_name_or_path} with dtype {kwargs['dtype']}")

        # Skip HuggingFace Hub HTTP checks if model is already cached locally
        local_only = self._is_model_cached(model_name_or_path)
        if local_only:
            logger.info("Model found in local cache — skipping HF Hub checks")

        # Use our custom class via from_pretrained
        self.model = Qwen3VLForEmbedding.from_pretrained(
            model_name_or_path, trust_remote_code=True,
            local_files_only=local_only, **kwargs
        ).to(device)

        # Processor
        try:
            self.processor = Qwen3VLProcessor.from_pretrained(
                model_name_or_path, padding_side='right',
                trust_remote_code=True, local_files_only=local_only,
            )
        except (ImportError, OSError, ValueError, KeyError):
            # Fallback if Qwen3VLProcessor is not registered or found
            from transformers import AutoProcessor
            self.processor = AutoProcessor.from_pretrained(
                model_name_or_path, padding_side='right',
                trust_remote_code=True, local_files_only=local_only,
            )

        self.model.eval()

    @staticmethod
    def _is_model_cached(model_name_or_path: str) -> bool:
        """Check if a HuggingFace model is already in the local cache."""
        # If it's a local directory path, it's always "cached"
        if os.path.isdir(model_name_or_path):
            return True
        try:
            from huggingface_hub import try_to_load_from_cache
            result = try_to_load_from_cache(
                model_name_or_path, "config.json")
            # Returns a file path string if cached, _CACHED_NO_EXIST or None otherwise
            return isinstance(result, str)
        except Exception:
            return False

    @torch.no_grad()
    def forward(self, inputs: Dict[str, Any]) -> Dict[str, torch.Tensor]:
        outputs = self.model(**inputs)
        return {
            'last_hidden_state': outputs.last_hidden_state,
            'attention_mask': inputs.get('attention_mask')
        }

    # Truncate token sequence to a specified max length
    def _truncate_tokens(self, token_ids: List[int], max_length: int) -> List[int]:
        if len(token_ids) <= max_length:
            return token_ids

        special_token_ids = set(self.processor.tokenizer.all_special_ids)
        num_special = sum(
            1 for token_idx in token_ids if token_idx in special_token_ids)
        num_non_special_to_keep = max_length - num_special

        final_token_ids = []
        non_special_kept_count = 0
        # Ensure retention of special tokens while truncating the rest
        for token_idx in token_ids:
            if token_idx in special_token_ids:
                final_token_ids.append(token_idx)
            elif non_special_kept_count < num_non_special_to_keep:
                final_token_ids.append(token_idx)
                non_special_kept_count += 1
        return final_token_ids

    # Format input based on provided text, image, video, and instruction
    def format_model_input(
        self, text: Optional[str] = None,
        image: Optional[Union[str, Image.Image]] = None,
        video: Optional[Union[str, List[Union[str, Image.Image]]]] = None,
        instruction: Optional[str] = None,
        fps: Optional[float] = None,
        max_frames: Optional[int] = None
    ) -> List[Dict]:

        # Ensure instruction ends with punctuation
        if instruction:
            instruction = instruction.strip()
            if instruction and not unicodedata.category(instruction[-1]).startswith('P'):
                instruction = instruction + '.'

        # Initialize conversation with system prompts
        content = []
        conversation = [
            {"role": "system", "content": [
                {"type": "text", "text": instruction or self.default_instruction}]},
            {"role": "user", "content": content}
        ]

        # Add text, image, or video content to conversation
        if not text and not image and not video:
            content.append({'type': 'text', 'text': "NULL"})
            return conversation

        if video:
            video_content = None
            video_kwargs = {'total_pixels': self.total_pixels}
            if isinstance(video, list):
                video_content = video
                if self.num_frames is not None or self.max_frames is not None:
                    video_content = sample_frames(
                        video_content, self.num_frames, self.max_frames)
                video_content = [
                    ('file://' + ele if isinstance(ele, str) else ele)
                    for ele in video_content
                ]
            elif isinstance(video, str):
                video_content = video if video.startswith(
                    ('http://', 'https://')) else 'file://' + video
                video_kwargs = {'fps': fps or self.fps,
                                'max_frames': max_frames or self.max_frames, }
            else:
                raise TypeError(f"Unrecognized video type: {type(video)}")

            # Add video input details to content
            if video_content:
                content.append({
                    'type': 'video', 'video': video_content,
                    **video_kwargs
                })

        if image:
            image_content = None
            if isinstance(image, Image.Image):
                image_content = image
            elif isinstance(image, str):
                image_content = image if image.startswith(
                    ('http', 'oss')) else 'file://' + image
            else:
                raise TypeError(f"Unrecognized image type: {type(image)}")

            # Add image input details to content
            if image_content:
                content.append({
                    'type': 'image', 'image': image_content,
                    "min_pixels": self.min_pixels,
                    "max_pixels": self.max_pixels
                })

        if text:
            content.append({'type': 'text', 'text': text})

        return conversation

    # Preprocess input conversations for model consumption
    def _preprocess_inputs(self, conversations: List[List[Dict]]) -> Dict[str, torch.Tensor]:
        text = self.processor.apply_chat_template(
            conversations, add_generation_prompt=True, tokenize=False
        )

        try:
            images, video_inputs, video_kwargs = process_vision_info(
                conversations, image_patch_size=16,
                return_video_metadata=True, return_video_kwargs=True
            )
        except Exception as e:
            logger.error(f"Error in processing vision info: {e}")
            images = None
            video_inputs = None
            video_kwargs = {'do_sample_frames': False}
            text = self.processor.apply_chat_template(
                [{'role': 'user', 'content': [{'type': 'text', 'text': 'NULL'}]}],
                add_generation_prompt=True, tokenize=False
            )

        if video_inputs is not None:
            videos, video_metadata = zip(*video_inputs)
            videos = list(videos)
            video_metadata = list(video_metadata)
        else:
            videos, video_metadata = None, None

        # Handle case where Qwen3VLProcessor is not available and we use wrapper?
        # Assuming self.processor is capable
        inputs = self.processor(
            text=text, images=images, videos=videos, video_metadata=video_metadata, truncation=False,
            padding=True, do_resize=False, return_tensors='pt',
            **video_kwargs
        )
        return inputs

    # Pool the last hidden state by attention mask for embeddings
    @staticmethod
    def _pooling_last(hidden_state: torch.Tensor, attention_mask: torch.Tensor) -> torch.Tensor:
        flipped_tensor = attention_mask.flip(dims=[1])
        last_one_positions = flipped_tensor.argmax(dim=1)
        col = attention_mask.shape[1] - last_one_positions - 1
        row = torch.arange(hidden_state.shape[0], device=hidden_state.device)
        return hidden_state[row, col]

    # Process inputs to generate normalized embeddings
    def process(self, inputs: List[Dict[str, Any]], normalize: bool = True) -> torch.Tensor:
        conversations = [self.format_model_input(
            text=ele.get('text'),
            image=ele.get('image'),
            video=ele.get('video'),
            instruction=ele.get('instruction'),
            fps=ele.get('fps'),
            max_frames=ele.get('max_frames')
        ) for ele in inputs]

        processed_inputs = self._preprocess_inputs(conversations)
        processed_inputs = {k: v.to(self.model.device)
                            for k, v in processed_inputs.items()}

        # Identify device and use appropriate autocast
        device_type = self.model.device.type
        autocast_kwargs = {"device_type": device_type}

        # Adjust autocast for CPU/MPS/CUDA
        if device_type == "cpu":
            # Autocast on CPU usually requires bfloat16 for speedup
            cpu_bf16_supported = False
            try:
                cpu_module = getattr(torch, "cpu", None)
                bf16_probe = getattr(cpu_module, "is_bf16_supported", None)
                if callable(bf16_probe):
                    cpu_bf16_supported = bool(bf16_probe())
            except Exception:
                cpu_bf16_supported = False

            autocast_kwargs["dtype"] = torch.bfloat16 if cpu_bf16_supported else torch.float32
        elif device_type == "mps":
            # MPS doesn't support traditional autocast as well as CUDA
            autocast_kwargs = {}

        with torch.inference_mode():
            # Apply autocast if not MPS (which has mixed support)
            if device_type in ["cuda", "cpu"]:
                with torch.autocast(**autocast_kwargs):
                    outputs = self.forward(processed_inputs)
            else:
                outputs = self.forward(processed_inputs)

            embeddings = self._pooling_last(
                outputs['last_hidden_state'], outputs['attention_mask'])

        # Normalize the embeddings if specified
        if normalize:
            embeddings = F.normalize(embeddings, p=2, dim=-1)

        return embeddings


class CLIPEmbedder():
    def __init__(self, model_name_or_path: str):
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model_name = model_name_or_path

        local_only = Qwen3VLEmbedder._is_model_cached(model_name_or_path)
        if local_only:
            logger.info("CLIP model found in local cache — skipping HF Hub checks")

        self.processor = AutoProcessor.from_pretrained(
            model_name_or_path,
            trust_remote_code=True,
            local_files_only=local_only,
        )
        self.model = CLIPModel.from_pretrained(
            model_name_or_path,
            trust_remote_code=True,
            local_files_only=local_only,
        ).to(device)
        self.model.eval()

    def _to_device(self, inputs: Dict[str, Any]) -> Dict[str, Any]:
        return {
            key: value.to(self.model.device) if hasattr(value, "to") else value
            for key, value in inputs.items()
        }

    def _as_feature_tensor(self, output: Any) -> torch.Tensor:
        if isinstance(output, torch.Tensor):
            return output

        for attr in (
            "text_embeds",
            "image_embeds",
            "pooler_output",
            "last_hidden_state",
        ):
            value = getattr(output, attr, None)
            if isinstance(value, torch.Tensor):
                if attr == "last_hidden_state" and value.ndim >= 3:
                    return value[:, 0, :]
                return value

        if isinstance(output, (list, tuple)) and output:
            first = output[0]
            if isinstance(first, torch.Tensor):
                if first.ndim >= 3:
                    return first[:, 0, :]
                return first

        raise TypeError(f"Unsupported CLIP output type: {type(output)}")

    @torch.no_grad()
    def encode_text(self, text: str) -> np.ndarray:
        inputs = self.processor(
            text=[text],
            padding=True,
            truncation=True,
            return_tensors="pt",
        )
        inputs = self._to_device(inputs)
        features = self._as_feature_tensor(self.model.get_text_features(**inputs))
        features = F.normalize(features, p=2, dim=-1)
        return features[0].cpu().float().numpy()

    @torch.no_grad()
    def encode_image(self, image: Image.Image) -> np.ndarray:
        inputs = self.processor(images=[image], return_tensors="pt")
        inputs = self._to_device(inputs)
        features = self._as_feature_tensor(self.model.get_image_features(**inputs))
        features = F.normalize(features, p=2, dim=-1)
        return features[0].cpu().float().numpy()

    @torch.no_grad()
    def encode_image_batch(self, images: List[Image.Image]) -> np.ndarray:
        inputs = self.processor(images=images, return_tensors="pt")
        inputs = self._to_device(inputs)
        features = self._as_feature_tensor(self.model.get_image_features(**inputs))
        features = F.normalize(features, p=2, dim=-1)
        return features.cpu().float().numpy()


# --- Integration with Plugin Interface ---

def get_device():
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


def _model_kind(model_name: str) -> str:
    name = (model_name or "").lower()
    if "clip" in name:
        return "clip"
    return "qwen"


def _decode_video_frames_for_clip(video_path: str, max_frames: int = 8) -> List[Image.Image]:
    if "av" not in globals():
        return []
    if not os.path.exists(video_path):
        return []

    try:
        container = av.open(video_path)
        stream = container.streams.video[0]
        total_frames = stream.frames or 0

        frame_indices = None
        if total_frames > 0:
            sample_count = min(max_frames, total_frames)
            frame_indices = set(np.linspace(0, total_frames - 1, sample_count, dtype=int).tolist())

        frames: List[Image.Image] = []
        for idx, frame in enumerate(container.decode(video=0)):
            if frame_indices is not None and idx not in frame_indices:
                continue
            frames.append(frame.to_image().convert("RGB"))
            if len(frames) >= max_frames:
                break

        container.close()
        return frames
    except Exception as exc:
        logger.warning("Failed to decode video for CLIP embedding (%s): %s", video_path, exc)
        return []


def unload_model():
    global _embedder
    with _lock:
        if _embedder is not None:
            logger.info("Unloading Qwen3VLEmbedder...")
            if _resource_manager:
                from embeddr_core.services.resource_manager import ResourceStatus
                _resource_manager.update_resource(
                    f"model:{MODEL_NAME}", status=ResourceStatus.UNLOADING)

            del _embedder
            _embedder = None
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            if torch.backends.mps.is_available():
                torch.mps.empty_cache()
            gc.collect()

            if _resource_manager:
                from embeddr_core.services.resource_manager import ResourceStatus
                _resource_manager.update_resource(
                    f"model:{MODEL_NAME}", status=ResourceStatus.IDLE, memory_usage_bytes=0)

            logger.info("Model unloaded.")


def get_loaded_model_name():
    global _embedder
    if _embedder is not None:
        return _embedder.model_name
    return None


def load_embedder(model_name: str = MODEL_NAME) -> Qwen3VLEmbedder:
    global _embedder

    if _embedder is None or _embedder.model_name != model_name:
        with _lock:
            if _embedder is None or _embedder.model_name != model_name:
                if _embedder is not None:
                    unload_model()

                logger.info(f"Loading Qwen3VLEmbedder: {model_name}")
                if _resource_manager:
                    from embeddr_core.services.resource_manager import ResourceStatus
                    _resource_manager.update_resource(
                        f"model:{model_name}", status=ResourceStatus.LOADING)

                try:
                    if _model_kind(model_name) == "clip":
                        _embedder = CLIPEmbedder(model_name_or_path=model_name)
                    else:
                        _embedder = Qwen3VLEmbedder(model_name_or_path=model_name)

                    if _resource_manager:
                        from embeddr_core.services.resource_manager import ResourceStatus
                        # 2B parameters in FP16 is roughly 4GB. Plus some overhead.
                        # In future we can try to measure this more precisely.
                        mem_est = 4.5 * 1024 * 1024 * 1024
                        device = get_device()
                        _resource_manager.update_resource(
                            f"model:{model_name}",
                            status=ResourceStatus.LOADED,
                            memory_usage_bytes=int(mem_est),
                            device=device
                        )

                    logger.info(f"Loaded.")
                except Exception as e:
                    logger.error(f"Failed to initialize Qwen3VLEmbedder: {e}")
                    raise e

    return _embedder


def get_text_embedding(text: str, model_name: str = MODEL_NAME) -> np.ndarray:
    embedder = load_embedder(model_name)
    if hasattr(embedder, "encode_text"):
        return embedder.encode_text(text)

    inputs = [{'text': text}]

    with torch.inference_mode():
        embedding = embedder.process(inputs)
        # Ensure it's on CPU and numpy
        return embedding.cpu().float().numpy().flatten()


def get_image_embedding(image_bytes: bytes, model_name: str = MODEL_NAME) -> np.ndarray:
    embedder = load_embedder(model_name)
    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")

    if hasattr(embedder, "encode_image"):
        return embedder.encode_image(image)

    # Fast pre-resize
    if image.width > 1024 or image.height > 1024:
        image.thumbnail((1024, 1024), Image.Resampling.BILINEAR)

    inputs = [{'image': image}]

    with torch.inference_mode():
        embedding = embedder.process(inputs)
        return embedding.cpu().float().numpy().flatten()


def get_image_embeddings_batch(
    image_bytes_list: list[bytes], model_name: str = MODEL_NAME
) -> list[np.ndarray | None]:

    embedder = load_embedder(model_name)

    # Prepare inputs
    inputs = []
    indices = []

    for idx, img_bytes in enumerate(image_bytes_list):
        try:
            img = Image.open(io.BytesIO(img_bytes)).convert("RGB")

            # Fast pre-resize to prevent OOM and speed up preprocessing
            # Especially important if artifact-level thumbnails haven't been generated yet.
            if img.width > 1024 or img.height > 1024:
                img.thumbnail((1024, 1024), Image.Resampling.BILINEAR)

            inputs.append({'image': img})
            indices.append(idx)
        except Exception:
            pass

    if not inputs:
        return [None] * len(image_bytes_list)

    if hasattr(embedder, "encode_image_batch"):
        try:
            embeddings_np = embedder.encode_image_batch([entry['image'] for entry in inputs])
            results = [None] * len(image_bytes_list)
            for i, result_idx in enumerate(indices):
                results[result_idx] = embeddings_np[i]
            return results
        except Exception as e:
            logger.error(f"CLIP batch image processing failed: {e}")

    results = [None] * len(image_bytes_list)

    try:
        with torch.no_grad():
            # self.process takes a list of Dicts
            embeddings_tensor = embedder.process(inputs)
            embeddings_np = embeddings_tensor.cpu().float().numpy()

            for i, result_idx in enumerate(indices):
                results[result_idx] = embeddings_np[i]

    except Exception as e:
        logger.error(f"Batch processing failed: {e}")
        # Fallback to sequential
        for idx in indices:
            try:
                results[idx] = get_image_embedding(
                    image_bytes_list[idx], model_name)
            except Exception:
                pass

    return results


def get_video_embedding(video_path: str, model_name: str = MODEL_NAME) -> np.ndarray:
    embedder = load_embedder(model_name)

    if hasattr(embedder, "encode_image_batch"):
        frames = _decode_video_frames_for_clip(video_path)
        if not frames:
            raise RuntimeError(f"No decodable video frames for CLIP embedding: {video_path}")
        vectors = embedder.encode_image_batch(frames)
        return np.mean(vectors, axis=0)

    inputs = [{'video': video_path}]

    with torch.inference_mode():
        embedding = embedder.process(inputs)
        return embedding.cpu().float().numpy().flatten()


def get_video_embeddings_batch(
    video_path_list: list[str], model_name: str = MODEL_NAME
) -> list[np.ndarray | None]:
    embedder = load_embedder(model_name)

    if hasattr(embedder, "encode_image_batch"):
        results = [None] * len(video_path_list)
        for idx, v_path in enumerate(video_path_list):
            try:
                results[idx] = get_video_embedding(v_path, model_name)
            except Exception:
                results[idx] = None
        return results

    # Prepare inputs
    inputs = []
    indices = []

    for idx, v_path in enumerate(video_path_list):
        if os.path.exists(v_path):
            inputs.append({'video': v_path})
            indices.append(idx)

    if not inputs:
        return [None] * len(video_path_list)

    results = [None] * len(video_path_list)

    try:
        with torch.no_grad():
            embeddings_tensor = embedder.process(inputs)
            embeddings_np = embeddings_tensor.cpu().float().numpy()

            for i, result_idx in enumerate(indices):
                results[result_idx] = embeddings_np[i]
    except Exception as e:
        logger.error(f"Batch video processing failed: {e}")
        # Fallback to sequential
        for idx in indices:
            try:
                results[idx] = get_video_embedding(
                    video_path_list[idx], model_name)
            except Exception:
                pass

    return results
