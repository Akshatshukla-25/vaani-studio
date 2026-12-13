"""End-to-end tests for run_pipeline CLI, A/B WAV evaluation, SHA-256 export, and S3/local registration."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tarfile
from pathlib import Path

import soundfile as sf

from vaani_training.checkpoint import sha256_file
from vaani_training.config import SAMPLE_RATE
from vaani_training.s3_client import S3Config, StorageBackend


def test_run_pipeline_cli_end_to_end_offline_fallback(tmp_path: Path) -> None:
    output_json = tmp_path / "pipeline_summary.json"
    artifacts_dir = tmp_path / "artifacts"

    env = dict(os.environ)
    env.pop("S3_ENDPOINT", None)
    env.pop("S3_ENDPOINT_URL", None)

    cmd = [
        sys.executable,
        "-m",
        "vaani_training.run_pipeline",
        "--config",
        "vaani_acoustic_v1",
        "--run-id",
        "e2e-cli-01",
        "--seed",
        "42",
        "--artifacts-dir",
        str(artifacts_dir),
        "--output-json",
        str(output_json),
        "--no-s3",
    ]
    proc = subprocess.run(cmd, env=env, capture_output=True, text=True, check=True)
    assert proc.returncode == 0
    assert output_json.is_file()

    summary = json.loads(output_json.read_text(encoding="utf-8"))

    # Governance safety: never auto-deployed!
    assert summary["approvalStatus"] == "PENDING"
    assert summary["autoDeployed"] is False
    assert summary["status"] == "COMPLETED"
    assert summary["storageBackend"] == "local"

    # Contract fields matching @vaani/contracts TrainingPipelineOutputSchema
    assert summary["runId"] == "e2e-cli-01"
    assert summary["targetSlug"] == "vaani-acoustic-v1"
    assert summary["outputStorageKey"] == "models/engine-b/vaani-acoustic-v1/e2e-cli-01/bundle.tar.gz"
    assert len(summary["checksumSha256"]) == 64

    metrics = summary["metrics"]
    assert metrics["epochsCompleted"] == 45
    assert len(metrics["lossHistory"]) == 45
    assert metrics["snrDb"] > 15.0
    assert metrics["rtfLatency"] > 0.0
    comp = metrics["baselineComparison"]
    # Engine B must measurably reduce spectral distance and MCD-proxy vs un-adapted Engine A
    assert comp["engineB"]["spectralDistance"] < comp["engineA"]["spectralDistance"]
    assert comp["engineB"]["mcdProxy"] < comp["engineA"]["mcdProxy"]
    assert comp["mcdImprovementPct"] > 0.0

    # Verify SHA-256 of exported bundle.tar.gz and local fallback mirror
    tar_path = Path(summary["artifacts"]["localBundleTarGz"])
    mirrored_tar = artifacts_dir / summary["outputStorageKey"]
    assert tar_path.is_file()
    assert mirrored_tar.is_file()
    assert sha256_file(tar_path) == summary["checksumSha256"]
    assert sha256_file(mirrored_tar) == summary["checksumSha256"]

    with tarfile.open(tar_path, "r:gz") as tf:
        names = set(tf.getnames())
        assert {"config.json", "weights.npz"}.issubset(names)

    # Verify model card & evaluation report files
    model_card = Path(summary["artifacts"]["localModelCardPath"])
    eval_report = Path(summary["artifacts"]["localEvalReportPath"])
    assert model_card.is_file()
    assert "PENDING" in model_card.read_text(encoding="utf-8")
    assert eval_report.is_file()

    # Verify A/B sample WAV files exist and decode cleanly at 24 kHz
    assert len(summary["sampleAudioKeys"]) == 6  # 3 prompts * (A + B)
    for key in summary["sampleAudioKeys"]:
        wav = artifacts_dir / key
        assert wav.is_file()
        audio, sr = sf.read(str(wav), dtype="float32")
        assert sr == SAMPLE_RATE
        assert audio.ndim == 1 and audio.size > SAMPLE_RATE // 4


def test_storage_backend_uses_s3_client_when_configured(tmp_path: Path, monkeypatch) -> None:
    uploads: list[dict] = []

    class FakeS3Client:
        def head_bucket(self, Bucket: str) -> None:
            return None

        def upload_file(self, Filename: str, Bucket: str, Key: str, ExtraArgs=None) -> None:
            uploads.append(
                {"file": Filename, "bucket": Bucket, "key": Key, "extra": ExtraArgs}
            )

    cfg = S3Config(
        endpoint="http://127.0.0.1:9100",
        bucket="vaani-storage",
        access_key="vaaniadmin",
        secret_key="vaaniadmin_dev_pass",
        region="us-east-1",
    )
    backend = StorageBackend(local_fallback_root=tmp_path, s3_config=cfg)
    monkeypatch.setattr(backend, "_get_s3_client", lambda: FakeS3Client())

    sample_file = tmp_path / "dummy.bin"
    sample_file.write_bytes(b"vaani-checkpoint")
    res = backend.put_file(sample_file, "models/engine-b/test/bundle.tar.gz", "application/gzip")

    assert backend.mode == "s3"
    assert res["backend"] == "s3"
    assert res["uri"] == "s3://vaani-storage/models/engine-b/test/bundle.tar.gz"
    assert len(uploads) == 1
    assert uploads[0]["key"] == "models/engine-b/test/bundle.tar.gz"
