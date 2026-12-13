"""Tests for the shipped vaani-acoustic-v1 Engine B baseline and Kokoro compatibility."""

from __future__ import annotations

import json
import os
from pathlib import Path

import numpy as np

from vaani_training.checkpoint import apply_acoustic_eq, load_checkpoint_bundle, sha256_file
from vaani_training.config import BASELINES_DIR, SAMPLE_RATE, STYLE_DIM, STYLE_SLOTS
from vaani_training.kokoro_adapter import synthesize_kokoro


def test_shipped_baseline_bundle_exists_and_synthesizes() -> None:
    baseline_dir = BASELINES_DIR / "vaani-acoustic-v1"
    tar_path = baseline_dir / "bundle.tar.gz"
    summary_path = baseline_dir / "baseline_summary.json"
    checkpoint_json_path = baseline_dir / "checkpoint.json"

    assert (baseline_dir / "config.json").is_file()
    assert (baseline_dir / "weights.npz").is_file()
    assert tar_path.is_file()
    assert summary_path.is_file()
    assert checkpoint_json_path.is_file()

    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    assert sha256_file(tar_path) == summary["checksumSha256"]

    ckpt = load_checkpoint_bundle(tar_path)
    assert ckpt.config["model_slug"] == "vaani-acoustic-v1"
    assert ckpt.config["voice_slug"] == "vaani_editorial_v1"
    assert ckpt.style_vector.shape == (STYLE_SLOTS, 1, STYLE_DIM)
    assert ckpt.style_vector_256.shape == (STYLE_DIM,)

    # Verify real Kokoro synthesis + EQ with the loaded Engine B checkpoint
    speed_mult = float(ckpt.prosody_params[0])
    out_gain_db = float(ckpt.prosody_params[3])
    audio, sr = synthesize_kokoro(
        text="Vaani Studio baseline checkpoint check.",
        voice=ckpt.style_vector,
        lang="en-us",
        speed=speed_mult,
    )
    shaped = apply_acoustic_eq(
        audio,
        sample_rate=sr,
        eq_freq_hz=ckpt.eq_freq_hz,
        eq_gains_db=ckpt.eq_gains_db,
        output_gain_db=out_gain_db,
    )
    assert sr == SAMPLE_RATE
    assert shaped.dtype == np.float32
    assert shaped.size > SAMPLE_RATE // 2
    assert float(np.max(np.abs(shaped))) <= 0.9801
