"""Transcript normalization for English and Hindi/Devanagari speech training corpora."""

from __future__ import annotations

import argparse
import json
import re
import unicodedata
from pathlib import Path
from typing import Any

_EN_ABBREVIATIONS = (
    (re.compile(r"\bDr\."), "Doctor"),
    (re.compile(r"\bMr\."), "Mister"),
    (re.compile(r"\bMrs\."), "Missus"),
    (re.compile(r"\bMs\."), "Miss"),
    (re.compile(r"\bvs\.", re.IGNORECASE), "versus"),
    (re.compile(r"\betc\.", re.IGNORECASE), "etcetera"),
)

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufeff]")
_MULTI_SPACE_RE = re.compile(r"\s+")
_SPACE_BEFORE_PUNCT_RE = re.compile(r"\s+([,.;:!?।])")


def normalize_transcript(text: str, language: str = "en-us") -> str:
    """Clean, Unicode-normalize, and punctuate an English or Hindi transcript."""
    cleaned = unicodedata.normalize("NFC", text or "")
    cleaned = _CONTROL_CHARS_RE.sub("", cleaned)
    cleaned = (
        cleaned.replace("\u201c", '"')
        .replace("\u201d", '"')
        .replace("\u2018", "'")
        .replace("\u2019", "'")
        .replace("\u2014", ", ")
        .replace("\u2013", ", ")
    )

    lang_norm = (language or "en-us").strip().lower()
    if lang_norm.startswith("en"):
        for pattern, repl in _EN_ABBREVIATIONS:
            cleaned = pattern.sub(repl, cleaned)
    elif lang_norm.startswith("hi"):
        # Standardize ASCII pipe used as Devanagari danda
        cleaned = re.sub(r"\|+", "।", cleaned)

    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned).strip()
    cleaned = _SPACE_BEFORE_PUNCT_RE.sub(r"\1", cleaned)
    return cleaned


def normalize_manifest_transcripts(manifest_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Return normalized copies of manifest items with normalizedTranscript and charCount."""
    out: list[dict[str, Any]] = []
    for item in manifest_items:
        norm_text = normalize_transcript(item.get("transcript", ""), item.get("language", "en-us"))
        if not norm_text:
            raise ValueError(f"Empty transcript after normalization for clip {item.get('clipId')}")
        updated = dict(item)
        updated["rawTranscript"] = item.get("transcript", "")
        updated["transcript"] = norm_text
        updated["charCount"] = len(norm_text)
        out.append(updated)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Normalize transcripts in a dataset manifest")
    parser.add_argument("--manifest", required=True)
    args = parser.parse_args()
    path = Path(args.manifest).resolve()
    with path.open("r", encoding="utf-8") as fh:
        manifest = json.load(fh)
    normalized = normalize_manifest_transcripts(manifest.get("items", []))
    print(json.dumps({"count": len(normalized), "items": normalized}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
