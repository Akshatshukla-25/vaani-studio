"""Audio quality validation: sample rate, clipping, SNR, silence ratio, and duration."""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

from vaani_training.audio_features import extract_audio_metrics
from vaani_training.config import SAMPLE_RATE


@dataclass(frozen=True)
class AudioValidationThresholds:
    """Acceptance thresholds for reference speech clips."""

    expected_sample_rate: int | None = SAMPLE_RATE
    min_sample_rate: int = 16000
    max_clipped_ratio: float = 0.001
    max_peak_abs: float = 0.999
    min_snr_db: float = 15.0
    max_silence_ratio: float = 0.65
    min_active_duration_sec: float = 0.35
    min_duration_sec: float = 0.4
    max_duration_sec: float = 30.0


def validate_audio_file(
    wav_path: str | Path,
    thresholds: AudioValidationThresholds | None = None,
) -> dict[str, Any]:
    """Validate a single WAV/audio file against sample rate, clipping, SNR, and silence gates."""
    cfg = thresholds or AudioValidationThresholds()
    path = Path(wav_path)
    if not path.exists():
        return {
            "path": str(path),
            "passed": False,
            "reasons": ["file_not_found"],
            "metrics": None,
        }

    audio, sr = sf.read(str(path), dtype="float32")
    if audio.ndim > 1:
        audio = np.mean(audio, axis=1, dtype=np.float32)

    metrics = extract_audio_metrics(audio, int(sr))
    reasons: list[str] = []

    if metrics.sample_rate < cfg.min_sample_rate:
        reasons.append(f"sample_rate_below_min:{metrics.sample_rate}<{cfg.min_sample_rate}")
    if cfg.expected_sample_rate is not None and metrics.sample_rate != cfg.expected_sample_rate:
        reasons.append(
            f"unexpected_sample_rate:{metrics.sample_rate}!={cfg.expected_sample_rate}"
        )
    if metrics.clipped_ratio > cfg.max_clipped_ratio or metrics.peak_abs >= cfg.max_peak_abs:
        reasons.append(
            f"clipping_detected:peak={metrics.peak_abs:.4f},ratio={metrics.clipped_ratio:.6f}"
        )
    if metrics.snr_db < cfg.min_snr_db:
        reasons.append(f"low_snr:{metrics.snr_db:.2f}<{cfg.min_snr_db:.2f}")
    if metrics.silence_ratio > cfg.max_silence_ratio:
        reasons.append(f"excessive_silence:{metrics.silence_ratio:.3f}>{cfg.max_silence_ratio:.3f}")
    if metrics.active_duration_sec < cfg.min_active_duration_sec:
        reasons.append(
            f"insufficient_speech:{metrics.active_duration_sec:.3f}<{cfg.min_active_duration_sec:.3f}"
        )
    if metrics.duration_sec < cfg.min_duration_sec:
        reasons.append(f"too_short:{metrics.duration_sec:.3f}<{cfg.min_duration_sec:.3f}")
    if metrics.duration_sec > cfg.max_duration_sec:
        reasons.append(f"too_long:{metrics.duration_sec:.3f}>{cfg.max_duration_sec:.3f}")

    return {
        "path": str(path),
        "passed": len(reasons) == 0,
        "reasons": reasons,
        "metrics": asdict(metrics),
    }


def validate_manifest_audio(
    manifest: dict[str, Any],
    datasets_root: str | Path,
    thresholds: AudioValidationThresholds | None = None,
) -> dict[str, Any]:
    """Run audio validation across every clip referenced by a dataset manifest."""
    root = Path(datasets_root).resolve()
    results: list[dict[str, Any]] = []
    passed_items: list[dict[str, Any]] = []

    for item in manifest.get("items", []):
        wav_path = (root / item["audioPath"]).resolve()
        res = validate_audio_file(wav_path, thresholds=thresholds)
        res["clipId"] = item["clipId"]
        results.append(res)
        if res["passed"]:
            enriched = dict(item)
            enriched["audioMetrics"] = res["metrics"]
            passed_items.append(enriched)

    return {
        "totalClips": len(results),
        "passedCount": len(passed_items),
        "failedCount": len(results) - len(passed_items),
        "allPassed": len(passed_items) == len(results) and len(results) > 0,
        "results": results,
        "passedItems": passed_items,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate WAV clips in a Vaani dataset manifest")
    parser.add_argument("--manifest", required=True, help="Path to manifest.json")
    parser.add_argument("--min-snr-db", type=float, default=15.0)
    args = parser.parse_args()

    manifest_path = Path(args.manifest).resolve()
    with manifest_path.open("r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    report = validate_manifest_audio(
        manifest,
        manifest_path.parent,
        thresholds=AudioValidationThresholds(min_snr_db=args.min_snr_db),
    )
    print(json.dumps({k: v for k, v in report.items() if k != "passedItems"}, indent=2))


if __name__ == "__main__":
    main()
