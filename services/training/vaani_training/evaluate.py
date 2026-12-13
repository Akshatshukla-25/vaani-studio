"""A/B acoustic evaluation comparing base Engine A against a trained Engine B checkpoint."""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from vaani_training.audio_features import (
    compute_eq_band_profile_db,
    compute_rms_db,
    compute_spectral_distance_and_mcd,
    estimate_lufs,
    estimate_snr_db,
)
from vaani_training.checkpoint import apply_acoustic_eq, load_checkpoint_bundle
from vaani_training.config import DATASETS_DIR, RUNS_DIR, load_experiment_config
from vaani_training.datasets.bootstrap import load_manifest
from vaani_training.kokoro_adapter import synthesize_kokoro
from vaani_training.preprocessing.build_splits import build_splits
from vaani_training.preprocessing.normalize_transcripts import normalize_manifest_transcripts


def _synthesize_engine_a(
    text: str,
    base_voice: str,
    language: str,
) -> tuple[np.ndarray, int, float]:
    t0 = time.perf_counter()
    audio, sr = synthesize_kokoro(text=text, voice=base_voice, lang=language, speed=1.0)
    elapsed = time.perf_counter() - t0
    dur = max(1e-6, len(audio) / float(sr))
    return audio, sr, elapsed / dur


def _synthesize_engine_b(
    text: str,
    checkpoint_bundle: Any,
    language: str,
) -> tuple[np.ndarray, int, float]:
    t0 = time.perf_counter()
    speed_mult = float(checkpoint_bundle.prosody_params[0])
    output_gain_db = float(checkpoint_bundle.prosody_params[3])
    raw_audio, sr = synthesize_kokoro(
        text=text,
        voice=checkpoint_bundle.style_vector,
        lang=language,
        speed=speed_mult,
    )
    shaped = apply_acoustic_eq(
        raw_audio,
        sample_rate=sr,
        eq_freq_hz=checkpoint_bundle.eq_freq_hz,
        eq_gains_db=checkpoint_bundle.eq_gains_db,
        output_gain_db=output_gain_db,
    )
    elapsed = time.perf_counter() - t0
    dur = max(1e-6, len(shaped) / float(sr))
    return shaped, sr, elapsed / dur


