"""Shim exposing Engine A vs Engine B A/B evaluation entrypoint."""

from vaani_training.evaluate import main, run_evaluation

__all__ = ["run_evaluation", "main"]

if __name__ == "__main__":
    main()
