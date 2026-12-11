"""Configuration, path resolution, and experiment schema validation for Vaani training."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

PACKAGE_DIR = Path(__file__).resolve().parent
TRAINING_ROOT = PACKAGE_DIR.parent
DATASETS_DIR = TRAINING_ROOT / "datasets"
EXPERIMENTS_CONFIG_DIR = TRAINING_ROOT / "experiments" / "configs"
ARTIFACTS_DIR = TRAINING_ROOT / "artifacts"
BASELINES_DIR = ARTIFACTS_DIR / "baselines"
RUNS_DIR = ARTIFACTS_DIR / "runs"

DEFAULT_KOKORO_MODEL_PATH = Path(
    os.getenv("KOKORO_MODEL_PATH", os.path.expanduser("~/.local/share/kokoro/kokoro-v1.0.onnx"))
)
DEFAULT_KOKORO_VOICES_PATH = Path(
    os.getenv("KOKORO_VOICES_PATH", os.path.expanduser("~/.local/share/kokoro/voices-v1.0.bin"))
)

DEFAULT_EQ_FREQS_HZ: tuple[float, ...] = (
    80.0,
    125.0,
    200.0,
    315.0,
    500.0,
    800.0,
    1250.0,
    2000.0,
    2800.0,
    3500.0,
    4500.0,
    5600.0,
    7000.0,
    8500.0,
    10000.0,
    11500.0,
)

SAMPLE_RATE = 24000
STYLE_SLOTS = 510
STYLE_DIM = 256


@dataclass(frozen=True)
class TrainingPaths:
    """Resolved filesystem paths for datasets, experiments, weights, and artifacts."""

    root: Path = TRAINING_ROOT
    datasets_dir: Path = DATASETS_DIR
    experiments_dir: Path = EXPERIMENTS_CONFIG_DIR
    artifacts_dir: Path = ARTIFACTS_DIR
    baselines_dir: Path = BASELINES_DIR
    runs_dir: Path = RUNS_DIR
    kokoro_model_path: Path = DEFAULT_KOKORO_MODEL_PATH
    kokoro_voices_path: Path = DEFAULT_KOKORO_VOICES_PATH


def resolve_config_path(config_arg: str | Path) -> Path:
    """Resolve an experiment config path from a filesystem path or slug/filename."""
    candidate = Path(config_arg)
    if candidate.exists():
        return candidate.resolve()

    raw = str(config_arg).strip()
    names = [raw]
    if not raw.endswith(".json"):
        names.append(f"{raw}.json")
        names.append(f"{raw.replace('-', '_')}.json")

    for name in names:
        p = EXPERIMENTS_CONFIG_DIR / name
        if p.exists():
            return p.resolve()

    raise FileNotFoundError(f"Experiment config not found: {config_arg}")


def load_experiment_config(config_arg: str | Path) -> dict[str, Any]:
    """Load and validate an experiment JSON configuration file."""
    path = resolve_config_path(config_arg)
    with path.open("r", encoding="utf-8") as fh:
        cfg = json.load(fh)

    required_keys = (
        "modelSlug",
        "voiceSlug",
        "version",
        "baseModel",
        "baseVoice",
        "language",
        "supportedLanguages",
        "datasetName",
        "datasetVersion",
        "training",
        "evaluation",
    )
    missing = [k for k in required_keys if k not in cfg]
    if missing:
        raise ValueError(f"Experiment config {path} missing required keys: {missing}")

    cfg["_configPath"] = str(path)
    return cfg
