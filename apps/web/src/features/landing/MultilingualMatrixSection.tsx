import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Badge,
  Button,
  StatusStamp,
  ToastBanner,
  WaveformPlayer,
} from "@vaani/ui";
import {
  api,
  VaaniApiError,
  type EngineType,
  type PublicAuditionResponse,
} from "../../lib/api";
import { useSmoothScroll } from "../../context/SmoothScrollProvider";
import type { ConsoleVoiceSelection } from "./AuditionConsole";
import {
  getSampleTextForLanguage,
  MATRIX_LANGUAGES,
  PUBLIC_AUDITION_VOICE_SLUGS,
  SEED_CATALOG_VOICES,
} from "./landingData";

type MatrixFilter =
  | "featured"
  | "manhwa"
  | "engine-b"
  | (typeof MATRIX_LANGUAGES)[number]["code"];

const LANGUAGE_FILTERS: readonly { id: MatrixFilter; label: string }[] = [
  { id: "featured", label: "Featured" },
  { id: "manhwa", label: "Manhwa blends" },
  { id: "engine-b", label: "Engine B" },
  ...MATRIX_LANGUAGES.map((lang) => ({
    id: lang.code as MatrixFilter,
    label: lang.code.toUpperCase(),
  })),
];

export interface MultilingualMatrixSectionProps {
  onSelectForConsole?: (selection: Omit<ConsoleVoiceSelection, "nonce">) => void;
}

