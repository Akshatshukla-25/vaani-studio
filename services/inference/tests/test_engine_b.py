"""Engine B baseline synthesis, dynamic model registration, and safety tests."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import tarfile
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

from app.config import Settings
from app.engine_a import STYLE_DIM, STYLE_SLOTS
from app.engine_b import DEFAULT_EQ_FREQS_HZ, save_deterministic_npz
from tests.conftest import AUTH_HEADERS


def _build_test_bundle_tar_gz(
    tmp_dir: Path,
    *,
    slug: str,
    voice_slug: str,
    base_voice: str,
    language: str,
) -> tuple[bytes, str]:
    bundle_dir = tmp_dir / slug
    bundle_dir.mkdir(parents=True, exist_ok=True)

    # Create a deterministic non-zero style vector and acoustic EQ curve
    rng = np.random.default_rng(42)
    style_delta = rng.normal(0.0, 0.02, size=(STYLE_SLOTS, 1, STYLE_DIM)).astype(np.float32)
    # Load real base voice embedding from Kokoro voices file
    voices_path = Path("~/.local/share/kokoro/voices-v1.0.bin").expanduser()
    orig_load = np.load
    try:
        np.load = lambda f, *a, **k: (lambda r: r.item() if isinstance(r, np.ndarray) and r.dtype == object and r.shape == () else r)(orig_load(f, *a, allow_pickle=True))
        voices_dict = np.load(str(voices_path))
    finally:
        np.load = orig_load

    base_vec = np.asarray(voices_dict[base_voice], dtype=np.float32)
    style_vec = (base_vec + style_delta).astype(np.float32)
    eq_freqs = np.asarray(DEFAULT_EQ_FREQS_HZ, dtype=np.float32)
    eq_gains = np.linspace(-0.5, 1.5, num=len(DEFAULT_EQ_FREQS_HZ), dtype=np.float32)
    prosody = np.asarray([0.96, 0.0, -16.0, 0.25], dtype=np.float32)

    weights_path = bundle_dir / "weights.npz"
    save_deterministic_npz(
        weights_path,
        {
            "style_vector": style_vec,
            "style_vector_256": style_vec[0, 0, :].astype(np.float32),
            "style_delta": style_delta,
            "eq_freq_hz": eq_freqs,
            "eq_gains_db": eq_gains,
            "prosody_params": prosody,
        },
    )

    cfg = {
        "format_version": "vaani-engine-b-v1",
        "model_slug": slug,
        "voice_slug": voice_slug,
        "display_name": "Vaani Hindi Warm Test",
        "version": "1.0.0",
        "base_model": "kokoro-82m-v1.0",
        "base_voice": base_voice,
        "language": language,
        "supported_languages": [language, "en-us"],
        "gender": "FEMALE",
        "voice_style": "Warm Hindi Narrator",
        "status": "APPROVED",
        "weights_file": "weights.npz",
    }
    cfg_path = bundle_dir / "config.json"
    cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")

    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tf:
            for rel in ("config.json", "weights.npz"):
                tf.add(str(bundle_dir / rel), arcname=rel)
    tar_bytes = buf.getvalue()
    sha = hashlib.sha256(tar_bytes).hexdigest()
    return tar_bytes, sha


def test_engine_b_baseline_vaani_acoustic_v1_synthesis(
    client: TestClient, test_settings: Settings
) -> None:
    for fmt in ("mp3", "wav"):
        resp = client.post(
            "/internal/synthesize",
            headers=AUTH_HEADERS,
            json={
                "text": "Vaani Engine B applies fine-tuned speaker style and spectral acoustic shaping.",
                "voice_id": "vaani_editorial_v1",
                "model_version": "vaani-acoustic-v1",
                "language": "en-us",
                "format": fmt,
                "generation_id": f"test-engine-b-{fmt}",
            },
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["model_version"] == "vaani-acoustic-v1"
        assert body["voice_id"] == "vaani_editorial_v1"
        assert body["duration_ms"] > 0
        assert len(body["waveform_peaks"]) == 64
        assert all(0.0 <= p <= 1.0 for p in body["waveform_peaks"])
        assert max(body["waveform_peaks"]) > 0.1

        out_path = test_settings.local_storage_dir / body["storage_key"]
        assert out_path.is_file()
        samples, sr = sf.read(str(out_path), dtype="float32")
        assert sr == 24000
        assert len(samples) > 1000


def test_engine_b_hindi_voice_alias_on_vaani_acoustic_v1(
    client: TestClient, test_settings: Settings
) -> None:
    resp = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "वाणी स्टूडियो के साथ हिंदी आवाज़ संश्लेषण।",
            "voice_id": "vaani_hindi_warm_v1",
            "model_version": "vaani-acoustic-v1",
            "language": "hi",
            "format": "wav",
            "generation_id": "test-engine-b-hi-alias",
        },
    )
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["model_version"] == "vaani-acoustic-v1"
    assert body["voice_id"] == "vaani_hindi_warm_v1"
    assert body["language"] == "hi"
    assert body["duration_ms"] > 0
    assert len(body["waveform_peaks"]) == 64


def test_engine_b_dynamic_register_and_synthesis(
    client: TestClient, test_settings: Settings, tmp_path: Path
) -> None:
    tar_bytes, sha = _build_test_bundle_tar_gz(
        tmp_path,
        slug="vaani-hindi-warm-v1",
        voice_slug="vaani_hindi_warm_v1",
        base_voice="hf_alpha",
        language="hi",
    )
    storage_key = "models/engine-b/vaani-hindi-warm-v1/run-001/bundle.tar.gz"
    target = test_settings.local_storage_dir / storage_key
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(tar_bytes)

    # Bad checksum must be rejected
    bad_reg = client.post(
        "/internal/models/register",
        headers=AUTH_HEADERS,
        json={
            "slug": "vaani-hindi-warm-v1",
            "storageKey": storage_key,
            "baseVoice": "hf_alpha",
            "checksumSha256": "0" * 64,
        },
    )
    assert bad_reg.status_code == 422

    # Valid registration activates immediately without restart
    reg = client.post(
        "/internal/models/register",
        headers=AUTH_HEADERS,
        json={
            "slug": "vaani-hindi-warm-v1",
            "storageKey": storage_key,
            "baseVoice": "hf_alpha",
            "voiceSlug": "vaani_hindi_warm_v1",
            "checksumSha256": sha,
            "language": "hi",
            "status": "APPROVED",
        },
    )
    assert reg.status_code == 200, reg.text
    reg_body = reg.json()
    assert reg_body["registered"] is True
    assert reg_body["slug"] == "vaani-hindi-warm-v1"
    assert reg_body["engineType"] == "ENGINE_B"
    assert reg_body["checksum_sha256"] == sha

    # Verify visible in /internal/models and /internal/voices
    models = client.get("/internal/models", headers=AUTH_HEADERS).json()["models"]
    assert any(m["slug"] == "vaani-hindi-warm-v1" for m in models)
    voices = client.get("/internal/voices", headers=AUTH_HEADERS).json()["voices"]
    assert any(v["slug"] == "vaani_hindi_warm_v1" for v in voices)

    # Synthesize with the newly registered Engine B checkpoint
    synth = client.post(
        "/internal/synthesize",
        headers=AUTH_HEADERS,
        json={
            "text": "यह वाणी का नया हिंदी मॉडल है।",
            "voice_id": "vaani_hindi_warm_v1",
            "model_version": "vaani-hindi-warm-v1",
            "language": "hi",
            "format": "wav",
            "generation_id": "test-dynamic-engine-b",
        },
    )
    assert synth.status_code == 200, synth.text
    synth_body = synth.json()
    assert synth_body["model_version"] == "vaani-hindi-warm-v1"
    assert synth_body["voice_id"] == "vaani_hindi_warm_v1"
    assert synth_body["language"] == "hi"
    assert synth_body["duration_ms"] > 0
    assert len(synth_body["waveform_peaks"]) == 64

    out_path = test_settings.local_storage_dir / synth_body["storage_key"]
    assert out_path.is_file()
    assert out_path.read_bytes()[:4] == b"RIFF"


def test_engine_b_rejects_malicious_tar_traversal(
    client: TestClient, test_settings: Settings
) -> None:
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tf:
            payload = b"evil"
            info = tarfile.TarInfo(name="../../evil.txt")
            info.size = len(payload)
            tf.addfile(info, io.BytesIO(payload))

    malicious_key = "models/engine-b/evil/bundle.tar.gz"
    target = test_settings.local_storage_dir / malicious_key
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(buf.getvalue())

    resp = client.post(
        "/internal/models/register",
        headers=AUTH_HEADERS,
        json={
            "slug": "evil-archive-test",
            "storage_key": malicious_key,
            "base_voice": "af_heart",
        },
    )
    assert resp.status_code == 422
