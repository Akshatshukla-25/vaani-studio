"""Reproducible bootstrap generator for the licensed reference WAV & transcript corpus."""

from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import jsonschema
import numpy as np
import soundfile as sf

from vaani_training.audio_features import estimate_lufs
from vaani_training.checkpoint import apply_acoustic_eq, sha256_file
from vaani_training.config import DATASETS_DIR, DEFAULT_EQ_FREQS_HZ, SAMPLE_RATE
from vaani_training.kokoro_adapter import resolve_base_style_tensor, synthesize_kokoro


@dataclass(frozen=True)
class ReferencePrompt:
    clip_id: str
    speaker_id: str
    language: str
    transcript: str
    blend_voices: tuple[tuple[str, float], ...]
    eq_gains_db: tuple[float, ...]
    speed: float
    target_lufs: float


# Studio editorial English EQ curve: warm low-mid presence + crisp vocal air
EDITORIAL_EN_EQ_DB: tuple[float, ...] = (
    0.5, 1.4, 2.2, 1.6, 0.4, -0.4, 0.3, 1.0, 1.6, 1.9, 1.4, 0.6, -0.2, -0.8, -1.4, -2.0
)

# Warm Hindi narrator EQ curve: resonant chest warmth + controlled sibilance
WARM_HI_EQ_DB: tuple[float, ...] = (
    1.2, 2.5, 2.8, 1.8, 0.5, -0.6, -1.0, 0.2, 1.1, 1.4, 0.8, -0.4, -1.4, -1.8, -2.2, -2.6
)

