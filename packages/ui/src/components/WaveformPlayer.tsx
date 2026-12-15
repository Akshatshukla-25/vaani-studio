import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import { formatTimecode, normalizeWaveformPeaks } from "../utils/audio.js";
import { cn } from "../utils/cn.js";
import { StatusStamp } from "./Badge.js";
import { IconButton } from "./Button.js";
import { DownloadIcon, PauseIcon, PlayIcon } from "./Icons.js";

const DEFAULT_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export interface WaveformPlayerProps {
  src?: string | null;
  peaks: readonly number[];
  durationMs?: number | null;
  barCount?: number;
  title?: string;
  subtitle?: string;
  voiceLabel?: string;
  engine?: string;
  language?: string;
  downloadUrl?: string;
  downloadFilename?: string;
  onDownload?: () => void;
  initialSpeed?: number;
  speeds?: readonly number[];
  audioRef?: RefObject<HTMLAudioElement | null>;
  /** Optional controlled playback state for cross-page transport sync */
  playing?: boolean;
  currentTimeSec?: number;
  onTogglePlay?: () => void;
  onSeek?: (seconds: number) => void;
  onSpeedChange?: (speed: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onTimeChange?: (currentSec: number, durationSec: number) => void;
  onEnded?: () => void;
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function WaveformPlayer({
  src,
  peaks,
  durationMs,
  barCount = 64,
  title,
  subtitle,
  voiceLabel,
  engine,
  language,
  downloadUrl,
  downloadFilename,
  onDownload,
  initialSpeed = 1,
  speeds = DEFAULT_SPEEDS,
  audioRef: externalAudioRef,
  playing: controlledPlaying,
  currentTimeSec: controlledTimeSec,
  onTogglePlay,
  onSeek,
  onSpeedChange,
  onPlayStateChange,
  onTimeChange,
  onEnded,
  compact = false,
  className,
  style,
}: WaveformPlayerProps) {
  const internalAudioRef = useRef<HTMLAudioElement | null>(null);
  const scrubRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);

  const [internalPlaying, setInternalPlaying] = useState(false);
  const [internalTimeSec, setInternalTimeSec] = useState(0);
  const [measuredDurationSec, setMeasuredDurationSec] = useState<number>(() =>
    durationMs && durationMs > 0 ? durationMs / 1000 : 0,
  );
  const [speed, setSpeed] = useState<number>(initialSpeed);
  const [audioError, setAudioError] = useState<string | null>(null);

  const isControlled = controlledPlaying !== undefined;
  const isPlaying = controlledPlaying ?? internalPlaying;
  const currentTime = controlledTimeSec ?? internalTimeSec;
  const duration =
    measuredDurationSec > 0
      ? measuredDurationSec
      : durationMs && durationMs > 0
        ? durationMs / 1000
        : 0;

  const normalizedPeaks = useMemo(
    () => normalizeWaveformPeaks(peaks, barCount),
    [peaks, barCount],
  );

  const setMergedAudioRef = useCallback(
    (node: HTMLAudioElement | null) => {
      internalAudioRef.current = node;
      if (externalAudioRef) {
        externalAudioRef.current = node;
      }
    },
    [externalAudioRef],
  );

  useEffect(() => {
    if (durationMs && durationMs > 0) {
      setMeasuredDurationSec((prev) => (prev > 0 ? prev : durationMs / 1000));
    }
  }, [durationMs]);

  useEffect(() => {
    setAudioError(null);
    if (!isControlled) {
      setInternalPlaying(false);
      setInternalTimeSec(0);
    }
  }, [src, isControlled]);

  useEffect(() => {
    const audio = internalAudioRef.current;
    if (audio) {
      audio.playbackRate = speed;
    }
  }, [speed, src]);

  const progressRatio =
    duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  const seekToRatio = useCallback(
    (ratio: number) => {
      const clamped = Math.min(1, Math.max(0, ratio));
      const targetSec = duration > 0 ? clamped * duration : 0;
      if (onSeek) {
        onSeek(targetSec);
      } else {
        const audio = internalAudioRef.current;
        if (audio) {
          audio.currentTime = targetSec;
        }
        setInternalTimeSec(targetSec);
        onTimeChange?.(targetSec, duration);
      }
    },
    [duration, onSeek, onTimeChange],
  );

  const handleTogglePlay = async () => {
    if (onTogglePlay) {
      onTogglePlay();
      return;
    }
    const audio = internalAudioRef.current;
    if (!audio || !src) return;

    if (audio.paused) {
      try {
        setAudioError(null);
        await audio.play();
      } catch {
        setAudioError("Audio playback blocked or source unavailable.");
        setInternalPlaying(false);
      }
    } else {
      audio.pause();
    }
  };

  const handleCycleSpeed = () => {
    const idx = speeds.findIndex((s) => Math.abs(s - speed) < 0.01);
    const next = speeds[(idx + 1) % speeds.length] ?? 1;
    setSpeed(next);
    if (internalAudioRef.current) {
      internalAudioRef.current.playbackRate = next;
    }
    onSpeedChange?.(next);
  };

  const computeRatioFromPointer = (clientX: number): number => {
    const rect = scrubRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    isDraggingRef.current = true;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    seekToRatio(computeRatioFromPointer(event.clientX));
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    seekToRatio(computeRatioFromPointer(event.clientX));
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  const handleScrubKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (duration <= 0) return;
    const step = Math.max(0.5, duration * 0.05);
    if (event.key === "ArrowRight") {
      event.preventDefault();
      seekToRatio((currentTime + step) / duration);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekToRatio((currentTime - step) / duration);
    } else if (event.key === "Home") {
      event.preventDefault();
      seekToRatio(0);
    } else if (event.key === "End") {
      event.preventDefault();
      seekToRatio(1);
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      void handleTogglePlay();
    }
  };

  const svgWidth = 640;
  const svgHeight = compact ? 44 : 72;
  const barStep = svgWidth / barCount;
  const barWidth = Math.max(3, barStep * 0.62);
  const playheadX = progressRatio * svgWidth;

  return (
    <section
      className={cn(
        "vaani-waveform",
        compact && "vaani-waveform--compact",
        className,
      )}
      style={style}
      aria-label={title ? `Audio player: ${title}` : "Audio waveform player"}
    >
      {!isControlled && src ? (
        <audio
          ref={setMergedAudioRef}
          src={src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setMeasuredDurationSec(d);
            }
          }}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setMeasuredDurationSec(d);
            }
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setInternalTimeSec(t);
            onTimeChange?.(t, duration);
          }}
          onPlay={() => {
            setInternalPlaying(true);
            onPlayStateChange?.(true);
          }}
          onPause={() => {
            setInternalPlaying(false);
            onPlayStateChange?.(false);
          }}
          onEnded={() => {
            setInternalPlaying(false);
            onPlayStateChange?.(false);
            onEnded?.();
          }}
          onError={() => {
            setAudioError("Failed to decode or load audio stream.");
            setInternalPlaying(false);
          }}
        />
      ) : null}

      {title || subtitle || voiceLabel || engine || language ? (
        <div className="vaani-waveform__header">
          <div className="vaani-waveform__title-group">
            {title ? <h3 className="vaani-waveform__title">{title}</h3> : null}
            {subtitle || voiceLabel ? (
              <p className="vaani-waveform__subtitle">
                {[voiceLabel, subtitle].filter(Boolean).join(" · ")}
              </p>
            ) : null}
          </div>
          <div className="vaani-waveform__badges">
            {engine ? <StatusStamp status={engine} /> : null}
            {language ? <StatusStamp status={language} /> : null}
          </div>
        </div>
      ) : null}

      <div className="vaani-waveform__stage">
        <IconButton
          aria-label={isPlaying ? "Pause audio" : "Play audio"}
          variant={isPlaying ? "primary-red" : "primary-ink"}
          size={compact ? "sm" : "md"}
          disabled={!src && !onTogglePlay}
          pressed={isPlaying}
          icon={isPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
          onClick={() => void handleTogglePlay()}
        />

        <div
          ref={scrubRef}
          role="slider"
          tabIndex={0}
          aria-label="Audio playback position"
          aria-valuemin={0}
          aria-valuemax={Number(duration.toFixed(2))}
          aria-valuenow={Number(currentTime.toFixed(2))}
          aria-valuetext={`${formatTimecode(currentTime)} of ${formatTimecode(duration)}`}
          className="vaani-waveform__scrub"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleScrubKeyDown}
        >
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            preserveAspectRatio="none"
            className="vaani-waveform__svg"
            aria-hidden="true"
          >
            {normalizedPeaks.length > 0 ? (
              normalizedPeaks.map((amp, idx) => {
                const barCenterRatio = (idx + 0.5) / normalizedPeaks.length;
                const played = barCenterRatio <= progressRatio && progressRatio > 0;
                const barHeight = Math.max(
                  3,
                  Math.round(amp * (svgHeight - 8)),
                );
                const x = idx * barStep + (barStep - barWidth) / 2;
                const y = (svgHeight - barHeight) / 2;

                return (
                  <rect
                    key={idx}
                    x={x}
                    y={y}
                    width={barWidth}
                    height={barHeight}
                    rx={1}
                    data-bar-index={idx}
                    data-played={played ? "true" : "false"}
                    fill={played ? "var(--vaani-red)" : "var(--vaani-ink)"}
                    fillOpacity={played ? 1 : 0.36}
                  />
                );
              })
            ) : (
              <line
                x1={0}
                y1={svgHeight / 2}
                x2={svgWidth}
                y2={svgHeight / 2}
                stroke="var(--vaani-ink)"
                strokeOpacity={0.28}
                strokeWidth={1.5}
              />
            )}

            {duration > 0 ? (
              <line
                x1={playheadX}
                y1={2}
                x2={playheadX}
                y2={svgHeight - 2}
                stroke="var(--vaani-red)"
                strokeWidth={2}
              />
            ) : null}
          </svg>

          {normalizedPeaks.length === 0 ? (
            <span className="vaani-waveform__empty-peaks">
              NO WAVEFORM PEAKS
            </span>
          ) : null}
        </div>
      </div>

      <div className="vaani-waveform__controls">
        <span className="vaani-waveform__timecode" data-testid="waveform-timecode">
          {formatTimecode(currentTime)} / {formatTimecode(duration)}
        </span>

        <div className="vaani-waveform__right-controls">
          <button
            type="button"
            className="vaani-speed-pill"
            aria-label={`Playback speed ${speed.toFixed(2)}x`}
            onClick={handleCycleSpeed}
          >
            {speed.toFixed(2)}x
          </button>

          {downloadUrl ? (
            <a
              href={downloadUrl}
              download={downloadFilename ?? true}
              aria-label="Download audio"
              className="vaani-btn vaani-btn--outline vaani-btn--icon-sm"
            >
              <DownloadIcon size={14} />
            </a>
          ) : onDownload ? (
            <IconButton
              aria-label="Download audio"
              variant="outline"
              size="sm"
              icon={<DownloadIcon size={14} />}
              onClick={onDownload}
            />
          ) : null}
        </div>
      </div>

      {audioError ? (
        <p className="vaani-field__error" role="alert">
          {audioError}
        </p>
      ) : null}
    </section>
  );
}
