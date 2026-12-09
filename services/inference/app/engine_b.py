"""Engine B (Vaani fine-tuned checkpoints): safe bundle loading, runtime registration, and acoustic EQ DSP."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import shutil
import threading
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import numpy as np

from .config import Settings
from .engine_a import STYLE_DIM, STYLE_SLOTS, KokoroEngineA, normalize_style_tensor
from .schemas import BlendComponent, RegisterModelRequest
from .security import (
    safe_extract_tar_gz,
    safe_join_under,
    validate_identifier,
    validate_storage_key,
)
from .storage import StorageService
from .voices import CANONICAL_MODEL_LANGUAGES, infer_language_from_voice, normalize_espeak_lang

logger = logging.getLogger(__name__)

DEFAULT_EQ_FREQS_HZ: tuple[float, ...] = (
    80.0,
    125.0,
    200.0,
    315.0,
    500.0,
    800.0,
    1250.0,
    2000.0,
    2800.0,
    3500.0,
    4500.0,
    5600.0,
    7000.0,
    8500.0,
    10000.0,
    11500.0,
)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def save_deterministic_npz(path: Path, arrays: dict[str, np.ndarray]) -> Path:
    """Write a deterministic uncompressed/deflated .npz archive without pickle."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for key in sorted(arrays.keys()):
            buf = io.BytesIO()
            np.lib.format.write_array(
                buf, np.asarray(arrays[key], dtype=np.float32), allow_pickle=False
            )
            zinfo = zipfile.ZipInfo(filename=f"{key}.npy", date_time=(2026, 1, 1, 0, 0, 0))
            zinfo.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zinfo, buf.getvalue())
    return path


def apply_acoustic_eq(
    audio: np.ndarray,
    sample_rate: int,
    eq_freq_hz: np.ndarray,
    eq_gains_db: np.ndarray,
    output_gain_db: float = 0.0,
) -> np.ndarray:
    """Apply smooth log10-frequency rFFT spectral EQ and soft peak protection (vaani-engine-b-v1)."""
    x = np.asarray(audio, dtype=np.float32).reshape(-1)
    if x.size == 0:
        return x

    gains = np.clip(np.asarray(eq_gains_db, dtype=np.float64), -6.0, 6.0)
    anchors = np.asarray(eq_freq_hz, dtype=np.float64)
    if anchors.size == 0 or gains.size != anchors.size:
        return x

    if np.allclose(gains, 0.0, atol=1e-4) and abs(output_gain_db) < 1e-4:
        return x

    n = x.size
    spec = np.fft.rfft(x.astype(np.float64))
    rfft_freqs = np.fft.rfftfreq(n, d=1.0 / float(sample_rate))

    log_rfft = np.log10(np.maximum(rfft_freqs[1:], max(1.0, float(anchors[0]))))
    log_anchors = np.log10(np.maximum(anchors, 1.0))
    interp_db = np.interp(log_rfft, log_anchors, gains)

    curve = np.ones_like(rfft_freqs, dtype=np.float64)
    curve[1:] = 10.0 ** ((interp_db + float(output_gain_db)) / 20.0)
    curve[0] = 0.0  # remove DC cleanly

    y = np.fft.irfft(spec * curve, n=n).astype(np.float32)
    peak = float(np.max(np.abs(y)))
    if peak > 0.98:
        y = (0.98 * np.tanh((y / max(peak, 1e-6)) * 1.15) / np.tanh(1.15)).astype(np.float32)
    return y


@dataclass
class EngineBModel:
    """Loaded Engine B checkpoint bundle ready for inference."""

    slug: str
    voice_slug: str
    display_name: str
    description: str
    version: str
    base_model: str
    base_voice: str
    language: str
    supported_languages: list[str]
    gender: Literal["FEMALE", "MALE", "NEUTRAL"]
    voice_style: str
    status: str
    storage_key: str | None
    checksum_sha256: str | None
    style_vector: np.ndarray        # (510, 1, 256) float32
    style_delta: np.ndarray         # (510, 1, 256) float32
    eq_freq_hz: np.ndarray          # (K,) float32
    eq_gains_db: np.ndarray         # (K,) float32
    speed_multiplier: float = 1.0
    pitch_shift_semitones: float = 0.0
    target_lufs: float = -16.0
    output_gain_db: float = 0.0
    style_alpha: float = 1.0
    bundle_dir: Path | None = field(default=None)


