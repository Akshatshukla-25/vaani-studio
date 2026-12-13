"""Unified CLI entrypoint for Engine B training, A/B evaluation, export, and registry upload."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from vaani_training.config import DATASETS_DIR, RUNS_DIR, load_experiment_config
from vaani_training.datasets.bootstrap import bootstrap_dataset
from vaani_training.evaluate import run_evaluation
from vaani_training.export_model import export_checkpoint
from vaani_training.register_model import register_training_artifacts
from vaani_training.train import run_training


def execute_pipeline(
    config_arg: str | Path,
    run_id: str,
    seed: int | None = None,
    manifest_path: str | Path | None = None,
    output_json: str | Path | None = None,
    artifacts_dir: str | Path | None = None,
    disable_s3: bool = False,
    bootstrap_if_missing: bool = True,
) -> dict[str, Any]:
    """Execute end-to-end Engine B training, A/B evaluation, export, and registration."""
    cfg = load_experiment_config(config_arg)
    effective_seed = int(seed if seed is not None else cfg["training"].get("defaultSeed", 42))

    resolved_manifest = Path(manifest_path).resolve() if manifest_path else (DATASETS_DIR / "manifest.json").resolve()
    if not resolved_manifest.exists():
        if not bootstrap_if_missing:
            raise FileNotFoundError(f"Dataset manifest not found at {resolved_manifest}")
        bootstrap_dataset(datasets_dir=resolved_manifest.parent, dataset_name=cfg["datasetName"])

    base_run_dir = (
        (Path(artifacts_dir).resolve() / cfg["modelSlug"] / run_id)
        if artifacts_dir
        else (RUNS_DIR / cfg["modelSlug"] / run_id)
    )

    train_res = run_training(
        config=cfg,
        run_id=run_id,
        seed=effective_seed,
        manifest_path=resolved_manifest,
        output_dir=base_run_dir / "bundle",
    )
    eval_res = run_evaluation(
        config=cfg,
        bundle_dir=train_res["bundleDir"],
        run_id=run_id,
        seed=effective_seed,
        manifest_path=resolved_manifest,
        samples_dir=base_run_dir / "samples",
    )
    exported = export_checkpoint(
        config=cfg,
        train_result=train_res,
        eval_report=eval_res,
        export_dir=base_run_dir / "export",
    )
    summary = register_training_artifacts(
        config=cfg,
        train_result=train_res,
        eval_report=eval_res,
        exported=exported,
        artifacts_fallback_dir=Path(artifacts_dir).resolve() if artifacts_dir else None,
        disable_s3=disable_s3,
    )

    # Always enforce non-auto-deployed governance gate
    summary["approvalStatus"] = "PENDING"
    summary["autoDeployed"] = False

    if output_json:
        out_path = Path(output_json).resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = out_path.with_suffix(out_path.suffix + ".tmp")
        with tmp_path.open("w", encoding="utf-8") as fh:
            json.dump(summary, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        tmp_path.replace(out_path)

    return summary


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Run Vaani Studio Engine B fine-tuning, evaluation, and registry pipeline"
    )
    parser.add_argument("--config", required=True, help="Experiment config path or slug")
    parser.add_argument("--run-id", required=True, help="Unique training run ID")
    parser.add_argument("--seed", type=int, default=None, help="Deterministic random seed")
    parser.add_argument("--output-json", required=False, help="Output summary JSON path")
    parser.add_argument("--manifest", required=False, help="Optional dataset manifest.json path")
    parser.add_argument("--artifacts-dir", required=False, help="Optional base artifacts output directory")
    parser.add_argument("--no-s3", action="store_true", help="Force local artifacts fallback without S3 upload")
    args = parser.parse_args()

    summary = execute_pipeline(
        config_arg=args.config,
        run_id=args.run_id,
        seed=args.seed,
        manifest_path=args.manifest,
        output_json=args.output_json,
        artifacts_dir=args.artifacts_dir,
        disable_s3=args.no_s3,
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
