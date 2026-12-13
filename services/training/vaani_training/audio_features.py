"""Objective acoustic feature extraction and speech quality metrics."""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
from scipy import signal
from scipy.fft import dct

from vaani_training.config import DEFAULT_EQ_FREQS_HZ, SAMPLE_RATE


@dataclass(frozen=True)
class AudioMetrics:
    """Summary quality metrics computed over a speech waveform."""

    duration_sec: float
    sample_rate: int
    peak_abs: float
    clipped_ratio: float
    rms_db: float
    lufs: float
    snr_db: float
    silence_ratio: float
    active_duration_sec: float


def compute_rms_db(audio: np.ndarray) -> float:
    """Return RMS level in dBFS."""
    x = np.asarray(audio, dtype=np.float64)
    if x.size == 0:
        return -120.0
    rms = float(np.sqrt(np.mean(x * x) + 1e-12))
    return float(max(-120.0, 20.0 * math.log10(rms)))


def _k_weighting_filter(sample_rate: int) -> tuple[np.ndarray, np.ndarray]:
    """Build ITU-R BS.1770-4 two-stage K-weighting digital filter coefficients."""
    # Stage 1: pre-filter (high-shelf) analog prototype -> bilinear transform
    f0 = 1681.974450955533
    g = 3.999843853973347
    q = 0.7071752369554196
    k = math.tan(math.pi * f0 / sample_rate)
    vh = 10.0 ** (g / 20.0)
    vb = vh ** 0.4996667741545416
    a0_1 = 1.0 + k / q + k * k
    b_hs = np.array(
        [
            (vh + vb * k / q + k * k) / a0_1,
            2.0 * (k * k - vh) / a0_1,
            (vh - vb * k / q + k * k) / a0_1,
        ],
        dtype=np.float64,
    )
    a_hs = np.array(
        [1.0, 2.0 * (k * k - 1.0) / a0_1, (1.0 - k / q + k * k) / a0_1],
        dtype=np.float64,
    )

    # Stage 2: RLB high-pass weighting
    f0_hp = 38.13547087602444
    q_hp = 0.5003270373238773
    k_hp = math.tan(math.pi * f0_hp / sample_rate)
    a0_2 = 1.0 + k_hp / q_hp + k_hp * k_hp
    b_hp = np.array([1.0 / a0_2, -2.0 / a0_2, 1.0 / a0_2], dtype=np.float64)
    a_hp = np.array(
        [1.0, 2.0 * (k_hp * k_hp - 1.0) / a0_2, (1.0 - k_hp / q_hp + k_hp * k_hp) / a0_2],
        dtype=np.float64,
    )

    b_total = np.convolve(b_hs, b_hp)
    a_total = np.convolve(a_hs, a_hp)
    return b_total, a_total


