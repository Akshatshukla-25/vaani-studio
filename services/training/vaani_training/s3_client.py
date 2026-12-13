"""MinIO S3 storage adapter with offline local artifacts fallback."""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class S3Config:
    """Resolved object storage settings from environment variables."""

    endpoint: str | None
    bucket: str
    access_key: str
    secret_key: str
    region: str

    @classmethod
    def from_env(cls) -> "S3Config":
        endpoint = os.getenv("S3_ENDPOINT") or os.getenv("S3_ENDPOINT_URL") or None
        if endpoint is not None:
            endpoint = endpoint.strip() or None
        return cls(
            endpoint=endpoint,
            bucket=os.getenv("S3_BUCKET") or os.getenv("S3_BUCKET_NAME") or "vaani-storage",
            access_key=os.getenv("S3_ACCESS_KEY") or os.getenv("AWS_ACCESS_KEY_ID") or "vaaniadmin",
            secret_key=os.getenv("S3_SECRET_KEY") or os.getenv("AWS_SECRET_ACCESS_KEY") or "vaaniadmin_dev_pass",
            region=os.getenv("S3_REGION") or os.getenv("AWS_DEFAULT_REGION") or "us-east-1",
        )


class StorageBackend:
    """Upload artifacts to MinIO/S3 when S3_ENDPOINT is set, else mirror to local artifacts dir."""

    def __init__(self, local_fallback_root: str | Path, s3_config: S3Config | None = None):
        self.local_root = Path(local_fallback_root).resolve()
        self.local_root.mkdir(parents=True, exist_ok=True)
        self.s3_config = s3_config or S3Config.from_env()
        self._client = None

    @property
    def mode(self) -> str:
        return "s3" if self.s3_config.endpoint else "local"

    def _get_s3_client(self):
        if self._client is None:
            import boto3
            from botocore.client import Config

            self._client = boto3.client(
                "s3",
                endpoint_url=self.s3_config.endpoint,
                aws_access_key_id=self.s3_config.access_key,
                aws_secret_access_key=self.s3_config.secret_key,
                region_name=self.s3_config.region,
                config=Config(signature_version="s3v4"),
            )
            self._ensure_bucket()
        return self._client

    def _ensure_bucket(self) -> None:
        client = self._client
        try:
            client.head_bucket(Bucket=self.s3_config.bucket)
        except Exception:
            client.create_bucket(Bucket=self.s3_config.bucket)

    def put_file(self, local_path: str | Path, storage_key: str, content_type: str = "application/octet-stream") -> dict[str, str]:
        """Upload a local file to S3 or copy it into the local S3 mirror directory."""
        src = Path(local_path).resolve()
        clean_key = storage_key.lstrip("/")
        if self.s3_config.endpoint:
            client = self._get_s3_client()
            client.upload_file(
                str(src),
                self.s3_config.bucket,
                clean_key,
                ExtraArgs={"ContentType": content_type},
            )
            return {
                "backend": "s3",
                "bucket": self.s3_config.bucket,
                "storageKey": clean_key,
                "uri": f"s3://{self.s3_config.bucket}/{clean_key}",
            }

        dest = self.local_root / clean_key
        dest.parent.mkdir(parents=True, exist_ok=True)
        if src != dest:
            shutil.copy2(src, dest)
        return {
            "backend": "local",
            "bucket": self.s3_config.bucket,
            "storageKey": clean_key,
            "uri": str(dest),
        }
