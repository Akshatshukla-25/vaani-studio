"""Engine A (Kokoro-82M) singleton runtime, Aniflow patches, and weighted style blending."""

from __future__ import annotations

import logging
import threading
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro

from .schemas import BlendComponent
from .voices import ALL_ENGINE_A_VOICES, BASE_VOICE_MAP, BLEND_VOICE_MAP

logger = logging.getLogger(__name__)

STYLE_SLOTS = 510
STYLE_DIM = 256
SAMPLE_RATE = 24000
ENGINE_A_MODEL_SLUG = "kokoro-82m-v1.0"

_np_load_lock = threading.Lock()
_original_np_load = None


def _patch_numpy_load() -> None:
    """Temporarily patch numpy.load to allow pickle when loading Kokoro voices."""
    global _original_np_load
    if _original_np_load is None:
        _original_np_load = np.load

        def patched_load(file, *args, **kwargs):
            kwargs["allow_pickle"] = True
            result = _original_np_load(file, *args, **kwargs)
            if isinstance(result, np.ndarray) and result.dtype == object and result.shape == ():
                return result.item()
            return result

        np.load = patched_load


def _unpatch_numpy_load() -> None:
    """Restore original numpy.load after Kokoro loads."""
    global _original_np_load
    if _original_np_load is not None:
        np.load = _original_np_load
        _original_np_load = None


def normalize_style_tensor(style: np.ndarray) -> np.ndarray:
    """Normalize a 1D (256,), 2D (N, 256), or 3D (N, 1, 256) style array to (510, 1, 256) float32."""
    arr = np.asarray(style, dtype=np.float32)
    if arr.ndim == 1:
        if arr.shape[0] != STYLE_DIM:
            raise ValueError(f"Expected 1D style vector of dim {STYLE_DIM}, got {arr.shape}")
        return np.broadcast_to(arr.reshape(1, 1, STYLE_DIM), (STYLE_SLOTS, 1, STYLE_DIM)).copy()

    if arr.ndim == 2:
        if arr.shape == (1, STYLE_DIM):
            return np.broadcast_to(arr.reshape(1, 1, STYLE_DIM), (STYLE_SLOTS, 1, STYLE_DIM)).copy()
        if arr.shape[1] != STYLE_DIM:
            raise ValueError(f"Expected 2D style matrix (_, {STYLE_DIM}), got {arr.shape}")
        arr = arr[:, np.newaxis, :]
    elif arr.ndim == 3:
        if arr.shape[1] != 1 or arr.shape[2] != STYLE_DIM:
            raise ValueError(f"Expected 3D style tensor (_, 1, {STYLE_DIM}), got {arr.shape}")
    else:
        raise ValueError(f"Unsupported style tensor ndim={arr.ndim}, shape={arr.shape}")

    if arr.shape[0] < STYLE_SLOTS:
        pad_count = STYLE_SLOTS - arr.shape[0]
        last = np.repeat(arr[-1:, :, :], pad_count, axis=0)
        arr = np.concatenate([arr, last], axis=0)
    elif arr.shape[0] > STYLE_SLOTS:
        arr = arr[:STYLE_SLOTS, :, :]

    return np.ascontiguousarray(arr, dtype=np.float32)