def estimate_lufs(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> float:
    """Compute ITU-R BS.1770-4 integrated gated loudness in LUFS."""
    x = np.asarray(audio, dtype=np.float64)
    if x.size < max(64, int(0.05 * sample_rate)):
        return -70.0

    b, a = _k_weighting_filter(sample_rate)
    y = signal.lfilter(b, a, x)

    block_len = max(1, int(0.4 * sample_rate))
    step_len = max(1, int(0.1 * sample_rate))
    if y.size <= block_len:
        powers = np.array([float(np.mean(y * y))], dtype=np.float64)
    else:
        starts = range(0, y.size - block_len + 1, step_len)
        powers = np.array([float(np.mean(y[s : s + block_len] ** 2)) for s in starts], dtype=np.float64)

    block_loudness = -0.691 + 10.0 * np.log10(np.maximum(powers, 1e-12))
    abs_mask = block_loudness > -70.0
    if not np.any(abs_mask):
        return -70.0

    avg_abs = float(np.mean(powers[abs_mask]))
    rel_thresh = -0.691 + 10.0 * math.log10(max(avg_abs, 1e-12)) - 10.0
    rel_mask = abs_mask & (block_loudness >= rel_thresh)
    gated_power = float(np.mean(powers[rel_mask])) if np.any(rel_mask) else avg_abs
    return float(-0.691 + 10.0 * math.log10(max(gated_power, 1e-12)))


def _frame_energies_db(audio: np.ndarray, sample_rate: int, frame_ms: float = 20.0, hop_ms: float = 10.0) -> np.ndarray:
    frame_len = max(16, int(sample_rate * frame_ms / 1000.0))
    hop_len = max(8, int(sample_rate * hop_ms / 1000.0))
    x = np.asarray(audio, dtype=np.float64)
    if x.size < frame_len:
        return np.array([compute_rms_db(x)], dtype=np.float64)
    n_frames = 1 + (x.size - frame_len) // hop_len
    energies = np.empty(n_frames, dtype=np.float64)
    for idx in range(n_frames):
        seg = x[idx * hop_len : idx * hop_len + frame_len]
        energies[idx] = 10.0 * math.log10(float(np.mean(seg * seg)) + 1e-12)
    return energies


def estimate_snr_db(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> float:
    """Estimate speech SNR (dB) comparing active upper-quartile frames to quiet noise floor."""
    energies = _frame_energies_db(audio, sample_rate)
    if energies.size < 4:
        return 0.0
    noise_floor = float(np.percentile(energies, 10))
    speech_level = float(np.percentile(energies, 85))
    return float(max(0.0, speech_level - noise_floor))


def measure_silence_ratio(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    silence_db_below_peak: float = 38.0,
    abs_floor_db: float = -55.0,
) -> tuple[float, float]:
    """Return (silence_ratio, active_duration_sec) using adaptive frame energy thresholding."""
    energies = _frame_energies_db(audio, sample_rate)
    peak_frame = float(np.max(energies)) if energies.size else abs_floor_db
    thresh = max(abs_floor_db, peak_frame - silence_db_below_peak)
    silent = energies < thresh
    silence_ratio = float(np.mean(silent)) if energies.size else 1.0
    total_dur = float(len(audio)) / float(sample_rate)
    active_dur = total_dur * (1.0 - silence_ratio)
    return silence_ratio, active_dur


def check_clipping(audio: np.ndarray, threshold: float = 0.999) -> tuple[float, float]:
    """Return (peak_abs, clipped_sample_ratio)."""
    x = np.asarray(audio, dtype=np.float32)
    if x.size == 0:
        return 0.0, 0.0
    abs_x = np.abs(x)
    return float(np.max(abs_x)), float(np.mean(abs_x >= threshold))


def extract_audio_metrics(audio: np.ndarray, sample_rate: int = SAMPLE_RATE) -> AudioMetrics:
    """Compute all validation/evaluation metrics for an audio waveform."""
    peak_abs, clipped_ratio = check_clipping(audio)
    silence_ratio, active_dur = measure_silence_ratio(audio, sample_rate)
    return AudioMetrics(
        duration_sec=float(len(audio)) / float(sample_rate),
        sample_rate=int(sample_rate),
        peak_abs=peak_abs,
        clipped_ratio=clipped_ratio,
        rms_db=compute_rms_db(audio),
        lufs=estimate_lufs(audio, sample_rate),
        snr_db=estimate_snr_db(audio, sample_rate),
        silence_ratio=silence_ratio,
        active_duration_sec=active_dur,
    )


def _hz_to_mel(hz: np.ndarray) -> np.ndarray:
    return 2595.0 * np.log10(1.0 + hz / 700.0)


def _mel_to_hz(mel: np.ndarray) -> np.ndarray:
    return 700.0 * (10.0 ** (mel / 2595.0) - 1.0)


def build_mel_filterbank(
    sample_rate: int = SAMPLE_RATE,
    n_fft: int = 1024,
    n_mels: int = 40,
    f_min: float = 50.0,
    f_max: float = 11500.0,
) -> np.ndarray:
    """Build an HTK-style Mel filterbank matrix of shape (n_mels, n_fft // 2 + 1)."""
    mel_points = np.linspace(
        _hz_to_mel(np.array([f_min]))[0],
        _hz_to_mel(np.array([min(f_max, sample_rate / 2.0)]))[0],
        n_mels + 2,
    )
    hz_points = _mel_to_hz(mel_points)
    fft_freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)
    fb = np.zeros((n_mels, fft_freqs.size), dtype=np.float32)

    for m in range(1, n_mels + 1):
        f_left, f_center, f_right = hz_points[m - 1], hz_points[m], hz_points[m + 1]
        up = (fft_freqs - f_left) / max(1e-6, f_center - f_left)
        down = (f_right - fft_freqs) / max(1e-6, f_right - f_center)
        fb[m - 1] = np.maximum(0.0, np.minimum(up, down))
        area = max(1e-6, float(np.sum(fb[m - 1])))
        fb[m - 1] /= area
    return fb


def compute_log_mel_spectrogram(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    n_fft: int = 1024,
    hop_length: int = 256,
    n_mels: int = 40,
) -> np.ndarray:
    """Compute active-speech log-Mel spectrogram (T, n_mels) in dB."""
    x = np.asarray(audio, dtype=np.float32)
    if x.size < n_fft:
        x = np.pad(x, (0, n_fft - x.size))
    _, _, stft = signal.stft(
        x,
        fs=sample_rate,
        window="hann",
        nperseg=n_fft,
        noverlap=n_fft - hop_length,
        boundary=None,
        padded=False,
    )
    mag = np.abs(stft).T  # (T, F)
    fb = build_mel_filterbank(sample_rate=sample_rate, n_fft=n_fft, n_mels=n_mels)
    mel_pow = np.maximum((mag ** 2) @ fb.T, 1e-10)
    return (10.0 * np.log10(mel_pow)).astype(np.float32)


def compute_eq_band_profile_db(
    audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    eq_freqs_hz: tuple[float, ...] = DEFAULT_EQ_FREQS_HZ,
    n_fft: int = 2048,
) -> np.ndarray:
    """Measure average log-magnitude spectral energy (dB) at the EQ anchor frequencies."""
    x = np.asarray(audio, dtype=np.float32)
    if x.size < n_fft:
        x = np.pad(x, (0, n_fft - x.size))
    _, _, stft = signal.stft(
        x,
        fs=sample_rate,
        window="hann",
        nperseg=n_fft,
        noverlap=n_fft // 2,
        boundary=None,
        padded=False,
    )
    power = np.abs(stft) ** 2
    frame_energy = np.sum(power, axis=0)
    active = frame_energy > (np.max(frame_energy) * 1e-3 + 1e-12)
    if np.any(active):
        mean_mag = np.sqrt(np.mean(power[:, active], axis=1) + 1e-12)
    else:
        mean_mag = np.sqrt(np.mean(power, axis=1) + 1e-12)

    fft_freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate)
    log_fft = np.log10(np.maximum(fft_freqs[1:], 1.0))
    mag_db = 20.0 * np.log10(mean_mag[1:] + 1e-9)

    band_db = np.empty(len(eq_freqs_hz), dtype=np.float32)
    for i, fc in enumerate(eq_freqs_hz):
        bw = 0.18  # ~1/3-octave smoothing in log10 frequency
        w = np.exp(-0.5 * ((log_fft - math.log10(fc)) / bw) ** 2)
        w_sum = float(np.sum(w))
        band_db[i] = float(np.sum(w * mag_db) / max(w_sum, 1e-8))
    return band_db


