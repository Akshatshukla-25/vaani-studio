"""Object storage abstraction supporting MinIO S3 and offline local directory fallback."""

from __future__ import annotations

import logging
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import Settings
from .security import safe_join_under, validate_storage_key

logger = logging.getLogger(__name__)


class StorageService:
    """Uploads synthesized audio and fetches Engine B checkpoints from MinIO S3 or local disk."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._s3_endpoint = settings.s3_endpoint
        self._s3_bucket = settings.s3_bucket
        self._local_dir = settings.local_storage_dir.resolve()
        self._client = None
        self._bucket_checked = False

        if self._s3_endpoint:
            addressing = "path" if settings.s3_force_path_style else "auto"
            self._client = boto3.client(
                "s3",
                endpoint_url=self._s3_endpoint,
                aws_access_key_id=settings.s3_access_key,
                aws_secret_access_key=settings.s3_secret_key,
                region_name=settings.s3_region,
                config=Config(
                    signature_version="s3v4",
                    s3={"addressing_style": addressing},
                    connect_timeout=5,
                    read_timeout=15,
                    retries={"max_attempts": 2, "mode": "standard"},
                ),
            )
        else:
            self._local_dir.mkdir(parents=True, exist_ok=True)

    @property
    def is_s3_enabled(self) -> bool:
        return self._client is not None

    @property
    def local_dir(self) -> Path:
        return self._local_dir

    def _ensure_bucket(self) -> None:
        if self._client is None or self._bucket_checked:
            return
        try:
            self._client.head_bucket(Bucket=self._s3_bucket)
            self._bucket_checked = True
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code in ("404", "NoSuchBucket"):
                self._client.create_bucket(Bucket=self._s3_bucket)
                self._bucket_checked = True
            else:
                raise

    def upload_bytes(self, storage_key: str, data: bytes, content_type: str) -> str:
        """Store artifact bytes at storage_key and return the validated storage_key."""
        key = validate_storage_key(storage_key, "storage_key")
        if self._client is not None:
            self._ensure_bucket()
            self._client.put_object(
                Bucket=self._s3_bucket,
                Key=key,
                Body=data,
                ContentType=content_type,
            )
            return key

        target = safe_join_under(self._local_dir, key)
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(target.suffix + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(target)
        return key

    def download_bytes(self, storage_key: str) -> bytes:
        """Fetch artifact bytes from S3 or local fallback directory."""
        key = validate_storage_key(storage_key, "storage_key")
        if self._client is not None:
            resp = self._client.get_object(Bucket=self._s3_bucket, Key=key)
            body = resp["Body"]
            try:
                return body.read()
            finally:
                body.close()

        target = safe_join_under(self._local_dir, key)
        if not target.is_file():
            raise FileNotFoundError(f"Storage key not found in local fallback: {key}")
        return target.read_bytes()

    def exists(self, storage_key: str) -> bool:
        """Check whether storage_key exists in S3 or local fallback directory."""
        key = validate_storage_key(storage_key, "storage_key")
        if self._client is not None:
            try:
                self._client.head_object(Bucket=self._s3_bucket, Key=key)
                return True
            except ClientError:
                return False

        target = safe_join_under(self._local_dir, key)
        return target.is_file()
