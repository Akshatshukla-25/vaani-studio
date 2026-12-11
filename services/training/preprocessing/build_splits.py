"""Shim exposing deterministic split builder entrypoint."""

from vaani_training.preprocessing.build_splits import build_splits, main

__all__ = ["build_splits", "main"]

if __name__ == "__main__":
    main()
