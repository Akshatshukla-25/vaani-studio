"""Generate and seed the pre-built baseline Engine B checkpoint artifact for vaani-acoustic-v1."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

from vaani_training.config import ARTIFACTS_DIR, BASELINES_DIR, load_experiment_config
from vaani_training.datasets.bootstrap import bootstrap_dataset
from vaani_training.evaluate import run_evaluation
from vaani_training.export_model import export_checkpoint
from vaani_training.s3_client import S3Config, StorageBackend
from vaani_training.train import run_training


def build_baseline_artifact(
    config_slug: str = "vaani_acoustic_v1",
    baseline_dir: str | Path | None = None,
    seed: int = 42,
    upload_s3: bool = False,
) -> dict[str, Any]:
    """Train, evaluate, and package the shipped baseline Engine B checkpoint bundle."""
    cfg = load_experiment_config(config_slug)
    slug = cfg["modelSlug"]
    out_root = Path(baseline_dir).resolve() if baseline_dir else (BASELINES_DIR / slug).resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    manifest_path = Path(__file__).resolve().parent.parent / "datasets" / "manifest.json"
    if not manifest_path.exists():
        bootstrap_dataset()

    train_res = run_training(
        config=cfg,
        run_id="baseline",
        seed=seed,
        manifest_path=manifest_path,
        output_dir=out_root,
    )
    eval_res = run_evaluation(
        config=cfg,
        bundle_dir=out_root,
        run_id="baseline",
        seed=seed,
        manifest_path=manifest_path,
        samples_dir=out_root / "samples",
    )
    exported = export_checkpoint(
        config=cfg,
        train_result=train_res,
        eval_report=eval_res,
        export_dir=out_root,
    )

    summary = {
        "modelSlug": slug,
        "voiceSlug": cfg["voiceSlug"],
        "version": cfg["version"],
        "baselineDir": str(out_root),
        "checksumSha256": exported["checksumSha256"],
        "weightsSha256": exported["weightsSha256"],
        "metrics": {
            "epochsCompleted": train_res["epochsCompleted"],
            "finalTrainLoss": train_res["finalTrainLoss"],
            "finalValLoss": train_res["finalValLoss"],
            "engineA": eval_res["engineA"],
            "engineB": eval_res["engineB"],
            "mcdImprovementPct": eval_res["mcdImprovementPct"],
            "spectralImprovementPct": eval_res["spectralImprovementPct"],
        },
        "uploaded": False,
    }

    summary_path = out_root / "baseline_summary.json"
    with summary_path.open("w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2, ensure_ascii=False)
        fh.write("\n")

    if upload_s3:
        upload_baseline_to_storage(out_root, slug=slug)
        summary["uploaded"] = True

    return summary


def upload_baseline_to_storage(
    baseline_dir: str | Path,
    slug: str = "vaani-acoustic-v1",
    s3_config: S3Config | None = None,
) -> dict[str, str]:
    """Upload the shipped baseline bundle to MinIO S3 (matching database seed keys + v1 bundle keys)."""
    src = Path(baseline_dir).resolve()
    cfg = s3_config or S3Config.from_env()
    storage = StorageBackend(local_fallback_root=ARTIFACTS_DIR.resolve(), s3_config=cfg)

    uploaded: dict[str, str] = {}
    file_mappings = [
        (src / "bundle.tar.gz", f"models/engine-b/{slug}/baseline/bundle.tar.gz", "application/gzip"),
        (src / "config.json", f"models/engine-b/{slug}/baseline/config.json", "application/json"),
        (src / "weights.npz", f"models/engine-b/{slug}/baseline/weights.npz", "application/octet-stream"),
        (src / "checkpoint.json", f"models/engine-b/{slug}/baseline/checkpoint.json", "application/json"),
        (src / "model_card.md", f"models/engine-b/{slug}/baseline/model_card.md", "text/markdown"),
        (src / "eval_report.json", f"models/engine-b/{slug}/baseline/eval_report.json", "application/json"),
        # Also mirror directly under models/engine-b/<slug>/ matching packages/database/src/seed.ts
        (src / "checkpoint.json", f"models/engine-b/{slug}/checkpoint.json", "application/json"),
        (src / "weights.npz", f"models/engine-b/{slug}/weights.npz", "application/octet-stream"),
        (src / "config.json", f"models/engine-b/{slug}/config.json", "application/json"),
        (src / "bundle.tar.gz", f"models/engine-b/{slug}/bundle.tar.gz", "application/gzip"),
    ]
    for fp, key, ctype in file_mappings:
        if fp.exists():
            res = storage.put_file(fp, key, ctype)
            uploaded[key] = res["uri"]

    samples_dir = src / "samples"
    if samples_dir.exists():
        for wav in sorted(samples_dir.glob("*.wav")):
            key = f"models/engine-b/{slug}/baseline/samples/{wav.name}"
            res = storage.put_file(wav, key, "audio/wav")
            uploaded[key] = res["uri"]

    return uploaded


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or seed pre-built Engine B baseline artifact")
    parser.add_argument("--config", default="vaani_acoustic_v1")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--upload-s3", action="store_true")
    parser.add_argument("--upload-only", action="store_true")
    args = parser.parse_args()

    cfg = load_experiment_config(args.config)
    bdir = BASELINES_DIR / cfg["modelSlug"]
    if args.upload_only and (bdir / "bundle.tar.gz").exists():
        res = upload_baseline_to_storage(bdir, slug=cfg["modelSlug"])
        print(json.dumps({"uploadedKeys": sorted(res.keys())}, indent=2))
    else:
        res = build_baseline_artifact(
            config_slug=args.config,
            baseline_dir=bdir,
            seed=args.seed,
            upload_s3=args.upload_s3,
        )
        print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
