"""Engine B checkpoint serialization, deterministic packaging, and acoustic EQ DSP."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import tarfile
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from vaani_training.config import DEFAULT_EQ_FREQS_HZ, SAMPLE_RATE, STYLE_DIM, STYLE_SLOTS

FIXED_ZIP_DATE = (2026, 1, 1, 0, 0, 0)


@dataclass
class EngineBCheckpoint:
    """In-memory representation of a Vaani Engine B checkpoint bundle."""

    config: dict[str, Any]
    style_vector: np.ndarray        # (510, 1, 256) float32
    style_vector_256: np.ndarray    # (256,) float32
    style_delta: np.ndarray         # (510, 1, 256) float32
    eq_freq_hz: np.ndarray          # (K,) float32
    eq_gains_db: np.ndarray         # (K,) float32
    prosody_params: np.ndarray      # (4,) float32: [speed_mult, pitch_st, target_lufs, output_gain_db]


def sha256_file(path: str | Path) -> str:
    """Compute hex SHA-256 checksum of a file on disk."""
    h = hashlib.sha256()
    with Path(path).open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def save_deterministic_npz(path: str | Path, arrays: dict[str, np.ndarray]) -> Path:
    """Write a deterministic .npz archive with fixed Zip timestamps and sorted keys."""
    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
        for key in sorted(arrays.keys()):
            buf = io.BytesIO()
            np.lib.format.write_array(buf, np.asarray(arrays[key], dtype=np.float32), allow_pickle=False)
            zinfo = zipfile.ZipInfo(filename=f"{key}.npy", date_time=FIXED_ZIP_DATE)
            zinfo.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(zinfo, buf.getvalue())
    return out_path


def apply_acoustic_eq(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    eq_freq_hz: np.ndarray | list[float] | tuple[float, ...] = DEFAULT_EQ_FREQS_HZ,
    eq_gains_db: np.ndarray | list[float] | None = None,
    output_gain_db: float = 0.0,
) -> np.ndarray:
    """Apply smooth log-frequency spectral EQ and soft peak protection to a 1D waveform."""
    x = np.asarray(audio, dtype=np.float32)
    if x.size == 0:
        return x

    gains = np.zeros(len(eq_freq_hz), dtype=np.float32) if eq_gains_db is None else np.asarray(eq_gains_db, dtype=np.float32)
    gains = np.clip(gains, -6.0, 6.0)
    freqs_anchor = np.asarray(eq_freq_hz, dtype=np.float64)

    n = x.size
    spec = np.fft.rfft(x.astype(np.float64))
    rfft_freqs = np.fft.rfftfreq(n, d=1.0 / float(sample_rate))

    log_rfft = np.log10(np.maximum(rfft_freqs[1:], freqs_anchor[0]))
    log_anchors = np.log10(np.maximum(freqs_anchor, 1.0))
    interp_db = np.interp(log_rfft, log_anchors, gains.astype(np.float64))

    curve = np.ones_like(rfft_freqs, dtype=np.float64)
    curve[1:] = 10.0 ** ((interp_db + float(output_gain_db)) / 20.0)
    curve[0] = 0.0  # remove DC offset cleanly

    y = np.fft.irfft(spec * curve, n=n).astype(np.float32)

    # Soft peak guard at 0.98 to guarantee zero digital clipping
    peak = float(np.max(np.abs(y)))
    if peak > 0.98:
        y = (0.98 * np.tanh(y / max(peak, 1e-6) * 1.15) / np.tanh(1.15)).astype(np.float32)
    return y


def save_checkpoint_bundle(bundle_dir: str | Path, checkpoint: EngineBCheckpoint) -> dict[str, Path]:
    """Write weights.npz and config.json into bundle_dir and return created paths."""
    target_dir = Path(bundle_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    weights_path = target_dir / "weights.npz"
    save_deterministic_npz(
        weights_path,
        {
            "style_vector": checkpoint.style_vector.astype(np.float32),
            "style_vector_256": checkpoint.style_vector_256.astype(np.float32),
            "style_delta": checkpoint.style_delta.astype(np.float32),
            "eq_freq_hz": checkpoint.eq_freq_hz.astype(np.float32),
            "eq_gains_db": checkpoint.eq_gains_db.astype(np.float32),
            "prosody_params": checkpoint.prosody_params.astype(np.float32),
        },
    )

    cfg = dict(checkpoint.config)
    cfg["format_version"] = "vaani-engine-b-v1"
    cfg["weights_file"] = "weights.npz"
    cfg["weights_sha256"] = sha256_file(weights_path)
    cfg["style_shape"] = [STYLE_SLOTS, 1, STYLE_DIM]
    cfg["acoustic_eq"] = {
        "freq_hz": [round(float(v), 2) for v in checkpoint.eq_freq_hz],
        "gains_db": [round(float(v), 4) for v in checkpoint.eq_gains_db],
        "speed_multiplier": round(float(checkpoint.prosody_params[0]), 4),
        "pitch_shift_semitones": round(float(checkpoint.prosody_params[1]), 4),
        "target_lufs": round(float(checkpoint.prosody_params[2]), 3),
        "output_gain_db": round(float(checkpoint.prosody_params[3]), 4),
    }

    config_path = target_dir / "config.json"
    with config_path.open("w", encoding="utf-8") as fh:
        json.dump(cfg, fh, indent=2, sort_keys=True)
        fh.write("\n")

    return {"weights": weights_path, "config": config_path}


def load_checkpoint_bundle(bundle_dir_or_tar: str | Path) -> EngineBCheckpoint:
    """Load an Engine B checkpoint bundle from a directory or bundle.tar.gz archive."""
    src = Path(bundle_dir_or_tar)
    if src.is_file() and src.name.endswith(".tar.gz"):
        with tarfile.open(src, "r:gz") as tf:
            cfg_member = tf.extractfile("config.json")
            weights_member = tf.extractfile("weights.npz")
            if cfg_member is None or weights_member is None:
                raise ValueError(f"Archive {src} missing config.json or weights.npz")
            cfg = json.loads(cfg_member.read().decode("utf-8"))
            weights_bytes = io.BytesIO(weights_member.read())
            with np.load(weights_bytes, allow_pickle=False) as npz:
                return _checkpoint_from_loaded(cfg, npz)

    cfg_path = src / "config.json"
    weights_path = src / "weights.npz"
    if not cfg_path.exists() or not weights_path.exists():
        raise FileNotFoundError(f"Checkpoint bundle missing config.json or weights.npz in {src}")
    with cfg_path.open("r", encoding="utf-8") as fh:
        cfg = json.load(fh)
    with np.load(weights_path, allow_pickle=False) as npz:
        return _checkpoint_from_loaded(cfg, npz)


def _checkpoint_from_loaded(cfg: dict[str, Any], npz: Any) -> EngineBCheckpoint:
    return EngineBCheckpoint(
        config=cfg,
        style_vector=np.asarray(npz["style_vector"], dtype=np.float32),
        style_vector_256=np.asarray(npz["style_vector_256"], dtype=np.float32),
        style_delta=np.asarray(npz["style_delta"], dtype=np.float32),
        eq_freq_hz=np.asarray(npz["eq_freq_hz"], dtype=np.float32),
        eq_gains_db=np.asarray(npz["eq_gains_db"], dtype=np.float32),
        prosody_params=np.asarray(npz["prosody_params"], dtype=np.float32),
    )


def package_bundle_tar_gz(bundle_dir: str | Path, output_tar_path: str | Path) -> Path:
    """Package config.json and weights.npz into a deterministic gzip tarball."""
    src_dir = Path(bundle_dir)
    out_path = Path(output_tar_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    members = ["config.json", "weights.npz"]
    with out_path.open("wb") as raw_fh:
        with gzip.GzipFile(fileobj=raw_fh, mode="wb", mtime=0) as gz_fh:
            with tarfile.open(fileobj=gz_fh, mode="w") as tf:
                for rel in sorted(members):
                    fp = src_dir / rel
                    if not fp.exists():
                        raise FileNotFoundError(f"Missing bundle member {fp}")
                    info = tf.gettarinfo(str(fp), arcname=rel)
                    info.uid = 0
                    info.gid = 0
                    info.uname = ""
                    info.gname = ""
                    info.mtime = 0
                    with fp.open("rb") as m_fh:
                        tf.addfile(info, m_fh)
    return out_path
