"""Upload exported Engine B artifacts to MinIO S3 (or local fallback) and emit PENDING registry summary."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from vaani_training.config import ARTIFACTS_DIR
from vaani_training.s3_client import S3Config, StorageBackend


def register_training_artifacts(
    config: dict[str, Any],
    train_result: dict[str, Any],
    eval_report: dict[str, Any],
    exported: dict[str, Any],
    artifacts_fallback_dir: str | Path | None = None,
    disable_s3: bool = False,
) -> dict[str, Any]:
    """Upload bundle, model card, eval report, and A/B WAV samples, returning PENDING summary."""
    model_slug = config["modelSlug"]
    run_id = train_result["runId"]
    prefix = f"models/engine-b/{model_slug}/{run_id}"

    s3_cfg = (
        S3Config(endpoint=None, bucket="vaani-storage", access_key="", secret_key="", region="us-east-1")
        if disable_s3
        else S3Config.from_env()
    )
    fallback_root = (
        Path(artifacts_fallback_dir).resolve()
        if artifacts_fallback_dir
        else ARTIFACTS_DIR.resolve()
    )
    storage = StorageBackend(local_fallback_root=fallback_root, s3_config=s3_cfg)

    bundle_key = f"{prefix}/bundle.tar.gz"
    config_key = f"{prefix}/config.json"
    weights_key = f"{prefix}/weights.npz"
    checkpoint_key = f"{prefix}/checkpoint.json"
    model_card_key = f"{prefix}/model_card.md"
    eval_report_key = f"{prefix}/eval_report.json"

    storage.put_file(exported["bundleTarPath"], bundle_key, "application/gzip")
    storage.put_file(exported["configPath"], config_key, "application/json")
    storage.put_file(exported["weightsPath"], weights_key, "application/octet-stream")
    storage.put_file(exported["checkpointJsonPath"], checkpoint_key, "application/json")
    storage.put_file(exported["modelCardPath"], model_card_key, "text/markdown")
    storage.put_file(exported["evalReportPath"], eval_report_key, "application/json")

    sample_audio_keys: list[str] = []
    sample_pairs_with_keys: list[dict[str, Any]] = []
    for pair in eval_report.get("samplePairs", []):
        pid = pair["promptId"]
        key_a = f"{prefix}/samples/{pid}_engine_a.wav"
        key_b = f"{prefix}/samples/{pid}_engine_b.wav"
        storage.put_file(pair["engineAPath"], key_a, "audio/wav")
        storage.put_file(pair["engineBPath"], key_b, "audio/wav")
        sample_audio_keys.extend([key_a, key_b])
        sample_pairs_with_keys.append(
            {
                **pair,
                "engineAKey": key_a,
                "engineBKey": key_b,
            }
        )

    eng_a = eval_report["engineA"]
    eng_b = eval_report["engineB"]

    # Matches @vaani/contracts TrainingMetricsSchema and TrainingPipelineOutputSchema strictly
    metrics_payload = {
        "epochsCompleted": int(train_result["epochsCompleted"]),
        "finalTrainLoss": float(train_result["finalTrainLoss"]),
        "finalValLoss": float(train_result["finalValLoss"]),
        "lossHistory": list(train_result["lossHistory"]),
        "mcdProxy": float(eng_b["mcdProxy"]),
        "spectralDistance": float(eng_b["spectralDistance"]),
        "loudnessLufs": float(eng_b["loudnessLufs"]),
        "rmsDb": float(eng_b["rmsDb"]),
        "snrDb": float(eng_b["snrDb"]),
        "rtfLatency": float(eng_b["rtfLatency"]),
        "durationSec": float(train_result["durationSec"]),
        "baselineComparison": {
            "engineA": eng_a,
            "engineB": eng_b,
            "mcdImprovementPct": float(eval_report["mcdImprovementPct"]),
        },
    }

    return {
        "runId": run_id,
        "targetSlug": model_slug,
        "modelSlug": model_slug,
        "voiceSlug": config["voiceSlug"],
        "version": config["version"],
        "baseModel": config["baseModel"],
        "baseVoice": config["baseVoice"],
        "datasetName": train_result["datasetName"],
        "datasetVersion": train_result["datasetVersion"],
        "seed": int(train_result["seed"]),
        "status": "COMPLETED",
        "approvalStatus": "PENDING",
        "autoDeployed": False,
        "outputStorageKey": bundle_key,
        "checksumSha256": exported["checksumSha256"],
        "weightsSha256": exported["weightsSha256"],
        "sampleAudioKeys": sample_audio_keys,
        "samplePairs": sample_pairs_with_keys,
        "metrics": metrics_payload,
        "storageBackend": storage.mode,
        "artifacts": {
            "bundleKey": bundle_key,
            "configKey": config_key,
            "weightsKey": weights_key,
            "checkpointKey": checkpoint_key,
            "modelCardKey": model_card_key,
            "evalReportKey": eval_report_key,
            "localBundleDir": exported["bundleDir"],
            "localBundleTarGz": exported["bundleTarPath"],
            "localModelCardPath": exported["modelCardPath"],
            "localEvalReportPath": exported["evalReportPath"],
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Register exported Engine B artifacts to MinIO/local registry")
    parser.add_argument("--summary-json", required=True, help="JSON bundle metadata produced by run_pipeline")
    args = parser.parse_args()
    with Path(args.summary_json).open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    print(json.dumps(data, indent=2))


if __name__ == "__main__":
    main()
