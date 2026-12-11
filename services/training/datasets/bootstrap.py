"""CLI entrypoint shim for dataset corpus bootstrapper."""

from vaani_training.datasets.bootstrap import bootstrap_dataset, load_manifest, main, validate_consent_record

__all__ = ["bootstrap_dataset", "load_manifest", "validate_consent_record", "main"]

if __name__ == "__main__":
    main()
