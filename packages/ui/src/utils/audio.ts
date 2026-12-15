/**
 * Formats seconds into fixed-width tabular studio timecode `MM:SS.CC`.
 */
export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "00:00.00";
  }
  const totalCentiseconds = Math.round(seconds * 100);
  const cs = totalCentiseconds % 100;
  const totalSeconds = Math.floor(totalCentiseconds / 100);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60);

  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  const cc = String(cs).padStart(2, "0");
  return `${mm}:${ss}.${cc}`;
}

/**
 * Resamples and clamps real audio waveform peak amplitudes into `barCount`
 * normalized floats in [0, 1]. Returns an empty array when no real peaks exist.
 */
export function normalizeWaveformPeaks(
  peaks: readonly number[] | null | undefined,
  barCount = 64,
): number[] {
  if (!peaks || peaks.length === 0 || barCount <= 0) {
    return [];
  }

  const sanitized = peaks.map((v) =>
    Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0,
  );

  if (sanitized.length === barCount) {
    return sanitized;
  }

  const out: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const start = Math.floor((i * sanitized.length) / barCount);
    const end = Math.max(
      start + 1,
      Math.floor(((i + 1) * sanitized.length) / barCount),
    );
    let peak = 0;
    for (let j = start; j < end && j < sanitized.length; j++) {
      const value = sanitized[j] ?? 0;
      if (value > peak) peak = value;
    }
    out.push(peak);
  }
  return out;
}
