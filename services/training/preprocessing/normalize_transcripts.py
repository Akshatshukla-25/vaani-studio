"""Shim exposing transcript normalization entrypoint."""

from vaani_training.preprocessing.normalize_transcripts import (
    main,
    normalize_manifest_transcripts,
    normalize_transcript,
)

__all__ = ["normalize_transcript", "normalize_manifest_transcripts", "main"]

if __name__ == "__main__":
    main()
