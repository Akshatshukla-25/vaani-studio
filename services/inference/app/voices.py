"""Catalog of all 54 Kokoro v1.0 voices, 3 Manhwa blends, and espeak-ng language normalization."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

SUPPORTED_ESPEAK_LANGUAGES: tuple[str, ...] = (
    "en-us",
    "en-gb",
    "es",
    "es-419",
    "fr-fr",
    "fr-be",
    "fr-ch",
    "hi",
    "it",
    "ja",
    "pt-br",
    "pt",
    "cmn",
)

CANONICAL_MODEL_LANGUAGES: list[str] = [
    "en-us",
    "en-gb",
    "es",
    "fr-fr",
    "hi",
    "it",
    "ja",
    "pt-br",
    "cmn",
]

# Verified against kokoro-onnx==0.4.7 + espeakng_loader:
# "fr" and "zh" raise RuntimeError in espeak-ng, so they map to "fr-fr" and "cmn".
LANGUAGE_ALIAS_MAP: dict[str, str] = {
    "en": "en-us",
    "en-us": "en-us",
    "en_us": "en-us",
    "en-gb": "en-gb",
    "en_gb": "en-gb",
    "es": "es",
    "es-es": "es",
    "es_es": "es",
    "es-419": "es-419",
    "es_419": "es-419",
    "es-mx": "es-419",
    "fr": "fr-fr",
    "fr-fr": "fr-fr",
    "fr_fr": "fr-fr",
    "fr-be": "fr-be",
    "fr-ch": "fr-ch",
    "hi": "hi",
    "hi-in": "hi",
    "hi_in": "hi",
    "it": "it",
    "it-it": "it",
    "it_it": "it",
    "ja": "ja",
    "ja-jp": "ja",
    "ja_jp": "ja",
    "pt": "pt-br",
    "pt-br": "pt-br",
    "pt_br": "pt-br",
    "pt-pt": "pt",
    "pt_pt": "pt",
    "zh": "cmn",
    "zh-cn": "cmn",
    "zh_cn": "cmn",
    "zh-hans": "cmn",
    "cmn": "cmn",
    "cmn-latn-pinyin": "cmn-latn-pinyin",
}

VOICE_PREFIX_LANGUAGE: dict[str, str] = {
    "af_": "en-us",
    "am_": "en-us",
    "bf_": "en-gb",
    "bm_": "en-gb",
    "ef_": "es",
    "em_": "es",
    "ff_": "fr-fr",
    "hf_": "hi",
    "hm_": "hi",
    "if_": "it",
    "im_": "it",
    "jf_": "ja",
    "jm_": "ja",
    "pf_": "pt-br",
    "pm_": "pt-br",
    "zf_": "cmn",
    "zm_": "cmn",
}


@dataclass(frozen=True)
class VoiceSpec:
    """Static metadata for a built-in Engine A Kokoro voice or blend."""

    slug: str
    name: str
    display_name: str
    language: str
    gender: Literal["FEMALE", "MALE", "NEUTRAL"]
    style: str
    blend_spec: tuple[tuple[str, float], ...] | None = None
    is_featured: bool = False


def _v(
    slug: str,
    name: str,
    display_name: str,
    language: str,
    gender: Literal["FEMALE", "MALE"],
    style: str,
    is_featured: bool = False,
) -> VoiceSpec:
    return VoiceSpec(
        slug=slug,
        name=name,
        display_name=display_name,
        language=language,
        gender=gender,
        style=style,
        blend_spec=None,
        is_featured=is_featured,
    )


KOKORO_BASE_VOICES: tuple[VoiceSpec, ...] = (
    # American English Female (11)
    _v("af_alloy", "Alloy", "American Female - Alloy", "en-us", "FEMALE", "Balanced Neutral"),
    _v("af_aoede", "Aoede", "American Female - Aoede", "en-us", "FEMALE", "Poetic & Expressive"),
    _v("af_bella", "Bella", "American Female - Bella", "en-us", "FEMALE", "Warm & Clear", True),
    _v("af_heart", "Heart", "American Female - Heart", "en-us", "FEMALE", "Intimate & Natural", True),
    _v("af_jessica", "Jessica", "American Female - Jessica", "en-us", "FEMALE", "Crisp Studio"),
    _v("af_kore", "Kore", "American Female - Kore", "en-us", "FEMALE", "Youthful & Bright"),
    _v("af_nicole", "Nicole", "American Female - Nicole", "en-us", "FEMALE", "Professional ASMR"),
    _v("af_nova", "Nova", "American Female - Nova", "en-us", "FEMALE", "Modern Conversational"),
    _v("af_river", "River", "American Female - River", "en-us", "FEMALE", "Calm Flowing"),
    _v("af_sarah", "Sarah", "American Female - Sarah", "en-us", "FEMALE", "Friendly Narration"),
    _v("af_sky", "Sky", "American Female - Sky", "en-us", "FEMALE", "Energetic & Airy"),
    # American English Male (9)
    _v("am_adam", "Adam", "American Male - Adam", "en-us", "MALE", "Deep & Authoritative", True),
    _v("am_echo", "Echo", "American Male - Echo", "en-us", "MALE", "Resonant Studio"),
    _v("am_eric", "Eric", "American Male - Eric", "en-us", "MALE", "Steady Documentary"),
    _v("am_fenrir", "Fenrir", "American Male - Fenrir", "en-us", "MALE", "Gravelly Intense"),
    _v("am_liam", "Liam", "American Male - Liam", "en-us", "MALE", "Narrative"),
    _v("am_michael", "Michael", "American Male - Michael", "en-us", "MALE", "Confident Storyteller", True),
    _v("am_onyx", "Onyx", "American Male - Onyx", "en-us", "MALE", "Velvet Baritone"),
    _v("am_puck", "Puck", "American Male - Puck", "en-us", "MALE", "Expressive & Witty"),
    _v("am_santa", "Santa", "American Male - Santa", "en-us", "MALE", "Jolly Character"),
    # British English Female (4)
    _v("bf_alice", "Alice", "British Female - Alice", "en-gb", "FEMALE", "Refined RP"),
    _v("bf_emma", "Emma", "British Female - Emma", "en-gb", "FEMALE", "Clear Editorial", True),
    _v("bf_isabella", "Isabella", "British Female - Isabella", "en-gb", "FEMALE", "Elegant Classic"),
    _v("bf_lily", "Lily", "British Female - Lily", "en-gb", "FEMALE", "Soft Storytelling"),
    # British English Male (4)
    _v("bm_daniel", "Daniel", "British Male - Daniel", "en-gb", "MALE", "Broadcast News"),
    _v("bm_fable", "Fable", "British Male - Fable", "en-gb", "MALE", "Theatrical Fiction"),
    _v("bm_george", "George", "British Male - George", "en-gb", "MALE", "Distinguished Warm", True),
    _v("bm_lewis", "Lewis", "British Male - Lewis", "en-gb", "MALE", "Measured Documentary"),
    # Spanish (3)
    _v("ef_dora", "Dora", "Spanish Female - Dora", "es", "FEMALE", "Clear Narrative"),
    _v("em_alex", "Alex", "Spanish Male - Alex", "es", "MALE", "Conversational"),
    _v("em_santa", "Santa ES", "Spanish Male - Santa", "es", "MALE", "Character Deep"),
    # French (1)
    _v("ff_siwis", "Siwis", "French Female - Siwis", "fr-fr", "FEMALE", "Natural Parisian", True),
    # Hindi (4)
    _v("hf_alpha", "Alpha HI", "Hindi Female - Alpha", "hi", "FEMALE", "Clear Studio", True),
    _v("hf_beta", "Beta HI", "Hindi Female - Beta", "hi", "FEMALE", "Warm Expressive"),
    _v("hm_omega", "Omega HI", "Hindi Male - Omega", "hi", "MALE", "Deep Narrative", True),
    _v("hm_psi", "Psi HI", "Hindi Male - Psi", "hi", "MALE", "Conversational"),
    # Italian (2)
    _v("if_sara", "Sara", "Italian Female - Sara", "it", "FEMALE", "Lyrical Clear"),
    _v("im_nicola", "Nicola", "Italian Male - Nicola", "it", "MALE", "Expressive"),
    # Japanese (5)
    _v("jf_alpha", "Alpha JA", "Japanese Female - Alpha", "ja", "FEMALE", "Clear Tokyo", True),
    _v("jf_gongitsune", "Gongitsune", "Japanese Female - Gongitsune", "ja", "FEMALE", "Folktale Narrative"),
    _v("jf_nezumi", "Nezumi", "Japanese Female - Nezumi", "ja", "FEMALE", "Soft Anime"),
    _v("jf_tebukuro", "Tebukuro", "Japanese Female - Tebukuro", "ja", "FEMALE", "Gentle Story"),
    _v("jm_kumo", "Kumo", "Japanese Male - Kumo", "ja", "MALE", "Calm Narrative"),
    # Brazilian Portuguese (3)
    _v("pf_dora", "Dora PT", "Portuguese Female - Dora", "pt-br", "FEMALE", "Warm Brazilian"),
    _v("pm_alex", "Alex PT", "Portuguese Male - Alex", "pt-br", "MALE", "Crisp Narrative"),
    _v("pm_santa", "Santa PT", "Portuguese Male - Santa", "pt-br", "MALE", "Deep Character"),
    # Mandarin Chinese (8)
    _v("zf_xiaobei", "Xiaobei", "Mandarin Female - Xiaobei", "cmn", "FEMALE", "Bright Narrative"),
    _v("zf_xiaoni", "Xiaoni", "Mandarin Female - Xiaoni", "cmn", "FEMALE", "Gentle Conversational"),
    _v("zf_xiaoxiao", "Xiaoxiao", "Mandarin Female - Xiaoxiao", "cmn", "FEMALE", "Expressive Studio", True),
    _v("zf_xiaoyi", "Xiaoyi", "Mandarin Female - Xiaoyi", "cmn", "FEMALE", "Calm Editorial"),
    _v("zm_yunjian", "Yunjian", "Mandarin Male - Yunjian", "cmn", "MALE", "Dramatic Action"),
    _v("zm_yunxi", "Yunxi", "Mandarin Male - Yunxi", "cmn", "MALE", "Youthful Storyteller"),
    _v("zm_yunxia", "Yunxia", "Mandarin Male - Yunxia", "cmn", "MALE", "Clear Broadcast"),
    _v("zm_yunyang", "Yunyang", "Mandarin Male - Yunyang", "cmn", "MALE", "Authoritative Anchor"),
)

ANIFLOW_BLENDS: tuple[VoiceSpec, ...] = (
    VoiceSpec(
        slug="am_adam_michael",
        name="YouTube Storyteller (Adam + Michael)",
        display_name="YouTube Storyteller (60% Adam + 40% Michael)",
        language="en-us",
        gender="MALE",
        style="Balanced Storytelling",
        blend_spec=(("am_adam", 0.60), ("am_michael", 0.40)),
        is_featured=True,
    ),
    VoiceSpec(
        slug="am_adam_puck",
        name="Comedy Narrator (Adam + Puck)",
        display_name="Comedy Narrator (65% Adam + 35% Puck)",
        language="en-us",
        gender="MALE",
        style="Upbeat & Witty",
        blend_spec=(("am_adam", 0.65), ("am_puck", 0.35)),
        is_featured=True,
    ),
    VoiceSpec(
        slug="am_adam_fenrir",
        name="Dramatic Narrator (Adam + Fenrir)",
        display_name="Dramatic Narrator (60% Adam + 40% Fenrir)",
        language="en-us",
        gender="MALE",
        style="Deep Dramatic",
        blend_spec=(("am_adam", 0.60), ("am_fenrir", 0.40)),
        is_featured=True,
    ),
)

BASE_VOICE_MAP: dict[str, VoiceSpec] = {v.slug: v for v in KOKORO_BASE_VOICES}
BLEND_VOICE_MAP: dict[str, VoiceSpec] = {v.slug: v for v in ANIFLOW_BLENDS}
ALL_ENGINE_A_VOICES: dict[str, VoiceSpec] = {**BASE_VOICE_MAP, **BLEND_VOICE_MAP}


def infer_language_from_voice(voice_id: str | None) -> str:
    """Infer an espeak-compatible language code from a voice slug."""
    if not voice_id:
        return "en-us"
    if voice_id in ALL_ENGINE_A_VOICES:
        return ALL_ENGINE_A_VOICES[voice_id].language
    for prefix, lang in VOICE_PREFIX_LANGUAGE.items():
        if voice_id.startswith(prefix):
            return lang
    return "en-us"


def normalize_espeak_lang(
    language: str | None,
    *,
    fallback_voice: str | None = None,
    default_lang: str | None = None,
) -> str:
    """Map caller language strings onto exact espeak-ng codes accepted by kokoro_onnx."""
    if language is None or not language.strip() or language.strip().lower() == "auto":
        if default_lang:
            return normalize_espeak_lang(default_lang)
        return infer_language_from_voice(fallback_voice)

    normalized = language.strip().lower().replace("_", "-")
    if normalized in LANGUAGE_ALIAS_MAP:
        return LANGUAGE_ALIAS_MAP[normalized]

    raise ValueError(
        f"Unsupported language '{language}'. Supported codes: {', '.join(CANONICAL_MODEL_LANGUAGES)}"
    )
