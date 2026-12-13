"""Kokoro-82M loader, style-embedding extractor, and synthesis helper."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Iterable

import numpy as np
from kokoro_onnx import Kokoro

from vaani_training.config import (
    DEFAULT_KOKORO_MODEL_PATH,
    DEFAULT_KOKORO_VOICES_PATH,
    SAMPLE_RATE,
    STYLE_DIM,
    STYLE_SLOTS,
)

# Normalized language code mapping accepted by kokoro_onnx Tokenizer.phonemize
KOKORO_LANG_MAP = {
    "en": "en-us",
    "en-us": "en-us",
    "en_us": "en-us",
    "en-gb": "en-gb",
    "en_gb": "en-gb",
    "hi": "hi",
    "hi-in": "hi",
    "es": "es",
    "fr": "fr-fr",
    "fr-fr": "fr-fr",
    "it": "it",
    "ja": "ja",
    "pt": "pt-br",
    "pt-br": "pt-br",
    "zh": "cmn",
}


def normalize_kokoro_lang(lang: str) -> str:
    """Map application language codes to kokoro-onnx phonemizer language codes."""
    key = (lang or "en-us").strip().lower()
    return KOKORO_LANG_MAP.get(key, key)


def _load_kokoro_with_pickle_patch(model_path: Path, voices_path: Path) -> Kokoro:
    """Instantiate Kokoro while temporarily allowing pickle in numpy.load."""
    orig_load = np.load

    def patched_load(file, *args, **kwargs):
        kwargs.setdefault("allow_pickle", True)
        res = orig_load(file, *args, **kwargs)
        if isinstance(res, np.ndarray) and res.dtype == object and res.shape == ():
            return res.item()
        return res

    np.load = patched_load
    try:
        return Kokoro(str(model_path), str(voices_path))
    finally:
        np.load = orig_load


@lru_cache(maxsize=2)
def get_kokoro_instance(
    model_path: str | None = None,
    voices_path: str | None = None,
) -> Kokoro:
    """Return a cached singleton Kokoro instance for the given weight paths."""
    mp = Path(model_path or DEFAULT_KOKORO_MODEL_PATH).expanduser().resolve()
    vp = Path(voices_path or DEFAULT_KOKORO_VOICES_PATH).expanduser().resolve()
    if not mp.exists():
        raise FileNotFoundError(f"Kokoro ONNX model not found at {mp}")
    if not vp.exists():
        raise FileNotFoundError(f"Kokoro voices archive not found at {vp}")
    return _load_kokoro_with_pickle_patch(mp, vp)


def resolve_base_style_tensor(
    kokoro: Kokoro,
    base_voice: str,
    blend_voices: Iterable[dict] | None = None,
) -> np.ndarray:
    """Return a float32 (510, 1, 256) style tensor for a base voice or blend."""
    specs = list(blend_voices or [])
    if not specs:
        vec = np.asarray(kokoro.get_voice_style(base_voice), dtype=np.float32)
        return _ensure_style_tensor(vec)

    total_w = sum(float(s["weight"]) for s in specs)
    if total_w <= 0:
        raise ValueError("blend_voices weights must sum to a positive value")

    accum = np.zeros((STYLE_SLOTS, 1, STYLE_DIM), dtype=np.float32)
    for spec in specs:
        vid = spec.get("voiceId") or spec.get("voice_id")
        w = float(spec["weight"]) / total_w
        vec = _ensure_style_tensor(np.asarray(kokoro.get_voice_style(vid), dtype=np.float32))
        accum += vec * w
    return accum.astype(np.float32)


def _ensure_style_tensor(vec: np.ndarray) -> np.ndarray:
    """Normalize a 1D (256,), 2D (1, 256), or 3D (510, 1, 256) style array."""
    arr = np.asarray(vec, dtype=np.float32)
    if arr.shape == (STYLE_SLOTS, 1, STYLE_DIM):
        return arr
    if arr.shape == (STYLE_DIM,):
        return np.broadcast_to(arr.reshape(1, 1, STYLE_DIM), (STYLE_SLOTS, 1, STYLE_DIM)).copy()
    if arr.shape == (1, STYLE_DIM):
        return np.broadcast_to(arr.reshape(1, 1, STYLE_DIM), (STYLE_SLOTS, 1, STYLE_DIM)).copy()
    raise ValueError(f"Unexpected Kokoro style shape {arr.shape}; expected ({STYLE_SLOTS}, 1, {STYLE_DIM})")


def synthesize_kokoro(
    text: str,
    voice: str | np.ndarray,
    lang: str = "en-us",
    speed: float = 1.0,
    model_path: str | None = None,
    voices_path: str | None = None,
) -> tuple[np.ndarray, int]:
    """Synthesize speech audio with Kokoro-82M at 24 kHz float32."""
    kokoro = get_kokoro_instance(model_path, voices_path)
    clamped_speed = float(np.clip(speed, 0.5, 2.0))
    voice_arg: str | np.ndarray
    if isinstance(voice, np.ndarray):
        voice_arg = _ensure_style_tensor(voice)
    else:
        voice_arg = voice
    audio, sr = kokoro.create(
        text,
        voice=voice_arg,
        speed=clamped_speed,
        lang=normalize_kokoro_lang(lang),
    )
    if sr != SAMPLE_RATE:
        raise ValueError(f"Expected sample rate {SAMPLE_RATE}, got {sr}")
    return np.asarray(audio, dtype=np.float32), int(sr)


def ensure_kokoro_weights_available() -> bool:
    """Return True if local Kokoro ONNX and voices files are present."""
    return (
        Path(os.getenv("KOKORO_MODEL_PATH", DEFAULT_KOKORO_MODEL_PATH)).expanduser().exists()
        and Path(os.getenv("KOKORO_VOICES_PATH", DEFAULT_KOKORO_VOICES_PATH)).expanduser().exists()
    )
