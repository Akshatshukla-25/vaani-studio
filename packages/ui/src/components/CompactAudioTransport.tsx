import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { formatTimecode, normalizeWaveformPeaks } from "../utils/audio.js";
import { cn } from "../utils/cn.js";
import { StatusStamp } from "./Badge.js";
import { BauhausMark } from "./BauhausMark.js";
import { IconButton } from "./Button.js";
import { CloseIcon, DownloadIcon, PauseIcon, PlayIcon } from "./Icons.js";

export interface TransportTrack {
  id: string;
  title: string;
  subtitle?: string;
  src: string;
  peaks?: readonly number[] | null;
  durationMs?: number | null;
  voiceLabel?: string;
  engine?: string;
  language?: string;
  downloadUrl?: string;
  downloadFilename?: string;
}

export interface CompactAudioTransportProps {
  track: TransportTrack | null;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  speed?: number;
  speeds?: readonly number[];
  position?: "sticky" | "fixed" | "static";
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onSpeedChange?: (speed: number) => void;
  onDownload?: () => void;
  onClose?: () => void;
  className?: string;
}

const DEFAULT_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export function CompactAudioTransport({
  track,
  isPlaying,
  currentTimeSec,
  durationSec,
  speed = 1,
  speeds = DEFAULT_SPEEDS,
  position = "sticky",
  onTogglePlay,
  onSeek,
  onSpeedChange,
  onDownload,
  onClose,
  className,
}: CompactAudioTransportProps) {
  const scrubRef = useRef<HTMLDivElement | null>(null);

  if (!track) return null;

  const duration =
    durationSec > 0
      ? durationSec
      : track.durationMs && track.durationMs > 0
        ? track.durationMs / 1000
        : 0;
  const progress =
    duration > 0 ? Math.min(1, Math.max(0, currentTimeSec / duration)) : 0;
  const bars = normalizeWaveformPeaks(track.peaks, 36);

  const cycleSpeed = () => {
    if (!onSpeedChange) return;
    const idx = speeds.findIndex((s) => Math.abs(s - speed) < 0.01);
    const next = speeds[(idx + 1) % speeds.length] ?? 1;
    onSpeedChange(next);
  };

  return (
    <aside
      aria-label="Global audio transport"
      className={cn(
        "vaani-transport",
        position !== "static" && `vaani-transport--${position}`,
        className,
      )}
    >
      <div className="vaani-transport__inner">
        <div style={{ display: "flex", alignItems: "center", gap: "0.625rem" }}>
          <BauhausMark
            variant="acoustic-aperture"
            size="sm"
            tone={isPlaying ? "red" : "ink"}
          />
          <IconButton
            aria-label={isPlaying ? "Pause active track" : "Play active track"}
            variant={isPlaying ? "primary-red" : "primary-ink"}
            size="sm"
            pressed={isPlaying}
            icon={isPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
            onClick={onTogglePlay}
          />
        </div>

        <div style={{ minWidth: 0 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              minWidth: 0,
            }}
          >
            <span className="vaani-waveform__title">{track.title}</span>
            {track.engine ? <StatusStamp status={track.engine} /> : null}
            {track.language ? <StatusStamp status={track.language} /> : null}
          </div>
          {track.voiceLabel || track.subtitle ? (
            <p className="vaani-waveform__subtitle">
              {[track.voiceLabel, track.subtitle].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </div>

        <div
          ref={scrubRef}
          className="vaani-transport__scrub-wrap"
          role="slider"
          tabIndex={0}
          aria-label="Seek active audio track"
          aria-valuemin={0}
          aria-valuemax={Number(duration.toFixed(2))}
          aria-valuenow={Number(currentTimeSec.toFixed(2))}
          onClick={(e) => {
            if (duration <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width <= 0) return;
            const ratio = Math.min(
              1,
              Math.max(0, (e.clientX - rect.left) / rect.width),
            );
            onSeek(ratio * duration);
          }}
          onKeyDown={(e) => {
            if (duration <= 0) return;
            const delta = Math.max(0.5, duration * 0.05);
            if (e.key === "ArrowRight") {
              e.preventDefault();
              onSeek(Math.min(duration, currentTimeSec + delta));
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              onSeek(Math.max(0, currentTimeSec - delta));
            }
          }}
          style={{
            height: "1.875rem",
            padding: "0.1875rem 0.25rem",
            border: "1px solid var(--vaani-ink)",
            backgroundColor: "var(--vaani-paper)",
            cursor: "pointer",
          }}
        >
          <svg
            viewBox="0 0 360 28"
            preserveAspectRatio="none"
            className="vaani-waveform__svg"
            aria-hidden="true"
          >
            {bars.length > 0 ? (
              bars.map((amp, i) => {
                const played = (i + 0.5) / bars.length <= progress && progress > 0;
                const h = Math.max(3, Math.round(amp * 22));
                return (
                  <rect
                    key={i}
                    x={i * 10 + 2}
                    y={(28 - h) / 2}
                    width={6}
                    height={h}
                    rx={1}
                    fill={played ? "var(--vaani-red)" : "var(--vaani-ink)"}
                    fillOpacity={played ? 1 : 0.34}
                  />
                );
              })
            ) : (
              <>
                <rect
                  x={0}
                  y={12}
                  width={360}
                  height={4}
                  fill="var(--vaani-ink)"
                  fillOpacity={0.2}
                />
                <rect
                  x={0}
                  y={12}
                  width={360 * progress}
                  height={4}
                  fill="var(--vaani-red)"
                />
              </>
            )}
          </svg>
        </div>

        <div className="vaani-waveform__right-controls">
          <span className="vaani-waveform__timecode">
            {formatTimecode(currentTimeSec)} / {formatTimecode(duration)}
          </span>

          {onSpeedChange ? (
            <button
              type="button"
              className="vaani-speed-pill"
              aria-label={`Transport playback speed ${speed.toFixed(2)}x`}
              onClick={cycleSpeed}
            >
              {speed.toFixed(2)}x
            </button>
          ) : null}

          {track.downloadUrl ? (
            <a
              href={track.downloadUrl}
              download={track.downloadFilename ?? true}
              aria-label="Download active track"
              className="vaani-btn vaani-btn--outline vaani-btn--icon-sm"
            >
              <DownloadIcon size={14} />
            </a>
          ) : onDownload ? (
            <IconButton
              aria-label="Download active track"
              variant="outline"
              size="sm"
              icon={<DownloadIcon size={14} />}
              onClick={onDownload}
            />
          ) : null}

          {onClose ? (
            <IconButton
              aria-label="Dismiss audio transport"
              variant="ghost"
              size="sm"
              icon={<CloseIcon size={14} />}
              onClick={onClose}
            />
          ) : null}
        </div>
      </div>
    </aside>
  );
}

export interface AudioTransportContextValue {
  track: TransportTrack | null;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  speed: number;
  playTrack: (track: TransportTrack) => void;
  togglePlay: (track?: TransportTrack) => void;
  seek: (timeSec: number) => void;
  setSpeed: (speed: number) => void;
  stop: () => void;
}

const AudioTransportContext = createContext<AudioTransportContextValue | null>(
  null,
);

export function AudioTransportProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [track, setTrack] = useState<TransportTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [speed, setSpeedState] = useState(1);

  const playTrack = useCallback((nextTrack: TransportTrack) => {
    setTrack(nextTrack);
    setCurrentTimeSec(0);
    setDurationSec(
      nextTrack.durationMs && nextTrack.durationMs > 0
        ? nextTrack.durationMs / 1000
        : 0,
    );
    setIsPlaying(true);
  }, []);

  const togglePlay = useCallback(
    (candidate?: TransportTrack) => {
      if (candidate && candidate.id !== track?.id) {
        playTrack(candidate);
        return;
      }
      const audio = audioRef.current;
      if (!audio) return;
      if (audio.paused) {
        Promise.resolve(audio.play()).catch(() => setIsPlaying(false));
      } else {
        audio.pause();
      }
    },
    [playTrack, track?.id],
  );

  const seek = useCallback((timeSec: number) => {
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = Math.max(0, timeSec);
    }
    setCurrentTimeSec(Math.max(0, timeSec));
  }, []);

  const setSpeed = useCallback((nextSpeed: number) => {
    setSpeedState(nextSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  }, []);

  const stop = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    setTrack(null);
    setIsPlaying(false);
    setCurrentTimeSec(0);
    setDurationSec(0);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !track) return;
    audio.playbackRate = speed;
    if (isPlaying && audio.paused) {
      Promise.resolve(audio.play()).catch(() => setIsPlaying(false));
    }
  }, [track, isPlaying, speed]);

  const value = useMemo<AudioTransportContextValue>(
    () => ({
      track,
      isPlaying,
      currentTimeSec,
      durationSec,
      speed,
      playTrack,
      togglePlay,
      seek,
      setSpeed,
      stop,
    }),
    [
      track,
      isPlaying,
      currentTimeSec,
      durationSec,
      speed,
      playTrack,
      togglePlay,
      seek,
      setSpeed,
      stop,
    ],
  );

  return (
    <AudioTransportContext.Provider value={value}>
      {children}
      {track ? (
        <audio
          ref={audioRef}
          src={track.src}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDurationSec(d);
          }}
          onTimeUpdate={(e) => setCurrentTimeSec(e.currentTarget.currentTime)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
        />
      ) : null}
    </AudioTransportContext.Provider>
  );
}

export function useAudioTransport(): AudioTransportContextValue {
  const ctx = useContext(AudioTransportContext);
  if (!ctx) {
    throw new Error(
      "useAudioTransport must be used inside <AudioTransportProvider>",
    );
  }
  return ctx;
}
