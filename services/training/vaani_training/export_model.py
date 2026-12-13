"""Export Engine B checkpoint bundle, SHA-256 checksums, model card, and eval report."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from vaani_training.checkpoint import package_bundle_tar_gz, sha256_file
from vaani_training.config import RUNS_DIR, load_experiment_config


def build_model_card_markdown(
    config: dict[str, Any],
    train_result: dict[str, Any],
    eval_report: dict[str, Any],
    bundle_sha256: str,
    weights_sha256: str,
) -> str:
    """Render a structured Model Card Markdown document for governance review."""
    eng_a = eval_report["engineA"]
    eng_b = eval_report["engineB"]
    return f"""# Model Card: {config.get("displayName", config["modelSlug"])}

## Governance & Deployment Status
- **Model Slug:** `{config["modelSlug"]}`
- **Voice Slug:** `{config["voiceSlug"]}`
- **Version:** `{config["version"]}`
- **Run ID:** `{train_result["runId"]}`
- **Approval Status:** `PENDING` (human admin review required before deployment)
- **Auto-Deployed:** `false`

## Lineage & Provenance
- **Base Model:** `{config["baseModel"]}`
- **Base Voice:** `{config["baseVoice"]}`
- **Target Language(s):** `{", ".join(config["supportedLanguages"])}`
- **Dataset:** `{train_result["datasetName"]}@{train_result["datasetVersion"]}` (Consent Verified)
- **Random Seed:** `{train_result["seed"]}`
- **Bundle SHA-256:** `{bundle_sha256}`
- **Weights SHA-256:** `{weights_sha256}`

## Training Summary
- **Epochs Completed:** `{train_result["epochsCompleted"]}` (Best Epoch: `{train_result["bestEpoch"]}`)
- **Final Train Loss:** `{train_result["finalTrainLoss"]:.6f}`
- **Final Val Loss:** `{train_result["finalValLoss"]:.6f}`
- **Best Val Loss:** `{train_result["bestValLoss"]:.6f}`
- **Split Counts:** `{json.dumps(train_result["splits"]["counts"])}`

## Objective A/B Evaluation (Engine A vs Engine B)
| Metric | Engine A (`{config["baseModel"]}`) | Engine B (`{config["modelSlug"]}`) |
|---|---:|---:|
| Spectral Envelope Distance (dB, lower is better) | {eng_a["spectralDistance"]:.4f} | {eng_b["spectralDistance"]:.4f} |
| MCD Proxy (dB, lower is better) | {eng_a["mcdProxy"]:.4f} | {eng_b["mcdProxy"]:.4f} |
| Integrated Loudness (LUFS) | {eng_a["loudnessLufs"]:.3f} | {eng_b["loudnessLufs"]:.3f} |
| RMS Level (dBFS) | {eng_a["rmsDb"]:.3f} | {eng_b["rmsDb"]:.3f} |
| Estimated SNR (dB) | {eng_a["snrDb"]:.3f} | {eng_b["snrDb"]:.3f} |
| RTF Latency | {eng_a["rtfLatency"]:.4f} | {eng_b["rtfLatency"]:.4f} |

- **MCD Improvement:** `{eval_report["mcdImprovementPct"]:+.2f}%`
- **Spectral Envelope Improvement:** `{eval_report["spectralImprovementPct"]:+.2f}%`

## Intended Use & Guardrails
- Intended exclusively for licensed Vaani Studio audio production and evaluation.
- Consent-verified training data only; prohibited for deceptive impersonation or unauthorized cloning.
"""


def export_checkpoint(
    config: dict[str, Any],
    train_result: dict[str, Any],
    eval_report: dict[str, Any],
    export_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Package Engine B bundle, compute SHA-256 checksums, and write model card & eval report."""
    run_id = train_result["runId"]
    bundle_dir = Path(train_result["bundleDir"]).resolve()
    out_dir = (
        Path(export_dir).resolve()
        if export_dir
        else (RUNS_DIR / config["modelSlug"] / run_id / "export").resolve()
    )
    out_dir.mkdir(parents=True, exist_ok=True)

    bundle_tar_path = out_dir / "bundle.tar.gz"
    package_bundle_tar_gz(bundle_dir, bundle_tar_path)
    bundle_sha256 = sha256_file(bundle_tar_path)
    weights_sha256 = sha256_file(bundle_dir / "weights.npz")

    with (bundle_dir / "config.json").open("r", encoding="utf-8") as fh:
        bundle_cfg = json.load(fh)

    checkpoint_manifest = dict(bundle_cfg)
    checkpoint_manifest["bundle_sha256"] = bundle_sha256
    checkpoint_manifest["approval_status"] = "PENDING"
    checkpoint_manifest["exported_at"] = datetime.now(timezone.utc).isoformat()
    checkpoint_json_path = out_dir / "checkpoint.json"
    with checkpoint_json_path.open("w", encoding="utf-8") as fh:
        json.dump(checkpoint_manifest, fh, indent=2, sort_keys=True)
        fh.write("\n")

    eval_report_full = {
        **eval_report,
        "modelSlug": config["modelSlug"],
        "voiceSlug": config["voiceSlug"],
        "version": config["version"],
        "baseModel": config["baseModel"],
        "baseVoice": config["baseVoice"],
        "datasetName": train_result["datasetName"],
        "datasetVersion": train_result["datasetVersion"],
        "seed": train_result["seed"],
        "bundleSha256": bundle_sha256,
        "weightsSha256": weights_sha256,
        "exportedAt": checkpoint_manifest["exported_at"],
    }
    eval_report_path = out_dir / "eval_report.json"
    with eval_report_path.open("w", encoding="utf-8") as fh:
        json.dump(eval_report_full, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    model_card_md = build_model_card_markdown(
        config=config,
        train_result=train_result,
        eval_report=eval_report,
        bundle_sha256=bundle_sha256,
        weights_sha256=weights_sha256,
    )
    model_card_path = out_dir / "model_card.md"
    model_card_path.write_text(model_card_md, encoding="utf-8")

    return {
        "runId": run_id,
        "targetSlug": config["modelSlug"],
        "bundleDir": str(bundle_dir),
        "exportDir": str(out_dir),
        "bundleTarPath": str(bundle_tar_path),
        "configPath": str(bundle_dir / "config.json"),
        "weightsPath": str(bundle_dir / "weights.npz"),
        "checkpointJsonPath": str(checkpoint_json_path),
        "modelCardPath": str(model_card_path),
        "evalReportPath": str(eval_report_path),
        "checksumSha256": bundle_sha256,
        "weightsSha256": weights_sha256,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export a trained Engine B bundle with checksums & model card")
    parser.add_argument("--config", required=True)
    parser.add_argument("--train-json", required=True)
    parser.add_argument("--eval-json", required=True)
    parser.add_argument("--export-dir", default=None)
    args = parser.parse_args()

    cfg = load_experiment_config(args.config)
    with Path(args.train_json).open("r", encoding="utf-8") as fh:
        train_res = json.load(fh)
    with Path(args.eval_json).open("r", encoding="utf-8") as fh:
        eval_res = json.load(fh)
    exported = export_checkpoint(cfg, train_res, eval_res, export_dir=args.export_dir)
    print(json.dumps(exported, indent=2))


if __name__ == "__main__":
    main()