ENGINE_B_VOICE_BASE_FALLBACKS: dict[str, str] = {
    "vaani_editorial_v1": "am_adam",
    "vaani_hindi_warm_v1": "hf_alpha",
}


class EngineBRegistry:
    """Thread-safe allowlisted registry for Engine B checkpoints and runtime registration."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = threading.RLock()
        self._models: dict[str, EngineBModel] = {}
        self._voice_to_model: dict[str, str] = {}

    def list_models(self) -> list[EngineBModel]:
        with self._lock:
            return list(self._models.values())

    def get_model(self, slug: str) -> EngineBModel | None:
        with self._lock:
            return self._models.get(slug)

    def get_model_for_voice(self, voice_slug: str) -> EngineBModel | None:
        with self._lock:
            model_slug = self._voice_to_model.get(voice_slug)
            if not model_slug:
                return None
            return self._models.get(model_slug)

    def load_initial(self) -> None:
        """Load allowlisted checkpoint bundles present in CHECKPOINT_REGISTRY_DIR at startup."""
        reg_dir = self._settings.checkpoint_registry_dir
        reg_dir.mkdir(parents=True, exist_ok=True)
        for child in sorted(reg_dir.iterdir()):
            if not child.is_dir():
                continue
            try:
                slug = validate_identifier(child.name, "checkpoint_dir", strict_slug=True)
            except ValueError:
                logger.warning("Skipping non-allowlisted checkpoint directory: %s", child.name)
                continue
            if (child / "config.json").is_file() and (child / "weights.npz").is_file():
                try:
                    model = self._load_from_dir(child, default_slug=slug)
                    self._store_model(model)
                    logger.info("Loaded Engine B checkpoint '%s' (voice=%s)", model.slug, model.voice_slug)
                except Exception as exc:
                    logger.error("Failed loading Engine B checkpoint '%s': %s", slug, exc)

    def _store_model(self, model: EngineBModel) -> None:
        with self._lock:
            self._models[model.slug] = model
            self._voice_to_model[model.voice_slug] = model.slug

    def _load_from_dir(
        self,
        bundle_dir: Path,
        *,
        default_slug: str,
        storage_key_override: str | None = None,
        checksum_override: str | None = None,
    ) -> EngineBModel:
        cfg_path = bundle_dir / "config.json"
        weights_path = bundle_dir / "weights.npz"
        if not cfg_path.is_file() or not weights_path.is_file():
            raise FileNotFoundError(f"Bundle directory '{bundle_dir}' missing config.json or weights.npz")

        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        slug = validate_identifier(
            str(cfg.get("model_slug") or cfg.get("slug") or default_slug),
            "model_slug",
            strict_slug=True,
        )
        base_voice = str(cfg.get("base_voice") or "af_heart")
        voice_slug = validate_identifier(
            str(cfg.get("voice_slug") or slug.replace("-", "_")),
            "voice_slug",
        )
        language = normalize_espeak_lang(
            cfg.get("language"), fallback_voice=base_voice
        )
        raw_langs = cfg.get("supported_languages") or [language]
        supported_langs = []
        for item in raw_langs:
            norm = normalize_espeak_lang(str(item))
            if norm not in supported_langs:
                supported_langs.append(norm)
        if language not in supported_langs:
            supported_langs.insert(0, language)

        with np.load(weights_path, allow_pickle=False) as npz:
            if "style_vector" in npz:
                style_vector = normalize_style_tensor(npz["style_vector"])
            elif "style_vector_256" in npz:
                style_vector = normalize_style_tensor(npz["style_vector_256"])
            else:
                raise ValueError("weights.npz missing 'style_vector'")

            if "style_delta" in npz:
                style_delta = normalize_style_tensor(npz["style_delta"])
            else:
                style_delta = np.zeros((STYLE_SLOTS, 1, STYLE_DIM), dtype=np.float32)

            eq_freq_hz = (
                np.asarray(npz["eq_freq_hz"], dtype=np.float32)
                if "eq_freq_hz" in npz
                else np.asarray(DEFAULT_EQ_FREQS_HZ, dtype=np.float32)
            )
            eq_gains_db = (
                np.asarray(npz["eq_gains_db"], dtype=np.float32)
                if "eq_gains_db" in npz
                else np.zeros_like(eq_freq_hz, dtype=np.float32)
            )
            prosody = (
                np.asarray(npz["prosody_params"], dtype=np.float32).reshape(-1)
                if "prosody_params" in npz
                else np.asarray([1.0, 0.0, -16.0, 0.0], dtype=np.float32)
            )

        acoustic_cfg = cfg.get("acoustic_eq") if isinstance(cfg.get("acoustic_eq"), dict) else {}
        speed_mult = float(
            acoustic_cfg.get("speed_multiplier", prosody[0] if prosody.size >= 1 else 1.0)
        )
        pitch_st = float(
            acoustic_cfg.get("pitch_shift_semitones", prosody[1] if prosody.size >= 2 else 0.0)
        )
        target_lufs = float(
            acoustic_cfg.get("target_lufs", prosody[2] if prosody.size >= 3 else -16.0)
        )
        output_gain_db = float(
            acoustic_cfg.get("output_gain_db", prosody[3] if prosody.size >= 4 else 0.0)
        )
        style_alpha = float(cfg.get("style_alpha", 1.0))

        gender_raw = str(cfg.get("gender") or ("MALE" if base_voice.startswith(("am_", "bm_", "em_", "hm_", "im_", "jm_", "pm_", "zm_")) else "FEMALE")).upper()
        gender: Literal["FEMALE", "MALE", "NEUTRAL"] = (
            gender_raw if gender_raw in ("FEMALE", "MALE", "NEUTRAL") else "NEUTRAL"
        )

        storage_key = storage_key_override or cfg.get("storage_key") or f"checkpoints/{slug}"
        checksum = checksum_override or cfg.get("checksum_sha256") or cfg.get("weights_sha256")

        return EngineBModel(
            slug=slug,
            voice_slug=voice_slug,
            display_name=str(cfg.get("display_name") or slug),
            description=str(cfg.get("description") or f"Fine-tuned Engine B checkpoint ({slug})"),
            version=str(cfg.get("version") or "1.0.0"),
            base_model=str(cfg.get("base_model") or "kokoro-82m-v1.0"),
            base_voice=base_voice,
            language=language,
            supported_languages=supported_langs,
            gender=gender,
            voice_style=str(cfg.get("voice_style") or "Fine-Tuned Studio"),
            status=str(cfg.get("status") or "DEPLOYED"),
            storage_key=storage_key,
            checksum_sha256=checksum,
            style_vector=style_vector,
            style_delta=style_delta,
            eq_freq_hz=eq_freq_hz,
            eq_gains_db=eq_gains_db,
            speed_multiplier=max(0.5, min(2.0, speed_mult)),
            pitch_shift_semitones=max(-6.0, min(6.0, pitch_st)),
            target_lufs=max(-30.0, min(-8.0, target_lufs)),
            output_gain_db=max(-6.0, min(6.0, output_gain_db)),
            style_alpha=max(0.0, min(2.0, style_alpha)),
            bundle_dir=bundle_dir,
        )

    def _fetch_from_safe_local_or_s3(
        self,
        storage_key: str,
        storage: StorageService,
    ) -> bytes:
        """Fetch an artifact safely from S3/local_storage_dir or approved registry/training roots."""
        key = validate_storage_key(storage_key, "storage_key")
        if storage.exists(key):
            return storage.download_bytes(key)

        for root in (
            self._settings.checkpoint_registry_dir,
            self._settings.training_artifacts_dir,
        ):
            if root.exists():
                candidate = safe_join_under(root, key)
                if candidate.is_file():
                    return candidate.read_bytes()

        raise FileNotFoundError(f"Checkpoint artifact not found at storage_key '{key}'")

    def _locate_local_bundle_dir(self, storage_key: str) -> Path | None:
        key = validate_storage_key(storage_key, "storage_key")
        for root in (
            self._settings.local_storage_dir,
            self._settings.checkpoint_registry_dir,
            self._settings.training_artifacts_dir,
        ):
            if not root.exists():
                continue
            candidate = safe_join_under(root, key)
            if candidate.is_dir() and (candidate / "weights.npz").is_file():
                return candidate
        return None

    def register_model(
        self,
        req: RegisterModelRequest,
        kokoro_engine: KokoroEngineA,
        storage: StorageService,
    ) -> EngineBModel:
        """Register and immediately activate an Engine B checkpoint bundle without restart."""
        slug = validate_identifier(req.slug, "slug", strict_slug=True)
        # Validate base_voice against Engine A allowlist
        base_style, _ = kokoro_engine.resolve_style(req.base_voice, None)
        voice_slug = validate_identifier(
            req.voice_slug or slug.replace("-", "_"), "voice_slug"
        )
        default_lang = normalize_espeak_lang(
            req.language, fallback_voice=req.base_voice
        )

        target_dir = safe_join_under(self._settings.checkpoint_registry_dir, slug)
        target_dir.mkdir(parents=True, exist_ok=True)

        computed_checksum: str | None = None

        if req.storage_key:
            key = validate_storage_key(req.storage_key, "storage_key")
            if key.endswith(".tar.gz") or key.endswith(".tgz"):
                archive_bytes = self._fetch_from_safe_local_or_s3(key, storage)
                computed_checksum = sha256_bytes(archive_bytes)
                if req.checksum_sha256 and computed_checksum != req.checksum_sha256:
                    raise ValueError(
                        f"Checksum mismatch for '{key}': expected {req.checksum_sha256}, got {computed_checksum}"
                    )
                extracted = safe_extract_tar_gz(
                    archive_bytes,
                    target_dir,
                    allowed_filenames={"config.json", "weights.npz"},
                )
                if "weights.npz" not in extracted:
                    raise ValueError(f"Checkpoint archive '{key}' did not contain weights.npz")
            elif key.endswith(".npz"):
                weights_bytes = self._fetch_from_safe_local_or_s3(key, storage)
                computed_checksum = sha256_bytes(weights_bytes)
                if req.checksum_sha256 and computed_checksum != req.checksum_sha256:
                    raise ValueError(
                        f"Checksum mismatch for '{key}': expected {req.checksum_sha256}, got {computed_checksum}"
                    )
                (target_dir / "weights.npz").write_bytes(weights_bytes)
                sibling_cfg_key = f"{key.rsplit('/', 1)[0]}/config.json" if "/" in key else "config.json"
                try:
                    cfg_bytes = self._fetch_from_safe_local_or_s3(sibling_cfg_key, storage)
                    (target_dir / "config.json").write_bytes(cfg_bytes)
                except FileNotFoundError:
                    pass
            else:
                local_dir = self._locate_local_bundle_dir(key)
                if local_dir is not None:
                    if local_dir.resolve() != target_dir.resolve():
                        shutil.copy2(local_dir / "weights.npz", target_dir / "weights.npz")
                        if (local_dir / "config.json").is_file():
                            shutil.copy2(local_dir / "config.json", target_dir / "config.json")
                    computed_checksum = sha256_bytes((target_dir / "weights.npz").read_bytes())
                else:
                    weights_bytes = self._fetch_from_safe_local_or_s3(f"{key}/weights.npz", storage)
                    computed_checksum = sha256_bytes(weights_bytes)
                    if req.checksum_sha256 and computed_checksum != req.checksum_sha256:
                        raise ValueError(
                            f"Checksum mismatch for '{key}/weights.npz': expected {req.checksum_sha256}, got {computed_checksum}"
                        )
                    (target_dir / "weights.npz").write_bytes(weights_bytes)
                    try:
                        cfg_bytes = self._fetch_from_safe_local_or_s3(f"{key}/config.json", storage)
                        (target_dir / "config.json").write_bytes(cfg_bytes)
                    except FileNotFoundError:
                        pass

        # Synthesize or merge config.json and weights.npz when inline style_params provided
        style_params = req.style_params or {}
        weights_file = target_dir / "weights.npz"
        cfg_file = target_dir / "config.json"

        existing_cfg: dict[str, Any] = {}
        if cfg_file.is_file():
            existing_cfg = json.loads(cfg_file.read_text(encoding="utf-8"))

        if not weights_file.is_file():
            # Build weights.npz from base_voice + style_params
            if "style_delta" in style_params:
                delta = normalize_style_tensor(np.asarray(style_params["style_delta"], dtype=np.float32))
            else:
                delta = np.zeros((STYLE_SLOTS, 1, STYLE_DIM), dtype=np.float32)

            if "style_vector" in style_params:
                vec = normalize_style_tensor(np.asarray(style_params["style_vector"], dtype=np.float32))
            else:
                vec = normalize_style_tensor(base_style + delta)

            eq_freqs = np.asarray(
                style_params.get("eq_freq_hz") or DEFAULT_EQ_FREQS_HZ, dtype=np.float32
            )
            eq_gains = np.asarray(
                style_params.get("eq_gains_db") or np.zeros_like(eq_freqs), dtype=np.float32
            )
            prosody = np.asarray(
                [
                    float(style_params.get("speed_multiplier", 1.0)),
                    float(style_params.get("pitch_shift_semitones", 0.0)),
                    float(style_params.get("target_lufs", -16.0)),
                    float(style_params.get("output_gain_db", 0.0)),
                ],
                dtype=np.float32,
            )
            save_deterministic_npz(
                weights_file,
                {
                    "style_vector": vec,
                    "style_vector_256": vec[0, 0, :].astype(np.float32),
                    "style_delta": delta,
                    "eq_freq_hz": eq_freqs,
                    "eq_gains_db": eq_gains,
                    "prosody_params": prosody,
                },
            )
            computed_checksum = computed_checksum or sha256_bytes(weights_file.read_bytes())
        elif style_params:
            # Allow inline style_params overrides over an existing weights.npz
            with np.load(weights_file, allow_pickle=False) as npz:
                arrays = {k: np.asarray(npz[k], dtype=np.float32) for k in npz.files}
            if "eq_freq_hz" in style_params:
                arrays["eq_freq_hz"] = np.asarray(style_params["eq_freq_hz"], dtype=np.float32)
            if "eq_gains_db" in style_params:
                arrays["eq_gains_db"] = np.asarray(style_params["eq_gains_db"], dtype=np.float32)
            if any(
                k in style_params
                for k in ("speed_multiplier", "pitch_shift_semitones", "target_lufs", "output_gain_db")
            ):
                prev = arrays.get(
                    "prosody_params",
                    np.asarray([1.0, 0.0, -16.0, 0.0], dtype=np.float32),
                )
                arrays["prosody_params"] = np.asarray(
                    [
                        float(style_params.get("speed_multiplier", prev[0])),
                        float(style_params.get("pitch_shift_semitones", prev[1])),
                        float(style_params.get("target_lufs", prev[2])),
                        float(style_params.get("output_gain_db", prev[3])),
                    ],
                    dtype=np.float32,
                )
            save_deterministic_npz(weights_file, arrays)

        merged_langs = req.supported_languages or existing_cfg.get("supported_languages") or [
            default_lang,
            "en-us",
            "en-gb",
            "hi",
        ]
        normalized_langs: list[str] = []
        for lang_item in merged_langs:
            norm = normalize_espeak_lang(str(lang_item))
            if norm not in normalized_langs:
                normalized_langs.append(norm)
        if default_lang not in normalized_langs:
            normalized_langs.insert(0, default_lang)

        merged_cfg: dict[str, Any] = {
            **existing_cfg,
            "format_version": "vaani-engine-b-v1",
            "model_slug": slug,
            "voice_slug": voice_slug,
            "display_name": req.display_name or existing_cfg.get("display_name") or slug,
            "description": req.description or existing_cfg.get("description") or f"Registered Engine B model ({slug})",
            "version": req.version or existing_cfg.get("version") or "1.0.0",
            "base_model": existing_cfg.get("base_model") or "kokoro-82m-v1.0",
            "base_voice": req.base_voice,
            "language": default_lang,
            "supported_languages": normalized_langs,
            "status": req.status,
            "storage_key": req.storage_key or existing_cfg.get("storage_key") or f"checkpoints/{slug}",
            "checksum_sha256": req.checksum_sha256 or computed_checksum or existing_cfg.get("checksum_sha256"),
            "style_alpha": float(style_params.get("style_alpha", existing_cfg.get("style_alpha", 1.0))),
        }
        if "acoustic_eq" in style_params and isinstance(style_params["acoustic_eq"], dict):
            merged_cfg["acoustic_eq"] = {
                **(existing_cfg.get("acoustic_eq") or {}),
                **style_params["acoustic_eq"],
            }
        elif any(
            k in style_params
            for k in ("speed_multiplier", "pitch_shift_semitones", "target_lufs", "output_gain_db")
        ):
            prev_eq = existing_cfg.get("acoustic_eq") or {}
            merged_cfg["acoustic_eq"] = {
                **prev_eq,
                **{
                    k: style_params[k]
                    for k in ("speed_multiplier", "pitch_shift_semitones", "target_lufs", "output_gain_db")
                    if k in style_params
                },
            }

        cfg_file.write_text(json.dumps(merged_cfg, indent=2, sort_keys=True) + "\n", encoding="utf-8")

        model = self._load_from_dir(
            target_dir,
            default_slug=slug,
            storage_key_override=merged_cfg["storage_key"],
            checksum_override=merged_cfg["checksum_sha256"],
        )
        self._store_model(model)
        logger.info("Dynamically registered Engine B model '%s' (voice=%s)", model.slug, model.voice_slug)
        return model

    def resolve_style_for_request(
        self,
        model: EngineBModel,
        voice_id: str | None,
        blend_spec: list[BlendComponent] | None,
        kokoro_engine: KokoroEngineA,
    ) -> tuple[np.ndarray, str]:
        """Resolve style tensor for Engine B synthesis (checkpoint vector or adapted Kokoro base)."""
        if blend_spec:
            base_tensor, _ = kokoro_engine.resolve_style(None, blend_spec)
            adapted = normalize_style_tensor(base_tensor + model.style_alpha * model.style_delta)
            return adapted, voice_id or model.voice_slug

        if not voice_id or voice_id in (model.voice_slug, model.slug, model.base_voice):
            return model.style_vector, model.voice_slug

        if voice_id in ENGINE_B_VOICE_BASE_FALLBACKS:
            fallback_base = ENGINE_B_VOICE_BASE_FALLBACKS[voice_id]
            base_tensor, _ = kokoro_engine.resolve_style(fallback_base, None)
            adapted = normalize_style_tensor(base_tensor + model.style_alpha * model.style_delta)
            return adapted, voice_id

        base_tensor, resolved_voice = kokoro_engine.resolve_style(voice_id, None)
        adapted = normalize_style_tensor(base_tensor + model.style_alpha * model.style_delta)
        return adapted, resolved_voice

    def synthesize(
        self,
        model: EngineBModel,
        text: str,
        *,
        voice_id: str | None,
        blend_spec: list[BlendComponent] | None,
        lang: str,
        speed: float,
        kokoro_engine: KokoroEngineA,
    ) -> tuple[np.ndarray, int, str]:
        """Synthesize audio with Engine B fine-tuned style vector + spectral/prosody shaping."""
        style_tensor, resolved_voice = self.resolve_style_for_request(
            model, voice_id, blend_spec, kokoro_engine
        )
        effective_speed = max(0.5, min(2.0, float(speed) * model.speed_multiplier))
        raw_audio, sr = kokoro_engine.synthesize_with_style(
            text,
            style_tensor,
            lang=lang,
            speed=effective_speed,
        )
        shaped = apply_acoustic_eq(
            raw_audio,
            sample_rate=sr,
            eq_freq_hz=model.eq_freq_hz,
            eq_gains_db=model.eq_gains_db,
            output_gain_db=model.output_gain_db,
        )
        return shaped, sr, resolved_voice
