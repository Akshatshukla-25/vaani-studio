"""Pydantic v2 contracts aligned with @vaani/contracts internal inference schemas."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, field_validator, model_validator

from .security import validate_identifier, validate_sha256_hex, validate_storage_key


class BlendComponent(BaseModel):
    """Single base voice weight entry inside a blend specification."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    voiceId: str = Field(
        ...,
        min_length=1,
        max_length=64,
        validation_alias=AliasChoices("voiceId", "voice_id"),
    )
    weight: float = Field(..., gt=0.0, le=100.0)

    @field_validator("voiceId")
    @classmethod
    def _validate_voice_id(cls, value: str) -> str:
        return validate_identifier(value, "blend_spec.voiceId")


class SynthesizeRequest(BaseModel):
    """Synthesis request accepted by POST /internal/synthesize."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    text: str = Field(..., min_length=1)
    voice_id: str | None = Field(
        default=None,
        max_length=128,
        validation_alias=AliasChoices("voice_id", "voiceId", "voice"),
    )
    model_version: str = Field(
        default="kokoro-82m-v1.0",
        max_length=128,
        validation_alias=AliasChoices("model_version", "modelVersion", "model_id", "modelId"),
    )
    language: str | None = Field(
        default=None,
        max_length=32,
        validation_alias=AliasChoices("language", "lang"),
    )
    speed: float = Field(default=1.0, ge=0.5, le=2.0)
    format: Literal["mp3", "wav"] = Field(
        default="mp3",
        validation_alias=AliasChoices("format", "output_format", "outputFormat"),
    )
    blend_spec: list[BlendComponent] | None = Field(
        default=None,
        validation_alias=AliasChoices("blend_spec", "blendSpec"),
    )
    generation_id: str | None = Field(
        default=None,
        max_length=128,
        validation_alias=AliasChoices("generation_id", "generationId"),
    )
    output_prefix: str = Field(
        default="audio",
        max_length=128,
        validation_alias=AliasChoices("output_prefix", "outputPrefix"),
    )

    @field_validator("text")
    @classmethod
    def _validate_text(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("text must not contain null bytes")
        if len(value) > 5000:
            raise ValueError("text exceeds maximum allowed length of 5000 characters")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("text must not be empty or whitespace-only")
        return cleaned

    @field_validator("voice_id")
    @classmethod
    def _validate_voice_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_identifier(value, "voice_id")

    @field_validator("model_version")
    @classmethod
    def _validate_model_version(cls, value: str) -> str:
        return validate_identifier(value, "model_version")

    @field_validator("generation_id")
    @classmethod
    def _validate_generation_id(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_identifier(value, "generation_id")

    @field_validator("output_prefix")
    @classmethod
    def _validate_output_prefix(cls, value: str) -> str:
        return validate_storage_key(value, "output_prefix")

    @field_validator("blend_spec")
    @classmethod
    def _validate_blend_spec(
        cls, value: list[BlendComponent] | None
    ) -> list[BlendComponent] | None:
        if value is None:
            return None
        if len(value) < 2 or len(value) > 6:
            raise ValueError("blend_spec must contain between 2 and 6 components")
        total = sum(item.weight for item in value)
        if total <= 0:
            raise ValueError("blend_spec weights must sum to a positive value")
        return value

    @model_validator(mode="after")
    def _ensure_voice_or_blend_or_engine_b(self) -> "SynthesizeRequest":
        # Engine B checkpoints supply a default voice_slug when voice_id is omitted;
        # Engine A requires either voice_id or blend_spec (checked cleanly by service).
        return self


class SynthesizeResponse(BaseModel):
    """Canonical synthesis response matching InternalSynthesizePythonResponseSchema."""

    storage_key: str
    content_type: Literal["audio/mpeg", "audio/wav"]
    duration_ms: int = Field(..., ge=0)
    waveform_peaks: list[float] = Field(..., min_length=64, max_length=64)
    model_version: str
    voice_id: str
    language: str
    sample_rate: int
    size_bytes: int = Field(..., ge=0)
    processing_ms: int = Field(..., ge=0)


class VoiceDescriptor(BaseModel):
    """Voice metadata item returned by GET /internal/voices."""

    slug: str
    voice_id: str
    name: str
    display_name: str
    engine: Literal["ENGINE_A", "ENGINE_B"]
    model_version: str
    language: str
    espeak_lang: str
    gender: Literal["FEMALE", "MALE", "NEUTRAL"]
    style: str
    is_blend: bool = False
    blend_spec: list[BlendComponent] | None = None
    is_featured: bool = False
    available: bool = True


class VoicesResponse(BaseModel):
    """Response returned by GET /internal/voices."""

    voices: list[VoiceDescriptor]
    total: int


class ModelDescriptor(BaseModel):
    """Model metadata item returned by GET /internal/models."""

    slug: str
    engine_type: Literal["ENGINE_A", "ENGINE_B"]
    base_model: str
    version: str
    display_name: str
    description: str
    status: str
    supported_languages: list[str]
    default_voice: str | None = None
    storage_key: str | None = None
    checksum_sha256: str | None = None


class ModelsResponse(BaseModel):
    """Response returned by GET /internal/models."""

    models: list[ModelDescriptor]
    total: int


class RegisterModelRequest(BaseModel):
    """Request payload for POST /internal/models/register."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    slug: str = Field(
        ...,
        min_length=2,
        max_length=64,
        validation_alias=AliasChoices(
            "slug", "model_slug", "modelSlug", "model_version", "modelVersion"
        ),
    )
    storage_key: str | None = Field(
        default=None,
        max_length=512,
        validation_alias=AliasChoices("storage_key", "storageKey"),
    )
    base_voice: str = Field(
        default="af_heart",
        max_length=128,
        validation_alias=AliasChoices("base_voice", "baseVoice"),
    )
    voice_slug: str | None = Field(
        default=None,
        max_length=128,
        validation_alias=AliasChoices("voice_slug", "voiceSlug"),
    )
    display_name: str | None = Field(
        default=None,
        max_length=128,
        validation_alias=AliasChoices("display_name", "displayName"),
    )
    description: str | None = Field(default=None, max_length=1000)
    version: str = Field(default="1.0.0", min_length=1, max_length=32)
    language: str | None = Field(default=None, max_length=32)
    supported_languages: list[str] | None = Field(
        default=None,
        validation_alias=AliasChoices("supported_languages", "supportedLanguages"),
    )
    checksum_sha256: str | None = Field(
        default=None,
        validation_alias=AliasChoices("checksum_sha256", "checksumSha256"),
    )
    style_params: dict[str, Any] | None = Field(
        default=None,
        validation_alias=AliasChoices(
            "style_params", "styleParams", "acoustic_eq", "acousticEq"
        ),
    )
    status: str = Field(default="APPROVED", min_length=1, max_length=32)

    @field_validator("slug")
    @classmethod
    def _validate_slug(cls, value: str) -> str:
        slug = validate_identifier(value, "slug", strict_slug=True)
        if slug == "kokoro-82m-v1.0":
            raise ValueError("Cannot overwrite built-in Engine A model 'kokoro-82m-v1.0'")
        return slug

    @field_validator("storage_key")
    @classmethod
    def _validate_storage_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_storage_key(value, "storage_key")

    @field_validator("base_voice")
    @classmethod
    def _validate_base_voice(cls, value: str) -> str:
        return validate_identifier(value, "base_voice")

    @field_validator("voice_slug")
    @classmethod
    def _validate_voice_slug(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return validate_identifier(value, "voice_slug")

    @field_validator("checksum_sha256")
    @classmethod
    def _validate_checksum(cls, value: str | None) -> str | None:
        return validate_sha256_hex(value)


class RegisterModelResponse(BaseModel):
    """Response payload for POST /internal/models/register."""

    registered: bool
    slug: str
    engineType: Literal["ENGINE_B"] = "ENGINE_B"
    engine_type: Literal["ENGINE_B"] = "ENGINE_B"
    voice_slug: str
    base_voice: str
    storage_key: str | None = None
    checksum_sha256: str | None = None
    supported_languages: list[str]
    status: str


class HealthResponse(BaseModel):
    """Response payload for GET /health."""

    status: Literal["ok", "degraded"]
    service: str = "vaani-inference"
    kokoro_loaded: bool
    loaded_models: list[str]
    device: str
    version: str = "1.0.0"
    voices_count: int
    models_count: int
    s3_configured: bool
    max_concurrency: int
