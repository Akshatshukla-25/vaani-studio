"""Tests for dataset consent schema, corpus bootstrap, audio validation, transcripts, and splits."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from vaani_training.config import DATASETS_DIR, SAMPLE_RATE
from vaani_training.datasets.bootstrap import bootstrap_dataset, load_manifest, validate_consent_record
from vaani_training.preprocessing.build_splits import build_splits
from vaani_training.preprocessing.normalize_transcripts import (
    normalize_manifest_transcripts,
    normalize_transcript,
)
from vaani_training.preprocessing.validate_audio import (
    AudioValidationThresholds,
    validate_audio_file,
    validate_manifest_audio,
)


def test_shipped_consent_record_is_valid_and_verified() -> None:
    consent_path = DATASETS_DIR / "consent-records" / "vaani-multilingual-consent-v1.json"
    schema_path = DATASETS_DIR / "consent-records" / "consent-record.schema.json"
    record = validate_consent_record(consent_path, schema_path)
    assert record["datasetId"] == "vaani-multilingual-consent-v1"
    assert record["consentStatus"] == "VERIFIED"
    assert "hi" in record["languages"]
    assert "en-us" in record["languages"]


def test_non_verified_consent_is_rejected(tmp_path: Path) -> None:
    consent_path = DATASETS_DIR / "consent-records" / "vaani-multilingual-consent-v1.json"
    schema_path = DATASETS_DIR / "consent-records" / "consent-record.schema.json"
    data = json.loads(consent_path.read_text(encoding="utf-8"))
    data["consentStatus"] = "REVOKED"
    bad_path = tmp_path / "revoked.json"
    bad_path.write_text(json.dumps(data), encoding="utf-8")

    with pytest.raises(ValueError, match="VERIFIED"):
        validate_consent_record(bad_path, schema_path)


def test_shipped_manifest_passes_audio_validation() -> None:
    manifest = load_manifest(DATASETS_DIR / "manifest.json")
    assert manifest["clipCount"] == 12
    assert set(manifest["languages"]) == {"en-us", "hi"}

    report = validate_manifest_audio(manifest, DATASETS_DIR)
    assert report["allPassed"] is True
    assert report["passedCount"] == 12
    assert report["failedCount"] == 0


def test_validate_audio_catches_clipping_low_sr_silence_and_noise(tmp_path: Path) -> None:
    t = np.linspace(0.0, 1.0, SAMPLE_RATE, endpoint=False, dtype=np.float32)

    # 1. Clipped audio
    clipped = np.ones_like(t)
    clipped_path = tmp_path / "clipped.wav"
    sf.write(str(clipped_path), clipped, SAMPLE_RATE, subtype="PCM_16")
    res_clipped = validate_audio_file(clipped_path)
    assert res_clipped["passed"] is False
    assert any(r.startswith("clipping_detected") for r in res_clipped["reasons"])

    # 2. Low sample rate
    clean_tone = 0.25 * np.sin(2.0 * np.pi * 220.0 * t[:8000])
    low_sr_path = tmp_path / "low_sr.wav"
    sf.write(str(low_sr_path), clean_tone, 8000, subtype="PCM_16")
    res_sr = validate_audio_file(low_sr_path)
    assert res_sr["passed"] is False
    assert any("sample_rate" in r for r in res_sr["reasons"])

    # 3. Pure silence
    silence_path = tmp_path / "silence.wav"
    sf.write(str(silence_path), np.zeros(SAMPLE_RATE, dtype=np.float32), SAMPLE_RATE, subtype="PCM_16")
    res_sil = validate_audio_file(silence_path)
    assert res_sil["passed"] is False
    assert any("excessive_silence" in r or "insufficient_speech" in r for r in res_sil["reasons"])

    # 4. Pure stationary white noise (very low SNR)
    rng = np.random.default_rng(7)
    noise = 0.1 * rng.standard_normal(SAMPLE_RATE).astype(np.float32)
    noise_path = tmp_path / "noise.wav"
    sf.write(str(noise_path), noise, SAMPLE_RATE, subtype="PCM_16")
    res_noise = validate_audio_file(noise_path, AudioValidationThresholds(min_snr_db=15.0))
    assert res_noise["passed"] is False
    assert any(r.startswith("low_snr") for r in res_noise["reasons"])


def test_normalize_transcripts_english_and_hindi() -> None:
    en = normalize_transcript("  Dr.   Smith —   “Hello”  vs.  AI ! ", language="en-us")
    assert en == 'Doctor Smith, "Hello" versus AI!'

    hi = normalize_transcript("  वाणी   स्टूडियो में स्वागत है |  ", language="hi")
    assert hi == "वाणी स्टूडियो में स्वागत है।"

    items = [
        {"clipId": "c1", "language": "en-us", "transcript": "Mr. Rao spoke."},
        {"clipId": "c2", "language": "hi", "transcript": "कहानी शुरू हुई |"},
    ]
    out = normalize_manifest_transcripts(items)
    assert out[0]["transcript"] == "Mister Rao spoke."
    assert out[1]["transcript"] == "कहानी शुरू हुई।"


def test_build_splits_is_deterministic_and_stratified() -> None:
    manifest = load_manifest(DATASETS_DIR / "manifest.json")
    s1 = build_splits(manifest["items"], seed=42)
    s2 = build_splits(manifest["items"], seed=42)
    s3 = build_splits(manifest["items"], seed=99)

    assert [x["clipId"] for x in s1["train"]] == [x["clipId"] for x in s2["train"]]
    assert [x["clipId"] for x in s1["val"]] == [x["clipId"] for x in s2["val"]]
    assert [x["clipId"] for x in s1["test"]] == [x["clipId"] for x in s2["test"]]
    assert s1["counts"]["train"] > 0
    assert s1["counts"]["val"] > 0
    assert s1["counts"]["test"] > 0
    assert [x["clipId"] for x in s1["train"]] != [x["clipId"] for x in s3["train"]]


def test_bootstrap_rebuilds_valid_corpus(tmp_path: Path) -> None:
    ds_dir = tmp_path / "datasets"
    consent_dir = ds_dir / "consent-records"
    consent_dir.mkdir(parents=True)
    shutil.copy2(
        DATASETS_DIR / "consent-records" / "consent-record.schema.json",
        consent_dir / "consent-record.schema.json",
    )
    shutil.copy2(
        DATASETS_DIR / "consent-records" / "vaani-multilingual-consent-v1.json",
        consent_dir / "vaani-multilingual-consent-v1.json",
    )

    manifest = bootstrap_dataset(datasets_dir=ds_dir)
    assert manifest["clipCount"] == 12
    assert (ds_dir / "manifest.json").is_file()
    report = validate_manifest_audio(manifest, ds_dir)
    assert report["allPassed"] is True