def _dtw_mean_distance(seq_a: np.ndarray, seq_b: np.ndarray) -> float:
    """Compute mean frame L2 distance along the minimum-cost monotonic DTW path."""
    n, m = seq_a.shape[0], seq_b.shape[0]
    if n == 0 or m == 0:
        return 0.0
    # Pairwise Euclidean distance matrix (n, m)
    diff = seq_a[:, None, :] - seq_b[None, :, :]
    cost = np.sqrt(np.sum(diff * diff, axis=2) + 1e-12)

    dp = np.full((n + 1, m + 1), np.inf, dtype=np.float64)
    steps = np.zeros((n + 1, m + 1), dtype=np.int32)
    dp[0, 0] = 0.0
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            c_diag = dp[i - 1, j - 1]
            c_up = dp[i - 1, j]
            c_left = dp[i, j - 1]
            if c_diag <= c_up and c_diag <= c_left:
                dp[i, j] = cost[i - 1, j - 1] + c_diag
                steps[i, j] = steps[i - 1, j - 1] + 1
            elif c_up <= c_left:
                dp[i, j] = cost[i - 1, j - 1] + c_up
                steps[i, j] = steps[i - 1, j] + 1
            else:
                dp[i, j] = cost[i - 1, j - 1] + c_left
                steps[i, j] = steps[i, j - 1] + 1
    return float(dp[n, m] / max(1, steps[n, m]))


def compute_spectral_distance_and_mcd(
    synth_audio: np.ndarray,
    ref_audio: np.ndarray,
    sample_rate: int = SAMPLE_RATE,
    n_mfcc: int = 13,
) -> tuple[float, float]:
    """Return (spectral_envelope_distance_db, mcd_proxy_db) over active speech frames."""
    # Band-profile spectral envelope distance (shape + level)
    env_synth = compute_eq_band_profile_db(synth_audio, sample_rate)
    env_ref = compute_eq_band_profile_db(ref_audio, sample_rate)
    env_dist = float(np.sqrt(np.mean((env_synth - env_ref) ** 2)))

    # Active-speech MFCCs (filter out silent frames so leading/trailing pauses don't skew MCD)
    log_mel_s = compute_log_mel_spectrogram(synth_audio, sample_rate)
    log_mel_r = compute_log_mel_spectrogram(ref_audio, sample_rate)

    def _active_mfcc(log_mel_db: np.ndarray) -> np.ndarray:
        frame_lvl = np.mean(log_mel_db, axis=1)
        thresh = float(np.max(frame_lvl)) - 30.0
        active = log_mel_db[frame_lvl >= thresh]
        if active.shape[0] < 4:
            active = log_mel_db
        ln_mel = active * (math.log(10.0) / 10.0)
        # Standard orthonormal DCT scaled back to cepstral scale
        cep = dct(ln_mel, type=2, axis=1, norm="ortho")[:, 1 : n_mfcc + 1]
        # Downsample if very long so DTW stays <2ms
        if cep.shape[0] > 160:
            idx = np.linspace(0, cep.shape[0] - 1, 160, dtype=int)
            cep = cep[idx]
        return cep

    mfcc_s = _active_mfcc(log_mel_s)
    mfcc_r = _active_mfcc(log_mel_r)
    mean_l2 = _dtw_mean_distance(mfcc_s, mfcc_r)
    # Standard MCD scale factor divided by sqrt(n_mfcc) normalization gives typical 3-12 dB range
    mcd = float((10.0 * math.sqrt(2.0) / math.log(10.0)) * (mean_l2 / math.sqrt(n_mfcc)))
    return env_dist, mcd
