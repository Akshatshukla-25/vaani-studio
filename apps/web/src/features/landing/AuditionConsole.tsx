import { useEffect, useMemo, useState } from "react";
import {
  Button,
  RangeSlider,
  Select,
  StatusStamp,
  Textarea,
  ToastBanner,
  WaveformPlayer,
} from "@vaani/ui";
import {
  api,
  VaaniApiError,
  type EngineType,
  type HealthResponse,
  type PublicAuditionResponse,
  type VoiceDto,
} from "../../lib/api";
import {
  ENGINE_B_PRESETS,
  getPublicAuditionFallbackVoices,
  HERO_AUDITION_PRESETS,
  type AuditionPreset,
} from "./landingData";

export interface ConsoleVoiceSelection {
  slug: string;
  engine: EngineType;
  language: string;
  text?: string;
  nonce: number;
}

export interface AuditionConsoleProps {
  health: HealthResponse | null;
  externalSelection?: ConsoleVoiceSelection | null;
  onLiveChange?: (active: boolean) => void;
}

interface WordToken {
  text: string;
  isWord: boolean;
  startChar: number;
  endChar: number;
}

function buildWordTokens(input: string): {
  tokens: WordToken[];
  totalWordChars: number;
} {
  const parts = input.split(/(\s+)/);
  let cursor = 0;
  const tokens: WordToken[] = [];
  for (const part of parts) {
    if (!part) continue;
    const isWord = part.trim().length > 0;
    const len = isWord ? part.length : 0;
    tokens.push({
      text: part,
      isWord,
      startChar: cursor,
      endChar: cursor + len,
    });
    cursor += len;
  }
  return { tokens, totalWordChars: cursor };
}