DEFAULT_CORPUS_PROMPTS: tuple[ReferencePrompt, ...] = (
    ReferencePrompt(
        clip_id="en_01",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="Welcome to Vaani Studio, where every spoken word is crafted with broadcast clarity.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="en_02",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="A calm editorial cadence helps listeners absorb complex ideas without fatigue.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="en_03",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="Morning light spilled across the quiet archive as the narration began.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="en_04",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="Precision acoustics balance warm midrange resonance with effortless intelligibility.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="en_05",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="Before publishing a checkpoint, every model undergoes blinded evaluation checks.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="en_06",
        speaker_id="vaani_editorial_v1",
        language="en-us",
        transcript="Clear pacing turns raw scripts into memorable audio storytelling.",
        blend_voices=(("am_adam", 0.72), ("bm_george", 0.28)),
        eq_gains_db=EDITORIAL_EN_EQ_DB,
        speed=0.97,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_01",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="वाणी स्टूडियो में आपका स्वागत है, जहाँ हर शब्द को सजीव स्वर मिलता है।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_02",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="सुबह की शांत रोशनी में कहानी कहने का एक अनोखा सुकून होता है।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_03",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="संतुलित ध्वनि और मधुर उच्चारण श्रोताओं का ध्यान बांधे रखते हैं।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_04",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="हर ऑडियो अध्याय को प्रकाशन से पहले गुणवत्ता जांच से गुज़रना होता है।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_05",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="धीमी और आत्मीय गति संवाद को और अधिक प्रभावशाली बनाती है।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
    ReferencePrompt(
        clip_id="hi_06",
        speaker_id="vaani_hindi_warm_v1",
        language="hi",
        transcript="तकनीक और कला का संगम आज की डिजिटल कथा को नया रूप देता है।",
        blend_voices=(("hf_alpha", 0.72), ("hf_beta", 0.28)),
        eq_gains_db=WARM_HI_EQ_DB,
        speed=0.95,
        target_lufs=-18.0,
    ),
)


def validate_consent_record(
    consent_path: str | Path,
    schema_path: str | Path | None = None,
) -> dict[str, Any]:
    """Load and schema-validate a dataset consent record, enforcing VERIFIED status."""
    c_path = Path(consent_path).resolve()
    s_path = (
        Path(schema_path).resolve()
        if schema_path
        else (DATASETS_DIR / "consent-records" / "consent-record.schema.json").resolve()
    )
    with c_path.open("r", encoding="utf-8") as fh:
        record = json.load(fh)
    with s_path.open("r", encoding="utf-8") as fh:
        schema = json.load(fh)

    jsonschema.validate(instance=record, schema=schema)
    if record.get("consentStatus") != "VERIFIED":
        raise ValueError(
            f"Dataset consent status must be VERIFIED for training, got {record.get('consentStatus')}"
        )
    return record


def _normalize_to_lufs(audio: np.ndarray, sample_rate: int, target_lufs: float) -> np.ndarray:
    current_lufs = estimate_lufs(audio, sample_rate)
    gain_db = float(np.clip(target_lufs - current_lufs, -12.0, 12.0))
    scaled = audio * (10.0 ** (gain_db / 20.0))
    peak = float(np.max(np.abs(scaled))) if scaled.size else 0.0
    if peak > 0.96:
        scaled = scaled * (0.96 / peak)
    return np.asarray(scaled, dtype=np.float32)


def bootstrap_dataset(
    datasets_dir: str | Path | None = None,
    dataset_name: str = "vaani-multilingual-consent-v1",
    overwrite: bool = True,
) -> dict[str, Any]:
    """Generate deterministic licensed reference WAVs + manifest.json from Kokoro weights."""
    from vaani_training.kokoro_adapter import get_kokoro_instance

    ds_root = Path(datasets_dir).resolve() if datasets_dir else DATASETS_DIR.resolve()
    corpus_dir = ds_root / dataset_name / "clips"
    corpus_dir.mkdir(parents=True, exist_ok=True)

    consent_file = ds_root / "consent-records" / f"{dataset_name}.json"
    schema_file = ds_root / "consent-records" / "consent-record.schema.json"
    if not consent_file.exists():
        consent_file = DATASETS_DIR / "consent-records" / f"{dataset_name}.json"
    if not schema_file.exists():
        schema_file = DATASETS_DIR / "consent-records" / "consent-record.schema.json"

    consent = validate_consent_record(consent_file, schema_file)
    kokoro = get_kokoro_instance()

    items: list[dict[str, Any]] = []
    total_duration = 0.0
    languages_seen: set[str] = set()

    for prompt in DEFAULT_CORPUS_PROMPTS:
        wav_path = corpus_dir / f"{prompt.clip_id}.wav"
        if overwrite or not wav_path.exists():
            blend_spec = [{"voiceId": vid, "weight": w} for vid, w in prompt.blend_voices]
            style = resolve_base_style_tensor(kokoro, prompt.blend_voices[0][0], blend_spec)
            raw_audio, sr = synthesize_kokoro(
                text=prompt.transcript,
                voice=style,
                lang=prompt.language,
                speed=prompt.speed,
            )
            shaped = apply_acoustic_eq(
                raw_audio,
                sample_rate=sr,
                eq_freq_hz=DEFAULT_EQ_FREQS_HZ,
                eq_gains_db=np.asarray(prompt.eq_gains_db, dtype=np.float32),
            )
            mastered = _normalize_to_lufs(shaped, sr, prompt.target_lufs)
            sf.write(str(wav_path), mastered, sr, subtype="PCM_16")
        else:
            mastered, sr = sf.read(str(wav_path), dtype="float32")

        dur = round(float(len(mastered)) / float(sr), 4)
        total_duration += dur
        languages_seen.add(prompt.language)
        rel_audio = wav_path.relative_to(ds_root).as_posix()

        items.append(
            {
                "clipId": prompt.clip_id,
                "speakerId": prompt.speaker_id,
                "language": prompt.language,
                "audioPath": rel_audio,
                "transcript": prompt.transcript,
                "sampleRate": int(sr),
                "durationSec": dur,
                "sha256": sha256_file(wav_path),
            }
        )

    manifest = {
        "schemaVersion": "1.0.0",
        "name": dataset_name,
        "version": consent["datasetVersion"],
        "license": consent["license"],
        "consentStatus": consent["consentStatus"],
        "consentRecordPath": f"consent-records/{dataset_name}.json",
        "sampleRate": SAMPLE_RATE,
        "clipCount": len(items),
        "totalDurationSec": round(total_duration, 4),
        "languages": sorted(languages_seen),
        "items": items,
    }

    manifest_path = ds_root / "manifest.json"
    with manifest_path.open("w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    return manifest


def load_manifest(manifest_path: str | Path | None = None) -> dict[str, Any]:
    """Load dataset manifest.json and verify consent record exists and is VERIFIED."""
    m_path = Path(manifest_path).resolve() if manifest_path else (DATASETS_DIR / "manifest.json").resolve()
    with m_path.open("r", encoding="utf-8") as fh:
        manifest = json.load(fh)

    ds_root = m_path.parent
    consent_rel = manifest.get("consentRecordPath", f"consent-records/{manifest['name']}.json")
    consent_path = ds_root / consent_rel
    if not consent_path.exists():
        consent_path = DATASETS_DIR / consent_rel
    validate_consent_record(consent_path)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Bootstrap Vaani reference training corpus")
    parser.add_argument("--datasets-dir", default=str(DATASETS_DIR))
    parser.add_argument("--dataset-name", default="vaani-multilingual-consent-v1")
    parser.add_argument("--no-overwrite", action="store_true")
    args = parser.parse_args()
    manifest = bootstrap_dataset(
        datasets_dir=args.datasets_dir,
        dataset_name=args.dataset_name,
        overwrite=not args.no_overwrite,
    )
    print(
        json.dumps(
            {
                "name": manifest["name"],
                "version": manifest["version"],
                "clipCount": manifest["clipCount"],
                "totalDurationSec": manifest["totalDurationSec"],
                "languages": manifest["languages"],
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
