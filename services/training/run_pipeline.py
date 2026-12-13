"""Shim exposing unified training pipeline CLI entrypoint."""

from vaani_training.run_pipeline import execute_pipeline, main

__all__ = ["execute_pipeline", "main"]

if __name__ == "__main__":
    main()
