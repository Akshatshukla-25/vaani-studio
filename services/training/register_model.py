"""Shim exposing Engine B artifact registration entrypoint."""

from vaani_training.register_model import main, register_training_artifacts

__all__ = ["register_training_artifacts", "main"]

if __name__ == "__main__":
    main()
