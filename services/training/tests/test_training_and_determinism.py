"""Tests for deterministic PyTorch Engine B training across English and Hindi configs."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from vaani_training.checkpoint import load_checkpoint_bundle
from vaani_training.config import STYLE_DIM, STYLE_SLOTS, load_experiment_config
from vaani_training.train import run_training


def test_training_is_deterministic_and_reduces_loss(tmp_path: Path) -> None:
    cfg = load_experiment_config("vaani_acoustic_v1")
    cfg["training"]["epochs"] = 25

    run1 = run_training(
        config=cfg,
        run_id="det-run-1",
        seed=42,
        output_dir=tmp_path / "run1" / "bundle",
    )
    run2 = run_training(
        config=cfg,
        run_id="det-run-2",
        seed=42,
        output_dir=tmp_path / "run2" / "bundle",
    )

    # Loss trajectory is recorded and strictly improves from epoch 1
    assert len(run1["lossHistory"]) == 25
    assert run1["finalTrainLoss"] < run1["lossHistory"][0]["trainLoss"]
    assert run1["lossHistory"] == run2["lossHistory"]

    # Bit-for-bit identical weights.npz across identical seeds
    assert run1["weightsSha256"] == run2["weightsSha256"]

    ckpt1 = load_checkpoint_bundle(run1["bundleDir"])
    ckpt2 = load_checkpoint_bundle(run2["bundleDir"])
    assert ckpt1.style_vector.shape == (STYLE_SLOTS, 1, STYLE_DIM)
    assert ckpt1.style_vector_256.shape == (STYLE_DIM,)
    assert np.array_equal(ckpt1.style_vector, ckpt2.style_vector)
    assert np.array_equal(ckpt1.eq_gains_db, ckpt2.eq_gains_db)
    assert np.array_equal(ckpt1.prosody_params, ckpt2.prosody_params)
    assert np.all(np.abs(ckpt1.eq_gains_db) <= 6.0001)


def test_hindi_warm_experiment_training(tmp_path: Path) -> None:
    cfg = load_experiment_config("vaani_hindi_warm_v1")
    cfg["training"]["epochs"] = 20

    res = run_training(
        config=cfg,
        run_id="hindi-smoke-1",
        seed=42,
        output_dir=tmp_path / "hindi_bundle",
    )
    assert res["targetSlug"] == "vaani-hindi-warm-v1"
    assert res["voiceSlug"] == "vaani_hindi_warm_v1"
    assert res["finalTrainLoss"] < res["lossHistory"][0]["trainLoss"]

    ckpt = load_checkpoint_bundle(res["bundleDir"])
    assert ckpt.config["language"] == "hi"
    assert ckpt.config["base_voice"] == "hf_alpha"
    assert ckpt.style_vector.shape == (STYLE_SLOTS, 1, STYLE_DIM)