export function MultilingualMatrixSection({
  onSelectForConsole,
}: MultilingualMatrixSectionProps) {
  const { scrollTo } = useSmoothScroll();
  const [filter, setFilter] = useState<MatrixFilter>("featured");
  const [loadingSlug, setLoadingSlug] = useState<string | null>(null);
  const [activeClip, setActiveClip] = useState<{
    voiceName: string;
    voiceSlug: string;
    language: string;
    engine: string;
    response: PublicAuditionResponse;
  } | null>(null);
  const [auditionError, setAuditionError] = useState<string | null>(null);

  const visibleVoices = useMemo(() => {
    if (filter === "featured") {
      return SEED_CATALOG_VOICES.filter((v) => v.isFeatured);
    }
    if (filter === "manhwa") {
      return SEED_CATALOG_VOICES.filter(
        (v) => Array.isArray(v.blendSpec) && v.blendSpec.length > 0,
      );
    }
    if (filter === "engine-b") {
      return SEED_CATALOG_VOICES.filter((v) => v.engine === "ENGINE_B");
    }
    return SEED_CATALOG_VOICES.filter(
      (v) => v.language.toLowerCase() === filter.toLowerCase(),
    );
  }, [filter]);

  const handleAuditionVoice = async (
    slug: string,
    displayName: string,
    language: string,
    engine: string,
  ) => {
    setLoadingSlug(slug);
    setAuditionError(null);
    try {
      const res = await api.createPublicAudition({
        text: getSampleTextForLanguage(language),
        voiceId: slug,
        language,
        speed: slug === "am_adam_michael" ? 1.06 : 1.0,
        format: "mp3",
      });
      setActiveClip({
        voiceName: displayName,
        voiceSlug: slug,
        language,
        engine,
        response: res,
      });
    } catch (err) {
      if (err instanceof VaaniApiError) {
        setAuditionError(err.message);
      } else {
        setAuditionError(
          "Live audition requires API (:4100) and Inference (:8100) services running.",
        );
      }
    } finally {
      setLoadingSlug(null);
    }
  };

  const handleSendToConsole = (
    slug: string,
    engine: EngineType,
    language: string,
  ) => {
    onSelectForConsole?.({
      slug,
      engine,
      language,
      text: getSampleTextForLanguage(language),
    });
    scrollTo("#studio");
  };

  return (
    <motion.section
      id="voices"
      className="vaani-band vaani-band--paper vaani-gutter"
      aria-labelledby="voices-matrix-heading"
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.08 }}
      transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
    >
      <div className="vaani-section-head-row">
        <div className="vaani-section-intro">
          <span className="vaani-tag">MULTILINGUAL MATRIX</span>
          <h2 id="voices-matrix-heading" className="vaani-display-h2">
            Voice library
          </h2>
          <p className="vaani-lead">
            59 voices across 9 languages, including weighted Aniflow Manhwa
            narrator blends and fine-tuned Engine B checkpoints.
          </p>
        </div>

        <Link to="/voices">
          <Button variant="outline" size="sm">
            Full Voice Catalog ↗
          </Button>
        </Link>
      </div>

      <div
        className="vaani-filter-bar"
        role="group"
        aria-label="Filter voices by language or engine"
      >
        {LANGUAGE_FILTERS.map((item) => {
          const isSelected = filter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className="vaani-filter-pill"
              aria-pressed={isSelected}
              onClick={() => setFilter(item.id)}
            >
              {isSelected ? (
                <motion.span
                  layoutId="voice-filter-pill"
                  className="vaani-filter-pill__bg"
                  transition={{ type: "spring", stiffness: 440, damping: 35 }}
                />
              ) : null}
              <span className="vaani-filter-pill__label">{item.label}</span>
            </button>
          );
        })}
      </div>

      {auditionError ? (
        <div style={{ marginTop: "1rem" }}>
          <ToastBanner
            tone="warning"
            title="Audition Unavailable"
            message={auditionError}
            onDismiss={() => setAuditionError(null)}
          />
        </div>
      ) : null}

      {activeClip ? (
        <div style={{ marginTop: "1.25rem" }}>
          <WaveformPlayer
            compact
            src={activeClip.response.audioUrl}
            peaks={activeClip.response.waveformPeaks}
            durationMs={activeClip.response.durationMs}
            title={activeClip.voiceName}
            subtitle={`${activeClip.response.modelVersion} · ${activeClip.voiceSlug}`}
            engine={activeClip.engine}
            language={activeClip.language}
            downloadUrl={activeClip.response.audioUrl}
            downloadFilename={`vaani-${activeClip.voiceSlug}.mp3`}
          />
        </div>
      ) : null}

      <div className="vaani-voice-matrix">
        {visibleVoices.map((voice) => {
          const isPublicDemo = PUBLIC_AUDITION_VOICE_SLUGS.has(voice.slug);
          const blendSpec = Array.isArray(voice.blendSpec)
            ? voice.blendSpec
            : null;
          const isBlend = Boolean(blendSpec && blendSpec.length > 0);
          const isLoading = loadingSlug === voice.slug;
          const blendPercentages = blendSpec
            ? blendSpec.map((b) => Math.round(b.weight * 100))
            : [];

          return (
            <article key={voice.slug} className="vaani-voice-card">
              <div>
                <div className="vaani-voice-card__top">
                  <div style={{ minWidth: 0 }}>
                    <h3 className="vaani-voice-card__name">{voice.name}</h3>
                    <p className="vaani-voice-card__slug">
                      {voice.slug} · {voice.language}
                    </p>
                  </div>
                  <StatusStamp status={voice.engine} />
                </div>

                <div
                  className="vaani-voice-card__meta"
                  style={{ marginTop: "0.75rem" }}
                >
                  <StatusStamp status={voice.language} showFullLanguage />
                  <Badge tone="neutral" variant="outline">
                    {voice.gender}
                  </Badge>
                  {isBlend ? (
                    <Badge tone="yellow" variant="tinted">
                      ANIFLOW BLEND
                    </Badge>
                  ) : null}
                </div>

                {isBlend && blendSpec ? (
                  <div className="vaani-blend-visual">
                    <div
                      className="vaani-blend-bar"
                      aria-label={`Blend weights ${blendPercentages.join(" / ")}`}
                    >
                      {blendSpec.map((part, idx) => (
                        <i
                          key={part.voiceId}
                          className={
                            idx % 2 === 0
                              ? "vaani-blend-bar__a"
                              : "vaani-blend-bar__b"
                          }
                          style={{ width: `${Math.round(part.weight * 100)}%` }}
                        />
                      ))}
                    </div>
                    <span className="vaani-font-mono vaani-blend-readout">
                      {blendPercentages.join(" / ")} ·{" "}
                      {blendSpec
                        .map(
                          (b) => `${Math.round(b.weight * 100)}% ${b.voiceId}`,
                        )
                        .join(" + ")}
                    </span>
                  </div>
                ) : (
                  <p
                    style={{
                      margin: "0.625rem 0 0",
                      fontSize: "0.8125rem",
                      color: "var(--vaani-ink-muted)",
                    }}
                  >
                    {voice.style}
                  </p>
                )}
              </div>

              <div className="vaani-voice-card__footer">
                <span
                  className="vaani-font-mono"
                  style={{
                    fontSize: "0.6875rem",
                    color: "var(--vaani-ink-muted)",
                  }}
                >
                  {voice.license}
                </span>

                <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
                  {isPublicDemo ? (
                    <>
                      <Button
                        variant={
                          activeClip?.voiceSlug === voice.slug
                            ? "primary-red"
                            : "primary-ink"
                        }
                        size="sm"
                        loading={isLoading}
                        loadingLabel="Rendering..."
                        onClick={() =>
                          void handleAuditionVoice(
                            voice.slug,
                            voice.displayName,
                            voice.language,
                            voice.engine,
                          )
                        }
                      >
                        {activeClip?.voiceSlug === voice.slug
                          ? "Re-Audition"
                          : "Audition ▸"}
                      </Button>
                      {onSelectForConsole ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            handleSendToConsole(
                              voice.slug,
                              voice.engine,
                              voice.language,
                            )
                          }
                        >
                          Console ↑
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <Link to={`/studio?voice=${encodeURIComponent(voice.slug)}`}>
                      <Button variant="outline" size="sm">
                        Use in Studio ↗
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </motion.section>
  );
}
