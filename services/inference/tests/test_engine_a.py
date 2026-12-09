"""Real Kokoro-82M Engine A synthesis tests across languages, blends, formats, and concurrency."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import soundfile as sf
from fastapi.testclient import TestClient

from app.config import Settings
from tests.conftest import AUTH_HEADERS


def _assert_valid_audio_response(
    data: dict,
    local_storage_dir: Path,
    *,
    expected_format: str,
    expected_model: str = "kokoro-82m-v1.0",
) -> Path:
    expected_ct = "audio/mpeg" if expected_format == "mp3" else "audio/wav"
    assert data["content_type"] == expected_ct
    assert data["model_version"] == expected_model
    assert data["duration_ms"] > 0
    assert data["processing_ms"] >= 1
    assert data["size_bytes"] > 0
    assert data["sample_rate"] == 24000

    peaks = data["waveform_peaks"]
    assert isinstance(peaks, list)
    assert len(peaks) == 64
    assert all(isinstance(p, (int, float)) and 0.0 <= p <= 1.0 for p in peaks)
    assert max(peaks) > 0.1

    out_file = local_storage_dir / data["storage_key"]
    assert out_file.is_file()
    raw = out_file.read_bytes()
    assert len(raw) == data["size_bytes"]

    if expected_format == "wav":
        assert raw[:4] == b"RIFF"
        assert raw[8:12] == b"WAVE"
    else:
        assert raw[:3] == b"ID3" or (raw[0] == 0xFF and (raw[1] & 0xE0) == 0xE0)

    samples, sr = sf.read(str(out_file), dtype="float32")
    assert sr == 24000
    assert len(samples) > 1000
    return out_file


def test_engine_a_english_en_us_mp3_and_wav(
    client: TestClient, test_settings: Settings
) -> None:
    for fmt in ("mp3", "wav"):
        resp = client.post(
            "/internal/synthesize",
            headers=AUTH_HEADERS,
            json={
                "text": "Welcome to Vaani Studio, your local neural voice workspace.",
                "voice_id": "af_heart",
                "model_version": "kokoro-82m-v1.0",
                "language": "en-us",
                "speed": 1.0,
                "format": fmt,
                "generation_id": f"test-en-{fmt}",
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["voice_id"] == "af_heart"
        assert body["language"] == "en-us"
        _assert_valid_audio_response(
            body, test_settings.local_storage_dir, expected_format=fmt
        )


def test_engine_a_hindi_synthesis(
    client: TestClient, test_settings: Settings
) -> None:
    resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "नमस्ते, वाणी स्टूडियो में आपका स्वागत है।",
            "voice_id": "hf_alpha",
            "model_version": "kokoro-82m-v1.0",
            "language": "hi",
            "format": "wav",
            "generation_id": "test-hi-wav",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["language"] == "hi"
    assert body["voice_id"] == "hf_alpha"
    _assert_valid_audio_response(
        body, test_settings.local_storage_dir, expected_format="wav"
    )


def test_engine_a_language_aliases_fr_and_zh(
    client: TestClient, test_settings: Settings
) -> None:
    # Verify "fr" -> "fr-fr" and "zh" -> "cmn" normalization avoids espeak RuntimeError
    fr_resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "Bonjour et bienvenue dans Vaani.",
            "voice_id": "ff_siwis",
            "language": "fr",
            "format": "wav",
            "generation_id": "test-fr-alias",
        },
    )
    assert fr_resp.status_code == 200, fr_resp.text
    assert fr_resp.json()["language"] == "fr-fr"
    _assert_valid_audio_response(
        fr_resp.json(), test_settings.local_storage_dir, expected_format="wav"
    )

    zh_resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "你好，欢迎来到语音工作室。",
            "voice_id": "zf_xiaobei",
            "language": "zh",
            "format": "wav",
            "generation_id": "test-zh-alias",
        },
    )
    assert zh_resp.status_code == 200, zh_resp.text
    assert zh_resp.json()["language"] == "cmn"
    _assert_valid_audio_response(
        zh_resp.json(), test_settings.local_storage_dir, expected_format="wav"
    )


def test_engine_a_manhwa_blend_am_adam_michael_mp3_and_wav(
    client: TestClient, test_settings: Settings
) -> None:
    for fmt in ("mp3", "wav"):
        resp = client.post(
            "/internal/synthesize",
            headers=AUTH_HEADERS,
            json={
                "text": "The hunter stepped out of the shadow gate as thunder echoed overhead.",
                "voice_id": "am_adam_michael",
                "model_version": "kokoro-82m-v1.0",
                "language": "en-us",
                "speed": 1.07,
                "format": fmt,
                "generation_id": f"test-blend-{fmt}",
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["voice_id"] == "am_adam_michael"
        _assert_valid_audio_response(
            body, test_settings.local_storage_dir, expected_format=fmt
        )


def test_engine_a_dynamic_blend_spec(
    client: TestClient, test_settings: Settings
) -> None:
    resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "Dynamic multi-speaker blending runs directly in style latent space.",
            "modelVersion": "kokoro-82m-v1.0",
            "language": "en-us",
            "format": "mp3",
            "blendSpec": [
                {"voiceId": "af_bella", "weight": 0.65},
                {"voiceId": "af_heart", "weight": 0.35},
            ],
            "generationId": "test-dynamic-blend",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["voice_id"] == "custom_blend"
    _assert_valid_audio_response(
        body, test_settings.local_storage_dir, expected_format="mp3"
    )


def test_concurrent_synthesis_with_bounded_pool(
    client: TestClient, test_settings: Settings
) -> None:
    def _run_one(idx: int) -> dict:
        r = client.post(
            "/internal/synthesize",
            headers=AUTH_HEADERS,
            json={
                "text": f"Concurrent synthesis request number {idx}.",
                "voice_id": "am_adam" if idx % 2 == 0 else "af_sarah",
                "language": "en-us",
                "format": "wav",
                "generation_id": f"concurrent-{idx}",
            },
        )
        assert r.status_code == 200, r.text
        return r.json()

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(_run_one, range(4)))

    for body in results:
        _assert_valid_audio_response(
            body, test_settings.local_storage_dir, expected_format="wav"
        )
