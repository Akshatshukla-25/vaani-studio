import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Panel,
  SectionHeader,
  Select,
  StatusStamp,
  ToastBanner,
  WaveformPlayer,
  useAudioTransport,
} from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import {
  api,
  getGenerationAudioUrl,
  VaaniApiError,
  type EngineType,
  type ModelVersionDto,
  type VoiceDto,
  type VoiceGender,
} from "../../lib/api";
import {
  getSampleTextForLanguage,
  MATRIX_LANGUAGES,
  PUBLIC_AUDITION_VOICE_SLUGS,
} from "../landing/landingData";
import "./voices.css";

const BLEND_SEGMENT_TONES = [
  "var(--vaani-red)",
  "var(--vaani-blue)",
  "var(--vaani-yellow)",
  "var(--vaani-green)",
];

interface InlineAuditionClip {
  voiceSlug: string;
  voiceName: string;
  src: string;
  peaks: number[];
  durationMs: number;
  engine: EngineType;
  language: string;
  modelVersion: string;
}

export function VoicesPage() {
  const { refreshSession } = useAuth();
  const transport = useAudioTransport();

  const [voices, setVoices] = useState<VoiceDto[]>([]);
  const [models, setModels] = useState<ModelVersionDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [languageFilter, setLanguageFilter] = useState("ALL");
  const [engineFilter, setEngineFilter] = useState<"ALL" | EngineType>("ALL");
  const [genderFilter, setGenderFilter] = useState<"ALL" | VoiceGender>("ALL");
  const [manhwaOnly, setManhwaOnly] = useState(false);

  // Inline sample audition
  const [auditioningSlug, setAuditioningSlug] = useState<string | null>(null);
  const [activeClip, setActiveClip] = useState<InlineAuditionClip | null>(null);
  const [auditionError, setAuditionError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [voicesRes, modelsRes] = await Promise.all([
        api.listVoices(),
        api.listModels(),
      ]);
      setVoices(voicesRes.voices);
      setModels(modelsRes.models);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to load voice catalog from API.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const filteredVoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return voices.filter((voice) => {
      if (
        languageFilter !== "ALL" &&
        voice.language.toLowerCase() !== languageFilter.toLowerCase()
      ) {
        return false;
      }
      if (engineFilter !== "ALL" && voice.engine !== engineFilter) {
        return false;
      }
      if (genderFilter !== "ALL" && voice.gender !== genderFilter) {
        return false;
      }
      if (
        manhwaOnly &&
        (!Array.isArray(voice.blendSpec) || voice.blendSpec.length === 0)
      ) {
        return false;
      }
      if (q) {
        const haystack = [
          voice.slug,
          voice.name,
          voice.displayName,
          voice.style,
          voice.language,
          voice.license,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [voices, searchQuery, languageFilter, engineFilter, genderFilter, manhwaOnly]);

  const resetFilters = () => {
    setSearchQuery("");
    setLanguageFilter("ALL");
    setEngineFilter("ALL");
    setGenderFilter("ALL");
    setManhwaOnly(false);
  };

  const handleAudition = async (voice: VoiceDto) => {
    setAuditioningSlug(voice.slug);
    setAuditionError(null);
    const sampleText = getSampleTextForLanguage(voice.language);

    try {
      if (PUBLIC_AUDITION_VOICE_SLUGS.has(voice.slug)) {
        const res = await api.createPublicAudition({
          text: sampleText,
          voiceId: voice.slug,
          language: voice.language,
          speed: voice.slug === "am_adam_michael" ? 1.06 : 1.0,
          format: "mp3",
        });
        setActiveClip({
          voiceSlug: voice.slug,
          voiceName: voice.displayName,
          src: res.audioUrl,
          peaks: res.waveformPeaks,
          durationMs: res.durationMs,
          engine: voice.engine,
          language: voice.language,
          modelVersion: res.modelVersion,
        });
        return;
      }

      // Signed authenticated sample playback for non-public Kokoro voices
      const targetModel = models.find(
        (m) => m.engineType === voice.engine && m.status === "DEPLOYED",
      );
      if (!targetModel) {
        throw new Error(
          `No deployed ${voice.engine} model is active to preview ${voice.slug}.`,
        );
      }

      const key =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `audition-${crypto.randomUUID()}`
          : `audition-${Date.now()}-${voice.slug}`;

      let current = await api.createGeneration({
        voiceId: voice.slug,
        modelVersionId: targetModel.id,
        text: sampleText,
        language: voice.language,
        speed: 1.0,
        format: "mp3",
        idempotencyKey: key,
      });

      const deadline = Date.now() + 25_000;
      while (
        (current.status === "QUEUED" || current.status === "PROCESSING") &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => window.setTimeout(resolve, 650));
        current = await api.getGeneration(current.id);
      }

      void refreshSession();

      if (current.status !== "COMPLETED") {
        throw new Error(
          current.errorMessage ?? `Preview status: ${current.status}`,
        );
      }

      setActiveClip({
        voiceSlug: voice.slug,
        voiceName: voice.displayName,
        src: getGenerationAudioUrl(current.id),
        peaks: current.waveformPeaks ?? [],
        durationMs: current.durationMs ?? 2500,
        engine: voice.engine,
        language: voice.language,
        modelVersion: targetModel.slug,
      });
    } catch (err) {
      if (err instanceof VaaniApiError) {
        setAuditionError(err.message);
      } else if (err instanceof Error) {
        setAuditionError(err.message);
      } else {
        setAuditionError("Unable to synthesize sample audition.");
      }
    } finally {
      setAuditioningSlug(null);
    }
  };

  return (
    <div className="vaani-voices-root">
      <SectionHeader
        as="h1"
        index={`CATALOG / ${voices.length || 59} VOICES`}
        title="Multilingual Voice Library"
        subtitle="Browse all 54 Kokoro v1.0 voices, 3 Aniflow Manhwa blends, and consent-verified Engine B checkpoints."
        mark="circle"
        markTone="yellow"
        actions={
          <>
            <StatusStamp status="DEPLOYED" label={`${voices.length} ACTIVE`} />
            <Link to="/studio">
              <Button variant="primary-red" size="sm">
                Open Studio ↗
              </Button>
            </Link>
          </>
        }
      />

      {errorMessage ? (
        <ToastBanner
          tone="error"
          title="Catalog Fetch Failed"
          message={errorMessage}
          action={{ label: "Retry", onClick: () => void loadCatalog() }}
        />
      ) : null}

      <Panel
        surface="surface"
        border="ink"
        topBarTone="yellow"
        indexTag="FILTER MATRIX"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div className="vaani-voices-controls">
            <Input
              label="Search Voices"
              placeholder="Search name, slug, style, or license..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />

            <Select
              label="Engine"
              value={engineFilter}
              onChange={(e) =>
                setEngineFilter(e.target.value as "ALL" | EngineType)
              }
              options={[
                { value: "ALL", label: "ALL ENGINES" },
                { value: "ENGINE_A", label: "ENGINE A · KOKORO-82M" },
                { value: "ENGINE_B", label: "ENGINE B · FINE-TUNED" },
              ]}
            />

            <Select
              label="Gender"
              value={genderFilter}
              onChange={(e) =>
                setGenderFilter(e.target.value as "ALL" | VoiceGender)
              }
              options={[
                { value: "ALL", label: "ALL GENDERS" },
                { value: "FEMALE", label: "FEMALE" },
                { value: "MALE", label: "MALE" },
                { value: "NEUTRAL", label: "NEUTRAL" },
              ]}
            />
          </div>

          <div className="vaani-voices-pill-row">
            <div
              className="vaani-voices-pills"
              role="group"
              aria-label="Filter voices by language"
            >
              <button
                type="button"
                className="vaani-voices-pill"
                aria-pressed={languageFilter === "ALL"}
                onClick={() => setLanguageFilter("ALL")}
              >
                ALL
              </button>
              {MATRIX_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  className="vaani-voices-pill"
                  aria-pressed={languageFilter === lang.code}
                  onClick={() => setLanguageFilter(lang.code)}
                >
                  {lang.code.toUpperCase()}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "0.625rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="vaani-voices-pill vaani-voices-pill--manhwa"
                aria-pressed={manhwaOnly}
                onClick={() => setManhwaOnly((prev) => !prev)}
              >
                Manhwa Blends Only
              </button>
              <span
                className="vaani-font-mono vaani-tabular"
                style={{ fontSize: "0.75rem", color: "var(--vaani-ink-muted)" }}
              >
                {filteredVoices.length} / {voices.length} VOICES
              </span>
            </div>
          </div>
        </div>
      </Panel>

      {auditionError ? (
        <ToastBanner
          tone="warning"
          title="Sample Audition Notice"
          message={auditionError}
          onDismiss={() => setAuditionError(null)}
        />
      ) : null}

      <AnimatePresence initial={false}>
        {activeClip ? (
          <motion.div
            key={activeClip.voiceSlug}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          >
            <Panel
              surface="surface"
              border="ink"
              topBarTone="red"
              indexTag="INLINE AUDITION"
              padding="md"
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <span className="vaani-font-mono" style={{ fontSize: "0.75rem", fontWeight: 700 }}>
                    {activeClip.voiceSlug} · {activeClip.modelVersion}
                  </span>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button
                      variant="primary-ink"
                      size="sm"
                      onClick={() =>
                        transport.playTrack({
                          id: `voice-${activeClip.voiceSlug}`,
                          title: activeClip.voiceName,
                          subtitle: activeClip.modelVersion,
                          src: activeClip.src,
                          peaks: activeClip.peaks,
                          durationMs: activeClip.durationMs,
                          voiceLabel: activeClip.voiceSlug,
                          engine: activeClip.engine,
                          language: activeClip.language,
                          downloadUrl: activeClip.src,
                          downloadFilename: `vaani-${activeClip.voiceSlug}.mp3`,
                        })
                      }
                    >
                      Dock to Transport
                    </Button>
                    <Link
                      to={`/studio?voice=${encodeURIComponent(activeClip.voiceSlug)}&engine=${encodeURIComponent(activeClip.engine)}`}
                    >
                      <Button variant="primary-red" size="sm">
                        Use in Studio ↗
                      </Button>
                    </Link>
                  </div>
                </div>
                <WaveformPlayer
                  compact
                  src={activeClip.src}
                  peaks={activeClip.peaks}
                  durationMs={activeClip.durationMs}
                  title={activeClip.voiceName}
                  subtitle={activeClip.modelVersion}
                  voiceLabel={activeClip.voiceSlug}
                  engine={activeClip.engine}
                  language={activeClip.language}
                  downloadUrl={activeClip.src}
                  downloadFilename={`vaani-${activeClip.voiceSlug}.mp3`}
                />
              </div>
            </Panel>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {loading ? (
        <Panel surface="surface" border="ink" padding="lg">
          <p className="vaani-font-mono" style={{ margin: 0, fontSize: "0.8125rem" }}>
            Loading multilingual voice embeddings...
          </p>
        </Panel>
      ) : filteredVoices.length === 0 ? (
        <EmptyState
          title="No voices match these filters"
          description="Clear search terms or switch language, engine, or blend filters."
          mark="circle"
          markTone="yellow"
          actions={
            <Button variant="primary-ink" onClick={resetFilters}>
              Reset All Filters
            </Button>
          }
        />
      ) : (
        <div className="vaani-voices-grid">
          {filteredVoices.map((voice) => {
            const isBlend =
              Array.isArray(voice.blendSpec) && voice.blendSpec.length > 0;
            const isAuditioning = auditioningSlug === voice.slug;
            const isActiveClip = activeClip?.voiceSlug === voice.slug;

            return (
              <article key={voice.slug} className="vaani-voice-tile">
                <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
                  <div className="vaani-voice-tile__head">
                    <div style={{ minWidth: 0 }}>
                      <h2 className="vaani-voice-tile__name">{voice.name}</h2>
                      <p className="vaani-voice-tile__display">{voice.displayName}</p>
                      <p className="vaani-voice-tile__slug">{voice.slug}</p>
                    </div>
                    <StatusStamp status={voice.engine} />
                  </div>

                  <div className="vaani-voice-tile__tags">
                    <StatusStamp status={voice.language} showFullLanguage />
                    <Badge tone="neutral" variant="outline">
                      {voice.gender}
                    </Badge>
                    <Badge tone="neutral" variant="tinted">
                      {voice.style}
                    </Badge>
                    {isBlend ? (
                      <Badge tone="yellow" variant="solid">
                        MANHWA BLEND
                      </Badge>
                    ) : null}
                  </div>

                  {isBlend && voice.blendSpec ? (
                    <div className="vaani-voice-blend-box">
                      <div className="vaani-voice-blend-bar" aria-label="Blend proportions">
                        {voice.blendSpec.map((comp, idx) => (
                          <div
                            key={`${voice.slug}-${comp.voiceId}-${idx}`}
                            style={{
                              width: `${Math.max(5, Math.round(comp.weight * 100))}%`,
                              backgroundColor:
                                BLEND_SEGMENT_TONES[idx % BLEND_SEGMENT_TONES.length],
                            }}
                          />
                        ))}
                      </div>
                      <span
                        className="vaani-font-mono"
                        style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                      >
                        {voice.blendSpec
                          .map((b) => `${Math.round(b.weight * 100)}% ${b.voiceId}`)
                          .join(" + ")}
                      </span>
                    </div>
                  ) : null}
                </div>

                <div className="vaani-voice-tile__footer">
                  <Badge tone="green" variant="outline">
                    {voice.license}
                  </Badge>

                  <div className="vaani-voice-tile__actions">
                    <Button
                      variant={isActiveClip ? "primary-red" : "primary-ink"}
                      size="sm"
                      loading={isAuditioning}
                      loadingLabel="Rendering..."
                      onClick={() => void handleAudition(voice)}
                    >
                      {isActiveClip ? "Re-Audition" : "Audition ▸"}
                    </Button>
                    <Link
                      to={`/studio?voice=${encodeURIComponent(voice.slug)}&engine=${encodeURIComponent(voice.engine)}`}
                    >
                      <Button variant="outline" size="sm">
                        Use in Studio ↗
                      </Button>
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
