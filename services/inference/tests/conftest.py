"""Pytest fixtures for Vaani inference service tests (offline local storage mode)."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import SERVICE_DIR, Settings
from app.main import create_app

TEST_INTERNAL_KEY = "vaani-test-internal-key"
AUTH_HEADERS = {"X-Vaani-Internal-Key": TEST_INTERNAL_KEY}


@pytest.fixture(scope="session")
def test_settings(tmp_path_factory: pytest.TempPathFactory) -> Settings:
    tmp_root = tmp_path_factory.mktemp("vaani_inference_test")
    registry_dir = tmp_root / "checkpoints"
    storage_dir = tmp_root / "storage"
    training_dir = tmp_root / "training_artifacts"

    # Seed a copy of the built-in baseline checkpoint into isolated test registry
    baseline_src = SERVICE_DIR / "checkpoints" / "vaani-acoustic-v1"
    if baseline_src.is_dir():
        shutil.copytree(baseline_src, registry_dir / "vaani-acoustic-v1")
    else:
        registry_dir.mkdir(parents=True, exist_ok=True)

    storage_dir.mkdir(parents=True, exist_ok=True)
    training_dir.mkdir(parents=True, exist_ok=True)

    return Settings(
        host="127.0.0.1",
        port=8100,
        internal_api_key=TEST_INTERNAL_KEY,
        kokoro_model_path=Path("~/.local/share/kokoro/kokoro-v1.0.onnx").expanduser(),
        kokoro_voices_path=Path("~/.local/share/kokoro/voices-v1.0.bin").expanduser(),
        checkpoint_registry_dir=registry_dir,
        training_artifacts_dir=training_dir,
        local_storage_dir=storage_dir,
        s3_endpoint=None,
        s3_region="us-east-1",
        s3_bucket="vaani-storage",
        s3_access_key="vaaniadmin",
        s3_secret_key="vaaniadmin_dev_pass",
        s3_force_path_style=True,
        max_concurrency=2,
        max_text_chars=5000,
        ffmpeg_bin="ffmpeg",
    )


@pytest.fixture(scope="session")
def client(test_settings: Settings) -> TestClient:
    app = create_app(test_settings)
    with TestClient(app) as tc:
        yield tc
