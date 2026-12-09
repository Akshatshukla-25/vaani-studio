"""Runtime configuration for the Vaani inference microservice."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

SERVICE_DIR = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    """Immutable snapshot of inference service configuration."""

    host: str
    port: int
    internal_api_key: str
    kokoro_model_path: Path
    kokoro_voices_path: Path
    checkpoint_registry_dir: Path
    training_artifacts_dir: Path
    local_storage_dir: Path
    s3_endpoint: str | None
    s3_region: str
    s3_bucket: str
    s3_access_key: str
    s3_secret_key: str
    s3_force_path_style: bool
    max_concurrency: int
    max_text_chars: int
    ffmpeg_bin: str


def get_settings() -> Settings:
    """Read current configuration from environment variables."""
    default_workers = min(4, max(2, (os.cpu_count() or 4) // 2))
    raw_port = os.getenv("INFERENCE_PORT") or os.getenv("PORT") or "8100"
    raw_s3 = os.getenv("S3_ENDPOINT", "").strip()

    return Settings(
        host=os.getenv("INFERENCE_HOST", "0.0.0.0"),
        port=int(raw_port),
        internal_api_key=os.getenv("INTERNAL_API_KEY", "").strip(),
        kokoro_model_path=Path(
            os.path.expanduser(
                os.getenv("KOKORO_MODEL_PATH", "~/.local/share/kokoro/kokoro-v1.0.onnx")
            )
        ),
        kokoro_voices_path=Path(
            os.path.expanduser(
                os.getenv("KOKORO_VOICES_PATH", "~/.local/share/kokoro/voices-v1.0.bin")
            )
        ),
        checkpoint_registry_dir=Path(
            os.path.expanduser(
                os.getenv("CHECKPOINT_REGISTRY_DIR", str(SERVICE_DIR / "checkpoints"))
            )
        ),
        training_artifacts_dir=Path(
            os.path.expanduser(
                os.getenv(
                    "TRAINING_ARTIFACTS_DIR",
                    str(SERVICE_DIR.parent / "training" / "artifacts"),
                )
            )
        ),
        local_storage_dir=Path(
            os.path.expanduser(
                os.getenv("LOCAL_STORAGE_DIR", str(SERVICE_DIR / "data" / "storage"))
            )
        ),
        s3_endpoint=raw_s3 or None,
        s3_region=os.getenv("S3_REGION", "us-east-1"),
        s3_bucket=os.getenv("S3_BUCKET", "vaani-storage"),
        s3_access_key=os.getenv("S3_ACCESS_KEY", "vaaniadmin"),
        s3_secret_key=os.getenv("S3_SECRET_KEY", "vaaniadmin_dev_pass"),
        s3_force_path_style=os.getenv("S3_FORCE_PATH_STYLE", "true").lower()
        in ("1", "true", "yes"),
        max_concurrency=max(
            1, int(os.getenv("INFERENCE_MAX_CONCURRENCY", str(default_workers)))
        ),
        max_text_chars=max(1, int(os.getenv("MAX_TEXT_CHARS", "5000"))),
        ffmpeg_bin=os.getenv("FFMPEG_BIN", "ffmpeg"),
    )
