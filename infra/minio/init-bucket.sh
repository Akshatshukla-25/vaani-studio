#!/bin/sh
set -eu

MINIO_HOST="http://vaani-minio:9000"
ALIAS_NAME="vaani"
BUCKET="${S3_BUCKET:-vaani-storage}"

until mc alias set "$ALIAS_NAME" "$MINIO_HOST" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; do
  echo "[minio-init] Waiting for MinIO at $MINIO_HOST..."
  sleep 1
done

mc mb --ignore-existing "$ALIAS_NAME/$BUCKET"
mc anonymous set none "$ALIAS_NAME/$BUCKET"
echo "[minio-init] Verified private bucket: $BUCKET"
mc ls "$ALIAS_NAME"