def run_evaluation(
    config: dict[str, Any],
    bundle_dir: str | Path,
    run_id: str,
    seed: int = 42,
    manifest_path: str | Path | None = None,
    samples_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Run blinded A/B synthesis over validation references and evaluation prompts."""
    ckpt = load_checkpoint_bundle(bundle_dir)
    m_path = Path(manifest_path).resolve() if manifest_path else (DATASETS_DIR / "manifest.json").resolve()
    manifest = load_manifest(m_path)
    datasets_root = m_path.parent

    speaker_filter = config.get("targetSpeakerFilter")
    lang_filter = set(config.get("supportedLanguages") or [config["language"]])
    filtered_items = [
        it
        for it in manifest.get("items", [])
        if (not speaker_filter or it.get("speakerId") == speaker_filter)
        and (it.get("language") in lang_filter)
    ]
    normalized_items = normalize_manifest_transcripts(filtered_items)
    tcfg = config["training"]
    splits = build_splits(
        normalized_items,
        seed=seed,
        train_ratio=float(tcfg.get("trainRatio", 0.66)),
        val_ratio=float(tcfg.get("valRatio", 0.17)),
        test_ratio=float(tcfg.get("testRatio", 0.17)),
    )
    heldout_items = (splits["val"] + splits["test"]) or splits["train"][:1]

    out_samples_dir = (
        Path(samples_dir).resolve()
        if samples_dir
        else (RUNS_DIR / config["modelSlug"] / run_id / "samples").resolve()
    )
    out_samples_dir.mkdir(parents=True, exist_ok=True)

    base_voice = config["baseVoice"]

    # 1. Held-out reference validation: compute spectral distance + MCD-proxy vs reference WAVs
    a_spec_dists: list[float] = []
    b_spec_dists: list[float] = []
    a_mcds: list[float] = []
    b_mcds: list[float] = []
    a_lufs_vals: list[float] = []
    b_lufs_vals: list[float] = []
    a_rms_vals: list[float] = []
    b_rms_vals: list[float] = []
    a_snr_vals: list[float] = []
    b_snr_vals: list[float] = []
    a_rtfs: list[float] = []
    b_rtfs: list[float] = []
    ref_envs: list[np.ndarray] = []

    for item in heldout_items:
        ref_path = (datasets_root / item["audioPath"]).resolve()
        ref_audio, ref_sr = sf.read(str(ref_path), dtype="float32")
        if ref_audio.ndim > 1:
            ref_audio = np.mean(ref_audio, axis=1, dtype=np.float32)
        ref_envs.append(compute_eq_band_profile_db(ref_audio, ref_sr))

        lang = item.get("language", config["language"])
        audio_a, sr_a, rtf_a = _synthesize_engine_a(item["transcript"], base_voice, lang)
        audio_b, sr_b, rtf_b = _synthesize_engine_b(item["transcript"], ckpt, lang)

        sd_a, mcd_a = compute_spectral_distance_and_mcd(audio_a, ref_audio, sr_a)
        sd_b, mcd_b = compute_spectral_distance_and_mcd(audio_b, ref_audio, sr_b)

        a_spec_dists.append(sd_a)
        b_spec_dists.append(sd_b)
        a_mcds.append(mcd_a)
        b_mcds.append(mcd_b)
        a_lufs_vals.append(estimate_lufs(audio_a, sr_a))
        b_lufs_vals.append(estimate_lufs(audio_b, sr_b))
        a_rms_vals.append(compute_rms_db(audio_a))
        b_rms_vals.append(compute_rms_db(audio_b))
        a_snr_vals.append(estimate_snr_db(audio_a, sr_a))
        b_snr_vals.append(estimate_snr_db(audio_b, sr_b))
        a_rtfs.append(rtf_a)
        b_rtfs.append(rtf_b)

    ref_centroid_env = np.mean(np.stack(ref_envs), axis=0)

    # 2. Synthesize A/B comparison WAV files for evaluation prompts
    prompts = config.get("evaluation", {}).get("prompts") or [
        {
            "promptId": "eval_01",
            "language": config["language"],
            "text": heldout_items[0]["transcript"],
        }
    ]

    sample_pairs: list[dict[str, Any]] = []
    for prompt in prompts:
        pid = prompt["promptId"]
        lang = prompt.get("language", config["language"])
        text = prompt["text"]

        audio_a, sr_a, rtf_a = _synthesize_engine_a(text, base_voice, lang)
        audio_b, sr_b, rtf_b = _synthesize_engine_b(text, ckpt, lang)

        path_a = out_samples_dir / f"{pid}_engine_a.wav"
        path_b = out_samples_dir / f"{pid}_engine_b.wav"
        sf.write(str(path_a), audio_a, sr_a, subtype="PCM_16")
        sf.write(str(path_b), audio_b, sr_b, subtype="PCM_16")

        env_a = compute_eq_band_profile_db(audio_a, sr_a)
        env_b = compute_eq_band_profile_db(audio_b, sr_b)

        sample_pairs.append(
            {
                "promptId": pid,
                "language": lang,
                "text": text,
                "engineAPath": str(path_a),
                "engineBPath": str(path_b),
                "engineAMetrics": {
                    "durationSec": round(len(audio_a) / float(sr_a), 4),
                    "loudnessLufs": round(estimate_lufs(audio_a, sr_a), 3),
                    "rmsDb": round(compute_rms_db(audio_a), 3),
                    "snrDb": round(estimate_snr_db(audio_a, sr_a), 3),
                    "rtfLatency": round(rtf_a, 4),
                    "centroidSpectralDistance": round(
                        float(np.sqrt(np.mean((env_a - ref_centroid_env) ** 2))), 4
                    ),
                },
                "engineBMetrics": {
                    "durationSec": round(len(audio_b) / float(sr_b), 4),
                    "loudnessLufs": round(estimate_lufs(audio_b, sr_b), 3),
                    "rmsDb": round(compute_rms_db(audio_b), 3),
                    "snrDb": round(estimate_snr_db(audio_b, sr_b), 3),
                    "rtfLatency": round(rtf_b, 4),
                    "centroidSpectralDistance": round(
                        float(np.sqrt(np.mean((env_b - ref_centroid_env) ** 2))), 4
                    ),
                },
            }
        )

    engine_a_summary = {
        "spectralDistance": round(float(np.mean(a_spec_dists)), 4),
        "mcdProxy": round(float(np.mean(a_mcds)), 4),
        "loudnessLufs": round(float(np.mean(a_lufs_vals)), 3),
        "rmsDb": round(float(np.mean(a_rms_vals)), 3),
        "snrDb": round(float(np.mean(a_snr_vals)), 3),
        "rtfLatency": round(float(np.mean(a_rtfs)), 4),
    }
    engine_b_summary = {
        "spectralDistance": round(float(np.mean(b_spec_dists)), 4),
        "mcdProxy": round(float(np.mean(b_mcds)), 4),
        "loudnessLufs": round(float(np.mean(b_lufs_vals)), 3),
        "rmsDb": round(float(np.mean(b_rms_vals)), 3),
        "snrDb": round(float(np.mean(b_snr_vals)), 3),
        "rtfLatency": round(float(np.mean(b_rtfs)), 4),
    }

    mcd_a_mean = max(1e-6, engine_a_summary["mcdProxy"])
    mcd_improvement_pct = round(
        ((mcd_a_mean - engine_b_summary["mcdProxy"]) / mcd_a_mean) * 100.0,
        2,
    )
    spec_a_mean = max(1e-6, engine_a_summary["spectralDistance"])
    spec_improvement_pct = round(
        ((spec_a_mean - engine_b_summary["spectralDistance"]) / spec_a_mean) * 100.0,
        2,
    )

    return {
        "runId": run_id,
        "targetSlug": config["modelSlug"],
        "heldoutClipCount": len(heldout_items),
        "promptCount": len(sample_pairs),
        "engineA": engine_a_summary,
        "engineB": engine_b_summary,
        "mcdImprovementPct": mcd_improvement_pct,
        "spectralImprovementPct": spec_improvement_pct,
        "samplePairs": sample_pairs,
        "samplesDir": str(out_samples_dir),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate Engine A vs trained Engine B checkpoint")
    parser.add_argument("--config", required=True, help="Experiment config path or slug")
    parser.add_argument("--bundle-dir", required=True, help="Path to trained checkpoint bundle directory")
    parser.add_argument("--run-id", required=True, help="Training run ID")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--manifest", default=None)
    parser.add_argument("--samples-dir", default=None)
    args = parser.parse_args()

    cfg = load_experiment_config(args.config)
    report = run_evaluation(
        config=cfg,
        bundle_dir=args.bundle_dir,
        run_id=args.run_id,
        seed=args.seed,
        manifest_path=args.manifest,
        samples_dir=args.samples_dir,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