export function AuditionConsole({
  health,
  externalSelection,
  onLiveChange,
}: AuditionConsoleProps) {
  const [voices, setVoices] = useState<VoiceDto[]>(() =>
    getPublicAuditionFallbackVoices(),
  );
  const [voicesSource, setVoicesSource] = useState<"loading" | "live" | "cached">(
    "loading",
  );

  const [engine, setEngine] = useState<EngineType>("ENGINE_A");
  const [activePresetId, setActivePresetId] = useState<string>(
    HERO_AUDITION_PRESETS[0]!.id,
  );
  const [voiceId, setVoiceId] = useState<string>(HERO_AUDITION_PRESETS[0]!.voiceId);
  const [language, setLanguage] = useState<string>(
    HERO_AUDITION_PRESETS[0]!.language,
  );
  const [speed, setSpeed] = useState<number>(HERO_AUDITION_PRESETS[0]!.speed);
  const [text, setText] = useState<string>(HERO_AUDITION_PRESETS[0]!.text);

  const [synthesizing, setSynthesizing] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [auditionResult, setAuditionResult] =
    useState<PublicAuditionResponse | null>(null);
  const [spokenText, setSpokenText] = useState<string>(
    HERO_AUDITION_PRESETS[0]!.text,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onLiveChange?.(synthesizing || isPlaying);
  }, [synthesizing, isPlaying, onLiveChange]);

  useEffect(() => {
    if (!externalSelection) return;
    setEngine(externalSelection.engine);
    setVoiceId(externalSelection.slug);
    setLanguage(externalSelection.language);
    if (externalSelection.text) {
      setText(externalSelection.text);
    }
    setActivePresetId("");
    setErrorMessage(null);
  }, [externalSelection]);

  useEffect(() => {
    let cancelled = false;

    async function loadPublicVoices() {
      try {
        const res = await api.listPublicVoices();
        if (!cancelled && res.voices.length > 0) {
          setVoices(res.voices);
          setVoicesSource("live");
        }
      } catch {
        if (!cancelled) {
          setVoicesSource("cached");
        }
      }
    }

    void loadPublicVoices();
    return () => {
      cancelled = true;
    };
  }, []);

  const engineVoices = useMemo(
    () => voices.filter((v) => v.engine === engine),
    [voices, engine],
  );

  const selectedVoice = useMemo(
    () => voices.find((v) => v.slug === voiceId) ?? engineVoices[0] ?? voices[0],
    [voices, engineVoices, voiceId],
  );

  const presets = engine === "ENGINE_A" ? HERO_AUDITION_PRESETS : ENGINE_B_PRESETS;

  const { tokens, totalWordChars } = useMemo(
    () => buildWordTokens(auditionResult ? spokenText : text),
    [auditionResult, spokenText, text],
  );

  const effectiveDuration =
    durationSec > 0
      ? durationSec
      : auditionResult?.durationMs
        ? auditionResult.durationMs / 1000
        : 0;

  const activeCharOffset = useMemo(() => {
    if (!auditionResult || effectiveDuration <= 0 || totalWordChars <= 0) {
      return -1;
    }
    if (!isPlaying && currentTimeSec <= 0) {
      return -1;
    }
    const progress = Math.min(
      0.9999,
      Math.max(0, currentTimeSec / effectiveDuration),
    );
    return Math.floor(progress * totalWordChars);
  }, [auditionResult, effectiveDuration, totalWordChars, isPlaying, currentTimeSec]);

  const applyPreset = (preset: AuditionPreset) => {
    setEngine(preset.engine);
    setActivePresetId(preset.id);
    setVoiceId(preset.voiceId);
    setLanguage(preset.language);
    setSpeed(preset.speed);
    setText(preset.text);
    setErrorMessage(null);
  };

  const handleEngineSwitch = (nextEngine: EngineType) => {
    if (nextEngine === engine) return;
    setEngine(nextEngine);
    setErrorMessage(null);

    const nextPresets =
      nextEngine === "ENGINE_A" ? HERO_AUDITION_PRESETS : ENGINE_B_PRESETS;
    const defaultPreset = nextPresets[0];
    if (defaultPreset) {
      setActivePresetId(defaultPreset.id);
      setVoiceId(defaultPreset.voiceId);
      setLanguage(defaultPreset.language);
      setSpeed(defaultPreset.speed);
      setText(defaultPreset.text);
      return;
    }

    const firstVoice = voices.find((v) => v.engine === nextEngine);
    if (firstVoice) {
      setVoiceId(firstVoice.slug);
      setLanguage(firstVoice.language);
      setActivePresetId("");
    }
  };

  const handleVoiceChange = (nextSlug: string) => {
    setVoiceId(nextSlug);
    setActivePresetId("");
    const match = voices.find((v) => v.slug === nextSlug);
    if (match) {
      setLanguage(match.language);
    }
  };

  const handleSynthesize = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setErrorMessage("Enter up to 160 characters of speech text to synthesize.");
      return;
    }

    const clipped = trimmed.slice(0, 160);
    setSynthesizing(true);
    setErrorMessage(null);

    try {
      const response = await api.createPublicAudition({
        text: clipped,
        voiceId,
        language,
        speed,
        format: "mp3",
      });
      setSpokenText(clipped);
      setCurrentTimeSec(0);
      setDurationSec(response.durationMs > 0 ? response.durationMs / 1000 : 0);
      setAuditionResult(response);
    } catch (err) {
      if (err instanceof VaaniApiError) {
        if (err.status === 429) {
          setErrorMessage(
            err.retryAfterSec
              ? `Public audition rate limit reached. Retry in ${err.retryAfterSec}s or sign in for full quota.`
              : err.message,
          );
        } else {
          setErrorMessage(err.message);
        }
      } else {
        setErrorMessage(
          "Live inference endpoint unavailable. Boot API (:4100) and Inference (:8100) to synthesize audio.",
        );
      }
    } finally {
      setSynthesizing(false);
    }
  };

  return (
    <div className="vaani-stage-card vaani-offset-panel" id="live-audition">
      <div className="vaani-stage-artwork">
        <div className="vaani-stage-artwork__meta">
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.375rem",
              flexWrap: "wrap",
            }}
          >
            <StatusStamp status={engine} />
            <StatusStamp
              status={
                health?.checks.kokoroLoaded
                  ? "VERIFIED"
                  : voicesSource === "live"
                    ? "QUEUED"
                    : "DRAFT"
              }
              label={
                health?.checks.kokoroLoaded
                  ? "INFERENCE LIVE"
                  : voicesSource === "live"
                    ? "API CONNECTED"
                    : "LOCAL PREVIEW"
              }
            />
          </div>
          <h2 className="vaani-stage-artwork__title">
            Live Acoustic Audition Console
          </h2>
          <p className="vaani-stage-artwork__caption">
            {selectedVoice
              ? `${selectedVoice.displayName} · ${selectedVoice.language.toUpperCase()} · 24 kHz`
              : "24 kHz ONNX + Fine-Tuned Acoustic Runtime"}
          </p>
        </div>

        <span
          className="vaani-font-mono"
          style={{
            fontSize: "0.6875rem",
            fontWeight: 700,
            letterSpacing: "0.06em",
            color: "var(--vaani-ink-muted)",
          }}
        >
          {auditionResult
            ? `${(auditionResult.durationMs / 1000).toFixed(2)}s READY`
            : "24 KHZ STUDIO"}
        </span>
      </div>

      <div className="vaani-stage-console">
        <div>
          <span
            className="vaani-field__label"
            style={{ display: "block", marginBottom: "0.375rem" }}
          >
            Synthesis Engine
          </span>
          <div
            className="vaani-segmented-toggle"
            role="group"
            aria-label="Engine selector"
          >
            <button
              type="button"
              className="vaani-segmented-toggle__btn"
              aria-pressed={engine === "ENGINE_A"}
              onClick={() => handleEngineSwitch("ENGINE_A")}
            >
              Engine A · Kokoro-82M
            </button>
            <button
              type="button"
              className="vaani-segmented-toggle__btn"
              aria-pressed={engine === "ENGINE_B"}
              onClick={() => handleEngineSwitch("ENGINE_B")}
            >
              Engine B · Fine-Tuned
            </button>
          </div>
        </div>

        <div>
          <span
            className="vaani-field__label"
            style={{ display: "block", marginBottom: "0.375rem" }}
          >
            Curated Studio Presets
          </span>
          <div className="vaani-preset-row">
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="vaani-preset-chip"
                aria-pressed={activePresetId === preset.id}
                onClick={() => applyPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="vaani-console-controls-row">
          <Select
            label="Voice"
            value={voiceId}
            onChange={(e) => handleVoiceChange(e.target.value)}
            options={engineVoices.map((v) => ({
              value: v.slug,
              label: `${v.name} (${v.language.toUpperCase()} · ${v.style})`,
            }))}
          />

          <div style={{ minWidth: "10.5rem" }}>
            <RangeSlider
              label="Speed"
              min={0.75}
              max={1.5}
              step={0.05}
              value={speed}
              onChange={setSpeed}
              tone={engine === "ENGINE_B" ? "blue" : "red"}
            />
          </div>
        </div>

        <Textarea
          label="Script"
          maxLength={160}
          showCount
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActivePresetId("");
          }}
          placeholder="Enter up to 160 characters to synthesize live speech..."
          style={{ minHeight: "5rem" }}
        />

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
          }}
        >
          <span
            className="vaani-font-mono"
            style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
          >
            POST /api/public/audition · 160 char limit
          </span>
          <Button
            variant={engine === "ENGINE_B" ? "cobalt" : "primary-red"}
            size="md"
            loading={synthesizing}
            loadingLabel="Synthesizing..."
            onClick={() => void handleSynthesize()}
          >
            Synthesize Live ↗
          </Button>
        </div>

        {/* Synchronized Word-Readout Highlight Bar (#read from Vaani Studio.html) */}
        <div
          id="read"
          className="vaani-word-readout"
          aria-live="off"
          data-testid="audition-word-readout"
        >
          {tokens.map((tok, idx) => {
            const highlighted =
              tok.isWord &&
              activeCharOffset >= tok.startChar &&
              activeCharOffset < tok.endChar;
            return (
              <span
                key={idx}
                className={
                  highlighted
                    ? "vaani-word-readout__token on"
                    : "vaani-word-readout__token"
                }
              >
                {tok.text}
              </span>
            );
          })}
        </div>

        {errorMessage ? (
          <ToastBanner
            tone="warning"
            title="Audition Notice"
            message={errorMessage}
            onDismiss={() => setErrorMessage(null)}
          />
        ) : null}

        <WaveformPlayer
          compact
          src={auditionResult?.audioUrl ?? null}
          peaks={auditionResult?.waveformPeaks ?? []}
          durationMs={auditionResult?.durationMs ?? null}
          title={
            auditionResult
              ? `${selectedVoice?.name ?? auditionResult.voiceId} · Live Render`
              : "Waveform Preview Ready"
          }
          subtitle={
            auditionResult
              ? `${auditionResult.modelVersion} · ${auditionResult.contentType}`
              : "Select a preset and press Synthesize Live"
          }
          engine={engine}
          language={language}
          downloadUrl={auditionResult?.audioUrl}
          downloadFilename={
            auditionResult ? `vaani-${auditionResult.voiceId}.mp3` : undefined
          }
          onPlayStateChange={setIsPlaying}
          onTimeChange={(curr, dur) => {
            setCurrentTimeSec(curr);
            if (dur > 0) setDurationSec(dur);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTimeSec(0);
          }}
        />
      </div>
    </div>
  );
}
