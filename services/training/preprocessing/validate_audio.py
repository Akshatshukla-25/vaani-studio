"""Shim exposing audio validation entrypoint."""

from vaani_training.preprocessing.validate_audio import (
    AudioValidationThresholds,
    main,
    validate_audio_file,
    validate_manifest_audio,
)

__all__ = [
    "AudioValidationThresholds",
    "validate_audio_file",
    "validate_manifest_audio",
    "main",
]

if __name__ == "__main__":
    main()
