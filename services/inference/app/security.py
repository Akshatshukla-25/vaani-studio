"""Security helpers: internal API key verification, strict allowlist IDs, and path-traversal guards."""

from __future__ import annotations

import hmac
import io
import re
import tarfile
from pathlib import Path, PurePosixPath

from fastapi import Header, HTTPException, Request

SAFE_IDENTIFIER_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$")
SAFE_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")
SAFE_STORAGE_KEY_RE = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$")
SAFE_SHA256_RE = re.compile(r"^[a-fA-F0-9]{64}$")


def validate_identifier(
    value: str,
    field_name: str = "identifier",
    *,
    strict_slug: bool = False,
) -> str:
    """Reject raw filesystem paths, traversal tokens, and invalid characters."""
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be empty")
    if (
        ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or "\x00" in cleaned
        or ":" in cleaned
    ):
        raise ValueError(f"{field_name} contains disallowed path characters")
    pattern = SAFE_SLUG_RE if strict_slug else SAFE_IDENTIFIER_RE
    if not pattern.match(cleaned):
        raise ValueError(
            f"{field_name} '{cleaned}' does not match allowlisted identifier format"
        )
    return cleaned


def validate_storage_key(key: str, field_name: str = "storage_key") -> str:
    """Validate an object storage key or relative checkpoint path without traversal."""
    if not isinstance(key, str):
        raise ValueError(f"{field_name} must be a string")
    cleaned = key.strip()
    if not cleaned:
        raise ValueError(f"{field_name} must not be empty")
    if (
        cleaned.startswith("/")
        or "\\" in cleaned
        or "\x00" in cleaned
        or "://" in cleaned
        or ".." in cleaned
    ):
        raise ValueError(f"{field_name} contains unsafe path or URI sequence")
    if not SAFE_STORAGE_KEY_RE.match(cleaned):
        raise ValueError(f"{field_name} contains invalid characters")

    posix = PurePosixPath(cleaned)
    if posix.is_absolute():
        raise ValueError(f"{field_name} must be relative")
    for part in posix.parts:
        if part in ("", ".", "..") or ":" in part:
            raise ValueError(f"{field_name} contains disallowed path segment '{part}'")
    return posix.as_posix()


def validate_sha256_hex(value: str | None) -> str | None:
    """Validate an optional 64-char hex SHA-256 checksum."""
    if value is None:
        return None
    cleaned = value.strip().lower()
    if not SAFE_SHA256_RE.match(cleaned):
        raise ValueError("checksum_sha256 must be a 64-character hex SHA-256 digest")
    return cleaned


def safe_join_under(base_dir: Path, relative_path: str) -> Path:
    """Resolve relative_path inside base_dir, raising ValueError on directory escape."""
    rel = validate_storage_key(relative_path, "relative_path")
    base_resolved = base_dir.resolve()
    target = (base_resolved / rel).resolve()
    if target != base_resolved and not target.is_relative_to(base_resolved):
        raise ValueError("Resolved path escapes base directory")
    return target


def safe_extract_tar_gz(
    archive_bytes: bytes,
    dest_dir: Path,
    allowed_filenames: set[str] | None = None,
) -> list[str]:
    """Safely extract regular files from a .tar.gz archive without path traversal or links."""
    dest_resolved = dest_dir.resolve()
    dest_resolved.mkdir(parents=True, exist_ok=True)
    extracted: list[str] = []

    with tarfile.open(fileobj=io.BytesIO(archive_bytes), mode="r:gz") as tf:
        for member in tf.getmembers():
            if not member.isreg():
                continue
            member_name = member.name.lstrip("./")
            if not member_name:
                continue
            if (
                member.name.startswith("/")
                or "\\" in member.name
                or ".." in PurePosixPath(member.name).parts
            ):
                raise ValueError(f"Unsafe archive member path: {member.name}")
            if allowed_filenames is not None and member_name not in allowed_filenames:
                continue

            target = (dest_resolved / member_name).resolve()
            if not target.is_relative_to(dest_resolved):
                raise ValueError(f"Archive member escapes destination: {member.name}")
            target.parent.mkdir(parents=True, exist_ok=True)

            fh = tf.extractfile(member)
            if fh is None:
                continue
            with fh:
                target.write_bytes(fh.read())
            extracted.append(member_name)

    return extracted


async def require_internal_api_key(
    request: Request,
    x_vaani_internal_key: str | None = Header(
        default=None, alias="X-Vaani-Internal-Key"
    ),
) -> None:
    """Enforce X-Vaani-Internal-Key header on /internal/* routes when configured."""
    expected = ""
    if hasattr(request.app.state, "settings") and request.app.state.settings is not None:
        expected = request.app.state.settings.internal_api_key
    if not expected:
        return

    if not x_vaani_internal_key or not hmac.compare_digest(
        x_vaani_internal_key, expected
    ):
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: invalid or missing X-Vaani-Internal-Key header",
        )
