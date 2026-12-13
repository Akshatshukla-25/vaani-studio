"""Shim exposing Engine B training entrypoint."""

from vaani_training.train import main, run_training

__all__ = ["run_training", "main"]

if __name__ == "__main__":
    main()