class KokoroEngineA:
    """Process-wide singleton wrapper around Kokoro-82M ONNX."""

    def __init__(self, model_path: Path, voices_path: Path) -> None:
        self._model_path = Path(model_path)
        self._voices_path = Path(voices_path)
        self._kokoro: Kokoro | None = None
        self._init_lock = threading.Lock()
        # espeak-ng uses process-global C state via ctypes; serialize phonemize only.
        self._phonemize_lock = threading.Lock()
        self._blend_cache: dict[str, np.ndarray] = {}
        self._available_voices: set[str] = set()

    @property
    def is_loaded(self) -> bool:
        return self._kokoro is not None

    @property
    def device(self) -> str:
        if self._kokoro is None:
            return "unloaded"
        providers = self._kokoro.sess.get_providers()
        return providers[0] if providers else "CPUExecutionProvider"

    @property
    def available_base_voices(self) -> set[str]:
        return set(self._available_voices)

    def load(self) -> None:
        """Load the Kokoro singleton once at worker startup."""
        with self._init_lock:
            if self._kokoro is not None:
                return
            if not self._model_path.is_file():
                raise FileNotFoundError(f"Kokoro ONNX model not found: {self._model_path}")
            if not self._voices_path.is_file():
                raise FileNotFoundError(f"Kokoro voices file not found: {self._voices_path}")

            with _np_load_lock:
                _patch_numpy_load()
                try:
                    instance = Kokoro(str(self._model_path), str(self._voices_path))
                finally:
                    _unpatch_numpy_load()

            # Preserve Aniflow's _style_for 1D -> 2D shape guard
            if hasattr(instance, "_style_for"):
                original_style_for = instance._style_for

                def patched_style_for(voice, length):
                    style = original_style_for(voice, length)
                    if getattr(style, "ndim", 0) == 1:
                        style = style.reshape(1, -1)
                    return style

                instance._style_for = patched_style_for

            # Guard kokoro-onnx 0.4.7 _create_audio against 1D indexed style vectors
            if hasattr(instance, "_create_audio"):
                original_create_audio = instance._create_audio

                def safe_create_audio(phonemes: str, voice: np.ndarray, speed: float):
                    arr = np.asarray(voice, dtype=np.float32)
                    if arr.ndim == 1 or (arr.ndim == 2 and arr.shape[0] != STYLE_SLOTS):
                        arr = normalize_style_tensor(arr)
                    elif arr.ndim == 2 and arr.shape == (STYLE_SLOTS, STYLE_DIM):
                        arr = arr[:, np.newaxis, :]
                    return original_create_audio(phonemes, arr, speed)

                instance._create_audio = safe_create_audio

            self._kokoro = instance
            self._available_voices = set(instance.get_voices())

            # Precompute the 3 Manhwa blends once at startup
            for blend_slug, spec in BLEND_VOICE_MAP.items():
                if spec.blend_spec:
                    self._blend_cache[blend_slug] = self.compute_weighted_style(
                        list(spec.blend_spec)
                    )

            logger.info(
                "Loaded Kokoro-82M singleton (%d base voices, %d blends, provider=%s)",
                len(self._available_voices),
                len(self._blend_cache),
                self.device,
            )

    def _require_kokoro(self) -> Kokoro:
        if self._kokoro is None:
            raise RuntimeError("Kokoro singleton is not loaded")
        return self._kokoro

    def get_base_style(self, voice_id: str) -> np.ndarray:
        """Return normalized (510, 1, 256) float32 style tensor for an allowlisted base voice."""
        if voice_id not in BASE_VOICE_MAP or voice_id not in self._available_voices:
            raise KeyError(f"Unknown Engine A base voice '{voice_id}'")
        kokoro = self._require_kokoro()
        return normalize_style_tensor(kokoro.get_voice_style(voice_id))

    def compute_weighted_style(self, components: list[tuple[str, float]]) -> np.ndarray:
        """Compute normalized weighted sum over allowlisted Kokoro base voice embeddings."""
        if not components:
            raise ValueError("Blend requires at least one voice component")
        total_weight = sum(float(w) for _, w in components)
        if total_weight <= 0.0:
            raise ValueError("Blend weights must sum to > 0")

        blended: np.ndarray | None = None
        for voice_id, weight in components:
            if voice_id not in BASE_VOICE_MAP or voice_id not in self._available_voices:
                raise KeyError(f"Blend references unknown base voice '{voice_id}'")
            if weight <= 0.0:
                raise ValueError(f"Blend weight for '{voice_id}' must be > 0")
            vec = self.get_base_style(voice_id)
            norm_w = np.float32(float(weight) / total_weight)
            blended = vec * norm_w if blended is None else (blended + vec * norm_w)

        assert blended is not None
        return normalize_style_tensor(blended)

    def resolve_style(
        self,
        voice_id: str | None,
        blend_spec: list[BlendComponent] | None = None,
    ) -> tuple[np.ndarray, str]:
        """Resolve a voice ID, Manhwa blend preset, or dynamic blend_spec to a style tensor."""
        if blend_spec:
            pairs = [(c.voiceId, c.weight) for c in blend_spec]
            resolved_id = voice_id if voice_id and voice_id in ALL_ENGINE_A_VOICES else "custom_blend"
            return self.compute_weighted_style(pairs), resolved_id

        if not voice_id:
            raise ValueError("voice_id or blend_spec is required for Engine A synthesis")

        if voice_id in self._blend_cache:
            return self._blend_cache[voice_id], voice_id

        if voice_id in BASE_VOICE_MAP and voice_id in self._available_voices:
            return self.get_base_style(voice_id), voice_id

        raise KeyError(f"Voice '{voice_id}' is not in the Engine A allowlist")

    def synthesize_with_style(
        self,
        text: str,
        style_tensor: np.ndarray,
        *,
        lang: str = "en-us",
        speed: float = 1.0,
    ) -> tuple[np.ndarray, int]:
        """Run thread-safe phonemization + ONNX Runtime inference for a style tensor."""
        kokoro = self._require_kokoro()
        if speed < 0.5 or speed > 2.0:
            raise ValueError("speed must be between 0.5 and 2.0")

        style = normalize_style_tensor(style_tensor)
        with self._phonemize_lock:
            phonemes = kokoro.tokenizer.phonemize(text, lang)

        if not phonemes or not phonemes.strip():
            raise ValueError(
                f"Input text produced no speakable phonemes for language '{lang}'"
            )

        audio, sr = kokoro.create(
            phonemes,
            voice=style,
            speed=float(speed),
            lang=lang,
            is_phonemes=True,
        )
        return np.asarray(audio, dtype=np.float32).reshape(-1), int(sr)
