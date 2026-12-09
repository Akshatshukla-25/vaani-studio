"""Synthesis orchestration service with bounded concurrency and unified Engine A/B routing."""

from __future__ import annotations

import asyncio
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

from .audio_processing import postprocess_audio
from .config import Settings
from .engine_a import ENGINE_A_MODEL_SLUG, KokoroEngineA
from .engine_b import EngineBRegistry
from .schemas import (
    BlendComponent,
    HealthResponse,
    ModelDescriptor,
    ModelsResponse,
    RegisterModelRequest,
    RegisterModelResponse,
    SynthesizeRequest,
    SynthesizeResponse,
    VoiceDescriptor,
    VoicesResponse,
)
from .security import validate_storage_key
from .storage import StorageService
from .voices import (
    ANIFLOW_BLENDS,
    CANONICAL_MODEL_LANGUAGES,
    KOKORO_BASE_VOICES,
    normalize_espeak_lang,
)


class AllowlistError(LookupError):
    """Raised when a valid identifier is not present in the approved model or voice allowlist."""


class InferenceService:
    """Coordinates Kokoro Engine A, Engine B checkpoints, ffmpeg DSP, and S3 storage."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.storage = StorageService(settings)
        self.engine_a = KokoroEngineA(
            model_path=settings.kokoro_model_path,
            voices_path=settings.kokoro_voices_path,
        )
        self.engine_b = EngineBRegistry(settings)
        self._semaphore = asyncio.Semaphore(settings.max_concurrency)
        self._executor = ThreadPoolExecutor(
            max_workers=settings.max_concurrency,
            thread_name_prefix="vaani-tts",
        )

    def startup(self) -> None:
        """Load Kokoro-82M singleton and initial Engine B checkpoints once per worker."""
        self.engine_a.load()
        self.engine_b.load_initial()

    def shutdown(self) -> None:
        """Gracefully shut down worker thread pool."""
        self._executor.shutdown(wait=True, cancel_futures=False)

    def health(self) -> HealthResponse:
        models = self.list_models().models
        voices = self.list_voices().voices
        loaded = self.engine_a.is_loaded
        return HealthResponse(
            status="ok" if loaded else "degraded",
            service="vaani-inference",
            kokoro_loaded=loaded,
            loaded_models=[m.slug for m in models],
            device=self.engine_a.device,
            version="1.0.0",
            voices_count=len(voices),
            models_count=len(models),
            s3_configured=self.storage.is_s3_enabled,
            max_concurrency=self.settings.max_concurrency,
        )

    def list_models(self) -> ModelsResponse:
        models: list[ModelDescriptor] = [
            ModelDescriptor(
                slug=ENGINE_A_MODEL_SLUG,
                engine_type="ENGINE_A",
                base_model=ENGINE_A_MODEL_SLUG,
                version="1.0.0",
                display_name="Kokoro 82M v1.0",
                description="Pretrained Kokoro-82M ONNX multilingual TTS supporting 54 voices and dynamic blends",
                status="DEPLOYED",
                supported_languages=list(CANONICAL_MODEL_LANGUAGES),
                default_voice="af_heart",
                storage_key=None,
                checksum_sha256=None,
            )
        ]
        for m in self.engine_b.list_models():
            models.append(
                ModelDescriptor(
                    slug=m.slug,
                    engine_type="ENGINE_B",
                    base_model=m.base_model,
                    version=m.version,
                    display_name=m.display_name,
                    description=m.description,
                    status=m.status,
                    supported_languages=list(m.supported_languages),
                    default_voice=m.voice_slug,
                    storage_key=m.storage_key,
                    checksum_sha256=m.checksum_sha256,
                )
            )
        return ModelsResponse(models=models, total=len(models))

    def list_voices(self) -> VoicesResponse:
        loaded = self.engine_a.is_loaded
        avail_set = self.engine_a.available_base_voices if loaded else set()
        items: list[VoiceDescriptor] = []

        for v in KOKORO_BASE_VOICES:
            items.append(
                VoiceDescriptor(
                    slug=v.slug,
                    voice_id=v.slug,
                    name=v.name,
                    display_name=v.display_name,
                    engine="ENGINE_A",
                    model_version=ENGINE_A_MODEL_SLUG,
                    language=v.language,
                    espeak_lang=v.language,
                    gender=v.gender,
                    style=v.style,
                    is_blend=False,
                    blend_spec=None,
                    is_featured=v.is_featured,
                    available=(v.slug in avail_set) if loaded else False,
                )
            )

        for b in ANIFLOW_BLENDS:
            blend_components = (
                [BlendComponent(voiceId=vid, weight=w) for vid, w in b.blend_spec]
                if b.blend_spec
                else None
            )
            items.append(
                VoiceDescriptor(
                    slug=b.slug,
                    voice_id=b.slug,
                    name=b.name,
                    display_name=b.display_name,
                    engine="ENGINE_A",
                    model_version=ENGINE_A_MODEL_SLUG,
                    language=b.language,
                    espeak_lang=b.language,
                    gender=b.gender,
                    style=b.style,
                    is_blend=True,
                    blend_spec=blend_components,
                    is_featured=b.is_featured,
                    available=loaded,
                )
            )

        for m in self.engine_b.list_models():
            items.append(
                VoiceDescriptor(
                    slug=m.voice_slug,
                    voice_id=m.voice_slug,
                    name=m.display_name,
                    display_name=m.display_name,
                    engine="ENGINE_B",
                    model_version=m.slug,
                    language=m.language,
                    espeak_lang=m.language,
                    gender=m.gender,
                    style=m.voice_style,
                    is_blend=False,
                    blend_spec=None,
                    is_featured=True,
                    available=loaded,
                )
            )

        return VoicesResponse(voices=items, total=len(items))

    def register_model(self, req: RegisterModelRequest) -> RegisterModelResponse:
        model = self.engine_b.register_model(req, self.engine_a, self.storage)
        return RegisterModelResponse(
            registered=True,
            slug=model.slug,
            engineType="ENGINE_B",
            engine_type="ENGINE_B",
            voice_slug=model.voice_slug,
            base_voice=model.base_voice,
            storage_key=model.storage_key,
            checksum_sha256=model.checksum_sha256,
            supported_languages=list(model.supported_languages),
            status=model.status,
        )

    def _synthesize_blocking(self, req: SynthesizeRequest) -> SynthesizeResponse:
        t0 = time.perf_counter()

        if len(req.text) > self.settings.max_text_chars:
            raise ValueError(
                f"text exceeds maximum allowed length of {self.settings.max_text_chars} characters"
            )

        if req.model_version == ENGINE_A_MODEL_SLUG:
            try:
                style_tensor, resolved_voice = self.engine_a.resolve_style(
                    req.voice_id, req.blend_spec
                )
            except KeyError as exc:
                raise AllowlistError(str(exc)) from exc

            fallback_voice = (
                req.blend_spec[0].voiceId if req.blend_spec else resolved_voice
            )
            espeak_lang = normalize_espeak_lang(
                req.language, fallback_voice=fallback_voice
            )
            raw_audio, sr = self.engine_a.synthesize_with_style(
                req.text,
                style_tensor,
                lang=espeak_lang,
                speed=req.speed,
            )
            target_lufs = -16.0
            pitch_st = 0.0
        else:
            model = self.engine_b.get_model(req.model_version)
            if model is None:
                raise AllowlistError(
                    f"Model '{req.model_version}' is not registered in the allowlist"
                )
            espeak_lang = normalize_espeak_lang(
                req.language,
                fallback_voice=req.voice_id or model.base_voice,
                default_lang=model.language,
            )
            try:
                raw_audio, sr, resolved_voice = self.engine_b.synthesize(
                    model,
                    req.text,
                    voice_id=req.voice_id,
                    blend_spec=req.blend_spec,
                    lang=espeak_lang,
                    speed=req.speed,
                    kokoro_engine=self.engine_a,
                )
            except KeyError as exc:
                raise AllowlistError(str(exc)) from exc
            target_lufs = model.target_lufs
            pitch_st = model.pitch_shift_semitones

        processed = postprocess_audio(
            raw_audio,
            sample_rate=sr,
            output_format=req.format,
            target_lufs=target_lufs,
            pitch_shift_semitones=pitch_st,
            ffmpeg_bin=self.settings.ffmpeg_bin,
        )

        file_stem = req.generation_id or uuid.uuid4().hex
        ext = "mp3" if req.format == "mp3" else "wav"
        raw_key = f"{req.output_prefix.rstrip('/')}/{file_stem}.{ext}"
        storage_key = validate_storage_key(raw_key, "storage_key")
        uploaded_key = self.storage.upload_bytes(
            storage_key, processed.data, processed.content_type
        )
        processing_ms = max(1, int(round((time.perf_counter() - t0) * 1000.0)))

        return SynthesizeResponse(
            storage_key=uploaded_key,
            content_type=processed.content_type,
            duration_ms=processed.duration_ms,
            waveform_peaks=processed.waveform_peaks,
            model_version=req.model_version,
            voice_id=resolved_voice,
            language=espeak_lang,
            sample_rate=processed.sample_rate,
            size_bytes=len(processed.data),
            processing_ms=processing_ms,
        )

    async def synthesize(self, req: SynthesizeRequest) -> SynthesizeResponse:
        """Synthesize audio under bounded concurrency semaphore + thread pool."""
        async with self._semaphore:
            loop = asyncio.get_running_loop()
            return await loop.run_in_executor(
                self._executor, self._synthesize_blocking, req
            )
