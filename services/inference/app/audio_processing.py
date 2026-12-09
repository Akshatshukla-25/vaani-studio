"""Audio post-processing: ffmpeg loudnorm, MP3/WAV encoding, true duration, and 64-bin waveform peaks."""

from __future__ import annotations

import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import numpy as np
import soundfile as sf

WAVEFORM_PEAKS_COUNT = 64


@dataclass(frozen=True)
class ProcessedAudio:
    """Encoded audio bytes and decoded acoustic telemetry."""

    data: bytes
    content_type: Literal["audio/mpeg", "audio/wav"]
    duration_ms: int
    waveform_peaks: list[float]
    sample_rate: int


def compute_waveform_peaks(
    samples: np.ndarray,
    num_bins: int = WAVEFORM_PEAKS_COUNT,
) -> list[float]:
    """Compute normalized [0.0, 1.0] amplitude peaks across num_bins contiguous chunks."""
    arr = np.asarray(samples, dtype=np.float32)
    if arr.ndim > 1:
        arr = np.mean(arr, axis=1)
    arr = np.nan_to_num(arr, nan=0.0, posinf=1.0, neginf=-1.0)
    abs_arr = np.abs(arr)

    if abs_arr.size == 0:
        return [0.0] * num_bins

    global_peak = float(np.max(abs_arr))
    if global_peak <= 1e-7:
        return [0.0] * num_bins

    if abs_arr.size < num_bins:
        # Upsample sparsely populated signals evenly across bins
        indices = np.linspace(0, abs_arr.size - 1, num=num_bins)
        raw_peaks = np.interp(indices, np.arange(abs_arr.size), abs_arr)
        peaks = [float(v) for v in raw_peaks]
    else:
        chunks = np.array_split(abs_arr, num_bins)
        peaks = [float(np.max(chunk)) if chunk.size > 0 else 0.0 for chunk in chunks]

    norm_max = max(peaks) if peaks else 0.0
    if norm_max <= 1e-7:
        return [0.0] * num_bins

    return [round(min(1.0, max(0.0, p / norm_max)), 4) for p in peaks]


def _decode_with_ffmpeg(path: Path, ffmpeg_bin: str, sample_rate: int) -> tuple[np.ndarray, int]:
    """Fallback decoder via ffmpeg raw float32 PCM stdout pipe."""
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            str(sample_rate),
            "pipe:1",
        ],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        timeout=20,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout:
        stderr = proc.stderr.decode("utf-8", errors="ignore")[:300]
        raise RuntimeError(f"Failed to decode processed audio via ffmpeg: {stderr}")
    samples = np.frombuffer(proc.stdout, dtype=np.float32)
    return samples, sample_rate


def _decode_audio_file(path: Path, ffmpeg_bin: str, fallback_sr: int) -> tuple[np.ndarray, int]:
    """Decode encoded WAV or MP3 samples for accurate duration and waveform calculation."""
    try:
        samples, sr = sf.read(str(path), dtype="float32")
        return np.asarray(samples, dtype=np.float32), int(sr)
    except Exception:
        return _decode_with_ffmpeg(path, ffmpeg_bin=ffmpeg_bin, sample_rate=fallback_sr)


def postprocess_audio(
    samples: np.ndarray,
    sample_rate: int,
    output_format: Literal["mp3", "wav"] = "mp3",
    *,
    target_lufs: float = -16.0,
    pitch_shift_semitones: float = 0.0,
    ffmpeg_bin: str = "ffmpeg",
) -> ProcessedAudio:
    """Normalize audio with ffmpeg loudnorm, encode mp3/wav, and compute duration + 64 peaks."""
    pcm = np.asarray(samples, dtype=np.float32).reshape(-1)
    if pcm.size == 0:
        raise ValueError("Synthesized audio buffer is empty")

    pcm = np.nan_to_num(pcm, nan=0.0, posinf=0.98, neginf=-0.98)
    pcm = np.clip(pcm, -1.0, 1.0)

    filters: list[str] = []
    if abs(pitch_shift_semitones) > 0.01:
        clamped_st = max(-6.0, min(6.0, float(pitch_shift_semitones)))
        factor = 2.0 ** (clamped_st / 12.0)
        filters.append(
            f"asetrate={sample_rate * factor:.3f},aresample={sample_rate},atempo={1.0 / factor:.6f}"
        )

    lufs = max(-30.0, min(-8.0, float(target_lufs)))
    filters.append(f"loudnorm=I={lufs:.2f}:TP=-1.5:LRA=11")
    filter_chain = ",".join(filters)

    ext = "mp3" if output_format == "mp3" else "wav"
    content_type: Literal["audio/mpeg", "audio/wav"] = (
        "audio/mpeg" if output_format == "mp3" else "audio/wav"
    )

    with tempfile.TemporaryDirectory(prefix="vaani_audio_") as tmpdir:
        tmp = Path(tmpdir)
        raw_wav = tmp / "raw.wav"
        out_path = tmp / f"normalized.{ext}"
        sf.write(str(raw_wav), pcm, sample_rate, subtype="FLOAT")

        cmd = [
            ffmpeg_bin,
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(raw_wav),
            "-af",
            filter_chain,
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
        ]
        if output_format == "mp3":
            cmd.extend(["-codec:a", "libmp3lame", "-qscale:a", "2"])
        else:
            cmd.extend(["-codec:a", "pcm_s16le"])
        cmd.append(str(out_path))

        proc = subprocess.run(
            cmd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=30,
            check=False,
        )
        if proc.returncode != 0 or not out_path.exists() or out_path.stat().st_size == 0:
            stderr = proc.stderr.decode("utf-8", errors="ignore")[:400]
            raise RuntimeError(
                f"ffmpeg post-processing failed (code={proc.returncode}): {stderr}"
            )

        out_bytes = out_path.read_bytes()
        decoded, decoded_sr = _decode_audio_file(out_path, ffmpeg_bin=ffmpeg_bin, fallback_sr=sample_rate)

    if decoded.ndim > 1:
        decoded_mono = np.mean(decoded, axis=1)
    else:
        decoded_mono = decoded

    duration_ms = max(1, int(round((decoded_mono.shape[0] / max(1, decoded_sr)) * 1000.0)))
    peaks = compute_waveform_peaks(decoded_mono, num_bins=WAVEFORM_PEAKS_COUNT)

    return ProcessedAudio(
        data=out_bytes,
        content_type=content_type,
        duration_ms=duration_ms,
        waveform_peaks=peaks,
        sample_rate=decoded_sr,
    )
