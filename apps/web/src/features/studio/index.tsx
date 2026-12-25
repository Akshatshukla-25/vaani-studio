import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Panel,
  RangeSlider,
  SectionHeader,
  Select,
  StatusStamp,
  Textarea,
  ToastBanner,
  WaveformPlayer,
  formatTimecode,
  useAudioTransport,
} from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import {
  api,
  getGenerationAudioUrl,
  VaaniApiError,
  type AudioFormat,
  type CastCharacterProfile,
  type CastDto,
  type EngineType,
  type GenerationDto,
  type ModelVersionDto,
  type NarratorConfig,
  type ProjectDto,
  type VoiceBlendComponent,
  type VoiceDto,
} from "../../lib/api";
import { HistoryPage } from "../history";
import { parseCastCharacters } from "../history/ProjectsWorkspace";
import {
  getSampleTextForLanguage,
  MATRIX_LANGUAGES,
  PUBLIC_AUDITION_VOICE_SLUGS,
} from "../landing/landingData";
import "./studio.css";

const BLEND_COLORS = [
  "var(--vaani-red)",
  "var(--vaani-blue)",
  "var(--vaani-yellow)",
  "var(--vaani-green)",
  "var(--vaani-ink)",
  "var(--vaani-ink-muted)",
];

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `studio-${crypto.randomUUID()}`;
  }
  return `studio-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseProjectCast(project: ProjectDto | null): {
  narrator: NarratorConfig;
  characters: CastCharacterProfile[];
} {
  const raw =
    project?.castConfig && typeof project.castConfig === "object"
      ? (project.castConfig as Record<string, unknown>)
      : {};
  const rawN =
    raw.narrator && typeof raw.narrator === "object"
      ? (raw.narrator as Record<string, unknown>)
      : {};
  const narrator: NarratorConfig = {
    voiceId:
      typeof rawN.voiceId === "string" && rawN.voiceId
        ? rawN.voiceId
        : "am_adam_michael",
    modelSlug:
      typeof rawN.modelSlug === "string" && rawN.modelSlug
        ? rawN.modelSlug
        : "kokoro-82m-v1.0",
    language:
      typeof rawN.language === "string" && rawN.language
        ? rawN.language
        : "en-us",
    speed:
      typeof rawN.speed === "number" && Number.isFinite(rawN.speed)
        ? rawN.speed
        : 1.0,
  };
  const characters: CastCharacterProfile[] = Array.isArray(raw.characters)
    ? raw.characters
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map((c) => ({
          name: typeof c.name === "string" ? c.name : "Speaker",
          voiceId: typeof c.voiceId === "string" ? c.voiceId : "af_heart",
          engine: c.engine === "ENGINE_B" ? "ENGINE_B" : "ENGINE_A",
          language: typeof c.language === "string" ? c.language : "en-us",
          speed: typeof c.speed === "number" ? c.speed : 1.0,
          styleNote: typeof c.styleNote === "string" ? c.styleNote : undefined,
        }))
    : [];
  return { narrator, characters };
}

function StudioSynthesisWorkspace() {
  const [searchParams] = useSearchParams();
  const { usage, refreshSession } = useAuth();
  const transport = useAudioTransport();

  // Reference catalogs
  const [models, setModels] = useState<ModelVersionDto[]>([]);
  const [voices, setVoices] = useState<VoiceDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [recentGenerations, setRecentGenerations] = useState<GenerationDto[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Synthesis parameters
  const [engine, setEngine] = useState<EngineType>("ENGINE_A");
  const [selectedModelId, setSelectedModelId] = useState<string>("");
  const [languageFilter, setLanguageFilter] = useState<string>("ALL");
  const [language, setLanguage] = useState<string>("en-us");
  const [selectedVoiceSlug, setSelectedVoiceSlug] = useState<string>("am_adam_michael");
  const [speed, setSpeed] = useState<number>(1.0);
  const [format, setFormat] = useState<AudioFormat>("mp3");
  const [text, setText] = useState<string>(
    "The dungeon gate flickers crimson as every sensor goes dead, and for the first time, the System speaks.",
  );

  // Custom blend builder
  const [customBlendEnabled, setCustomBlendEnabled] = useState(false);
  const [blendComponents, setBlendComponents] = useState<VoiceBlendComponent[]>([
    { voiceId: "am_adam", weight: 0.6 },
    { voiceId: "am_michael", weight: 0.4 },
  ]);

  // Project & Multi-speaker Cast state
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [projectCasts, setProjectCasts] = useState<CastDto[]>([]);
  const [activeCastId, setActiveCastId] = useState<string>("");
  const [castNarrator, setCastNarrator] = useState<NarratorConfig>({
    voiceId: "am_adam_michael",
    modelSlug: "kokoro-82m-v1.0",
    language: "en-us",
    speed: 1.0,
  });
  const [castCharacters, setCastCharacters] = useState<CastCharacterProfile[]>([
    {
      name: "Protagonist",
      voiceId: "am_fenrir",
      engine: "ENGINE_A",
      language: "en-us",
      speed: 1.0,
      styleNote: "Low controlled tension",
    },
    {
      name: "System Alert",
      voiceId: "af_nicole",
      engine: "ENGINE_A",
      language: "en-us",
      speed: 1.05,
      styleNote: "Crisp synthetic cue",
    },
  ]);
  const [newCharName, setNewCharName] = useState("");
  const [newCharVoice, setNewCharVoice] = useState("af_heart");
  const [savingCast, setSavingCast] = useState(false);
  const [savingScript, setSavingScript] = useState(false);
  const [previewingSpeaker, setPreviewingSpeaker] = useState<string | null>(null);
  const [speakerPreviewClip, setSpeakerPreviewClip] = useState<{
    speaker: string;
    src: string;
    peaks: number[];
    durationMs: number;
    language: string;
    engine: string;
  } | null>(null);

  // Active generation & submission state
  const [submitting, setSubmitting] = useState(false);
  const [activeGeneration, setActiveGeneration] = useState<GenerationDto | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "info" | "success" | "warning" | "error";
    title: string;
    message?: string;
  } | null>(null);

  const scriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const queryAppliedRef = useRef(false);
  const idempotencyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // Load initial models, voices, projects, and recent generations
  const loadStudioData = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [modelsRes, voicesRes, projectsRes, gensRes] = await Promise.all([
        api.listModels(),
        api.listVoices(),
        api.listProjects(),
        api.listGenerations({ limit: 8 }),
      ]);
      setModels(modelsRes.models);
      setVoices(voicesRes.voices);
      setProjects(projectsRes.projects);
      setRecentGenerations(gensRes.generations);
    } catch (err) {
      setCatalogError(
        err instanceof Error
          ? err.message
          : "Unable to load studio catalogs from API.",
      );
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStudioData();
  }, [loadStudioData]);

  const engineModels = useMemo(
    () => models.filter((m) => m.engineType === engine && m.status === "DEPLOYED"),
    [models, engine],
  );

  const hasEngineBModels = useMemo(
    () => models.some((m) => m.engineType === "ENGINE_B" && m.status === "DEPLOYED"),
    [models],
  );

  const activeModel = useMemo(
    () =>
      engineModels.find((m) => m.id === selectedModelId || m.slug === selectedModelId) ??
      engineModels[0] ??
      null,
    [engineModels, selectedModelId],
  );

  const engineVoices = useMemo(() => {
    return voices.filter((v) => {
      if (v.engine !== engine) return false;
      if (languageFilter !== "ALL" && v.language.toLowerCase() !== languageFilter.toLowerCase()) {
        return false;
      }
      return true;
    });
  }, [voices, engine, languageFilter]);

  const baseEngineAVoices = useMemo(
    () =>
      voices.filter(
        (v) =>
          v.engine === "ENGINE_A" &&
          (!Array.isArray(v.blendSpec) || v.blendSpec.length === 0),
      ),
    [voices],
  );

  const selectedVoice = useMemo(
    () =>
      voices.find((v) => v.slug === selectedVoiceSlug || v.id === selectedVoiceSlug) ??
      engineVoices[0] ??
      voices.find((v) => v.engine === engine) ??
      null,
    [voices, engineVoices, selectedVoiceSlug, engine],
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  // Sync selectedModelId whenever engine changes and current model doesn't match engine
  useEffect(() => {
    if (engineModels.length === 0) return;
    if (!engineModels.some((m) => m.id === selectedModelId || m.slug === selectedModelId)) {
      setSelectedModelId(engineModels[0]!.id);
    }
  }, [engineModels, selectedModelId]);

  // Apply project script & cast when project changes manually
  const applyProjectContext = useCallback(
    async (project: ProjectDto, preserveExplicitVoice = false) => {
      setText(project.scriptText);

      const parsed = parseProjectCast(project);
      setCastNarrator(parsed.narrator);
      setCastCharacters(parsed.characters);

      if (!preserveExplicitVoice && project.defaultVoiceId) {
        const matchVoice = voices.find(
          (v) => v.id === project.defaultVoiceId || v.slug === project.defaultVoiceId,
        );
        if (matchVoice) {
          setEngine(matchVoice.engine);
          setSelectedVoiceSlug(matchVoice.slug);
          setLanguage(matchVoice.language);
          setCustomBlendEnabled(false);
        }
      }

      if (!preserveExplicitVoice && project.defaultModelVersionId) {
        const matchModel = models.find(
          (m) =>
            m.id === project.defaultModelVersionId ||
            m.slug === project.defaultModelVersionId,
        );
        if (matchModel) {
          setEngine(matchModel.engineType);
          setSelectedModelId(matchModel.id);
        }
      }

      try {
        const castsRes = await api.listProjectCasts(project.id);
        setProjectCasts(castsRes.casts);
        if (castsRes.casts.length > 0) {
          const first = castsRes.casts[0]!;
          setActiveCastId(first.id);
          const rawN =
            first.narratorConfig && typeof first.narratorConfig === "object"
              ? (first.narratorConfig as Record<string, unknown>)
              : {};
          setCastNarrator({
            voiceId:
              typeof rawN.voiceId === "string" ? rawN.voiceId : parsed.narrator.voiceId,
            modelSlug:
              typeof rawN.modelSlug === "string"
                ? rawN.modelSlug
                : parsed.narrator.modelSlug,
            language:
              typeof rawN.language === "string"
                ? rawN.language
                : parsed.narrator.language,
            speed:
              typeof rawN.speed === "number" ? rawN.speed : parsed.narrator.speed,
          });
          if (Array.isArray(first.characters)) {
            setCastCharacters(parseCastCharacters(first.characters));
          }
        } else {
          setActiveCastId("");
        }
      } catch {
        // Non-fatal: keep embedded castConfig
      }
    },
    [voices, models],
  );

  // One-time prefill from URL query params (?voice=...&engine=...&projectId=...)
  useEffect(() => {
    if (catalogLoading || queryAppliedRef.current) return;
    queryAppliedRef.current = true;

    const paramVoice = searchParams.get("voice")?.trim();
    const paramEngine = searchParams.get("engine")?.trim();
    const paramProjectId = searchParams.get("projectId")?.trim();

    if (paramProjectId) {
      const proj = projects.find((p) => p.id === paramProjectId);
      if (proj) {
        setSelectedProjectId(proj.id);
        void applyProjectContext(proj, Boolean(paramVoice || paramEngine));
      }
    }

    if (paramEngine === "ENGINE_A" || paramEngine === "ENGINE_B") {
      setEngine(paramEngine);
      const matchingModel = models.find(
        (m) => m.engineType === paramEngine && m.status === "DEPLOYED",
      );
      if (matchingModel) setSelectedModelId(matchingModel.id);
    }

    if (paramVoice) {
      const matchedVoice = voices.find(
        (v) => v.slug === paramVoice || v.id === paramVoice,
      );
      if (matchedVoice) {
        setEngine(matchedVoice.engine);
        setSelectedVoiceSlug(matchedVoice.slug);
        setLanguage(matchedVoice.language);
        setLanguageFilter("ALL");
        setCustomBlendEnabled(false);

        const matchingModel = models.find(
          (m) =>
            m.engineType === matchedVoice.engine && m.status === "DEPLOYED",
        );
        if (matchingModel) {
          setSelectedModelId(matchingModel.id);
        }
      }
    }
  }, [catalogLoading, searchParams, projects, voices, models, applyProjectContext]);

  // Live polling for active generation while QUEUED or PROCESSING
  useEffect(() => {
    if (
      !activeGeneration ||
      (activeGeneration.status !== "QUEUED" &&
        activeGeneration.status !== "PROCESSING")
    ) {
      return;
    }

    let cancelled = false;
    const pollId = window.setInterval(async () => {
      try {
        const updated = await api.getGeneration(activeGeneration.id);
        if (cancelled) return;
        setActiveGeneration(updated);
        setRecentGenerations((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        if (
          updated.status === "COMPLETED" ||
          updated.status === "FAILED" ||
          updated.status === "CANCELLED"
        ) {
          window.clearInterval(pollId);
          void refreshSession();
          if (updated.status === "COMPLETED") {
            setStatusBanner({
              tone: "success",
              title: "Synthesis completed",
              message: `${updated.format.toUpperCase()} ready (${updated.durationMs ? formatTimecode(updated.durationMs / 1000) : "24 kHz"}).`,
            });
          } else if (updated.status === "FAILED") {
            setStatusBanner({
              tone: "error",
              title: "Synthesis failed",
              message: updated.errorMessage ?? "Worker reported an error.",
            });
          }
        }
      } catch {
        // Retry on next poll interval
      }
    }, 750);

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
    };
  }, [activeGeneration, refreshSession]);

  const handleEngineSwitch = (nextEngine: EngineType) => {
    if (nextEngine === engine) return;
    setEngine(nextEngine);
    setStatusBanner(null);
    if (nextEngine === "ENGINE_B") {
      setCustomBlendEnabled(false);
    }
    const candidateModel = models.find(
      (m) => m.engineType === nextEngine && m.status === "DEPLOYED",
    );
    if (candidateModel) {
      setSelectedModelId(candidateModel.id);
    }
    const candidateVoice = voices.find(
      (v) =>
        v.engine === nextEngine &&
        (languageFilter === "ALL" || v.language === languageFilter),
    ) ?? voices.find((v) => v.engine === nextEngine);
    if (candidateVoice) {
      setSelectedVoiceSlug(candidateVoice.slug);
      setLanguage(candidateVoice.language);
    }
  };

  const handleLanguageFilterSelect = (code: string) => {
    setLanguageFilter(code);
    if (code !== "ALL") {
      setLanguage(code);
      const firstMatch = voices.find(
        (v) => v.engine === engine && v.language.toLowerCase() === code.toLowerCase(),
      );
      if (firstMatch) {
        setSelectedVoiceSlug(firstMatch.slug);
      }
    }
  };

  const handleSelectVoice = (slug: string) => {
    setSelectedVoiceSlug(slug);
    const match = voices.find((v) => v.slug === slug);
    if (match) {
      setLanguage(match.language);
    }
  };

  const handleProjectSelect = (projectId: string) => {
    setSelectedProjectId(projectId);
    if (!projectId) {
      setProjectCasts([]);
      setActiveCastId("");
      return;
    }
    const proj = projects.find((p) => p.id === projectId);
    if (proj) {
      void applyProjectContext(proj, false);
    }
  };

  // Custom blend calculations
  const blendWeightSum = useMemo(
    () => blendComponents.reduce((acc, item) => acc + item.weight, 0),
    [blendComponents],
  );

  const blendSumValid =
    blendComponents.length >= 2 &&
    blendComponents.length <= 6 &&
    Math.abs(blendWeightSum - 1) <= 0.05;

  const normalizeBlendWeights = () => {
    const sum = blendComponents.reduce((acc, c) => acc + Math.max(0.01, c.weight), 0);
    if (sum <= 0) return;
    setBlendComponents((prev) =>
      prev.map((item) => ({
        ...item,
        weight: Number((Math.max(0.01, item.weight) / sum).toFixed(2)),
      })),
    );
  };

  const loadBlendIntoBuilder = (spec: readonly VoiceBlendComponent[]) => {
    setEngine("ENGINE_A");
    setCustomBlendEnabled(true);
    setBlendComponents(spec.map((c) => ({ voiceId: c.voiceId, weight: c.weight })));
  };

  const handleGenerateAudio = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setStatusBanner({
        tone: "warning",
        title: "Script text required",
        message: "Enter between 1 and 5,000 characters to synthesize audio.",
      });
      return;
    }

    if (!activeModel) {
      setStatusBanner({
        tone: "error",
        title: "No deployed model selected",
        message: `No deployed ${engine} model is currently available.`,
      });
      return;
    }

    if (customBlendEnabled && engine === "ENGINE_A" && !blendSumValid) {
      setStatusBanner({
        tone: "warning",
        title: "Blend weights must sum to 1.00",
        message: `Current sum is ${blendWeightSum.toFixed(2)}. Click "Normalize to 1.00" before synthesizing.`,
      });
      return;
    }

    const effectiveVoiceId =
      customBlendEnabled && engine === "ENGINE_A"
        ? (blendComponents[0]?.voiceId ?? selectedVoice?.slug ?? "am_adam")
        : (selectedVoice?.slug ?? selectedVoiceSlug);

    if (!effectiveVoiceId) {
      setStatusBanner({
        tone: "error",
        title: "Voice selection required",
      });
      return;
    }

    const effectiveBlendSpec =
      customBlendEnabled && engine === "ENGINE_A"
        ? blendComponents.map((c) => ({
            voiceId: c.voiceId,
            weight: Number(c.weight.toFixed(3)),
          }))
        : undefined;

    const fingerprint = JSON.stringify({
      projectId: selectedProjectId || undefined,
      voiceId: effectiveVoiceId,
      modelVersionId: activeModel.id,
      text: trimmed,
      language,
      speed,
      format,
      blendSpec: effectiveBlendSpec,
    });

    if (!idempotencyRef.current || idempotencyRef.current.fingerprint !== fingerprint) {
      idempotencyRef.current = {
        fingerprint,
        key: createIdempotencyKey(),
      };
    }

    setSubmitting(true);
    setStatusBanner(null);

    try {
      const created = await api.createGeneration({
        projectId: selectedProjectId || undefined,
        voiceId: effectiveVoiceId,
        modelVersionId: activeModel.id,
        text: trimmed,
        language,
        speed,
        format,
        blendSpec: effectiveBlendSpec,
        idempotencyKey: idempotencyRef.current.key,
      });

      setActiveGeneration(created);
      setRecentGenerations((prev) => [
        created,
        ...prev.filter((item) => item.id !== created.id),
      ]);
      // Rotate key after a job is accepted/completed so subsequent deliberate re-renders create new jobs
      if (created.status === "COMPLETED") {
        idempotencyRef.current = null;
      } else {
        idempotencyRef.current = null;
      }

      void refreshSession();
      setStatusBanner({
        tone: "info",
        title: `Synthesis ${created.status}`,
        message:
          created.status === "COMPLETED"
            ? "Audio ready in WaveformPlayer below."
            : "Polling worker queue for 24 kHz audio completion...",
      });
    } catch (err) {
      if (err instanceof VaaniApiError) {
        setStatusBanner({
          tone: "error",
          title: err.code === "QUOTA_EXCEEDED" ? "Character Quota Exceeded" : "Synthesis Request Rejected",
          message: err.message,
        });
      } else {
        setStatusBanner({
          tone: "error",
          title: "Could not dispatch synthesis job",
          message: "Verify API (:4100) and Worker services are running.",
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelActive = async () => {
    if (!activeGeneration) return;
    try {
      const updated = await api.cancelGeneration(activeGeneration.id);
      setActiveGeneration(updated);
      setRecentGenerations((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      void refreshSession();
      setStatusBanner({
        tone: "info",
        title: "Generation cancelled",
        message: "Reserved characters refunded to your quota balance.",
      });
    } catch (err) {
      setStatusBanner({
        tone: "error",
        title: "Failed to cancel generation",
        message: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const dockGenerationToTransport = (gen: GenerationDto) => {
    const v = voices.find((item) => item.id === gen.voiceId || item.slug === gen.voiceId);
    const m = models.find(
      (item) => item.id === gen.modelVersionId || item.slug === gen.modelVersionId,
    );
    const ext = gen.format === "wav" ? "wav" : "mp3";
    transport.playTrack({
      id: gen.id,
      title: v ? `${v.name} · Studio Render` : `Generation ${gen.id.slice(0, 8)}`,
      subtitle: gen.text.slice(0, 64),
      src: getGenerationAudioUrl(gen.id),
      peaks: gen.waveformPeaks ?? [],
      durationMs: gen.durationMs,
      voiceLabel: v?.slug ?? gen.voiceId,
      engine: m?.engineType ?? v?.engine,
      language: gen.language,
      downloadUrl: getGenerationAudioUrl(gen.id, true),
      downloadFilename: `vaani-${gen.id}.${ext}`,
    });
  };

  const applySpeakerToStudio = (speaker: {
    voiceId: string;
    engine?: EngineType;
    language: string;
    speed: number;
  }) => {
    const match = voices.find(
      (v) => v.slug === speaker.voiceId || v.id === speaker.voiceId,
    );
    const targetEngine = match?.engine ?? speaker.engine ?? "ENGINE_A";
    setEngine(targetEngine);
    setSelectedVoiceSlug(match?.slug ?? speaker.voiceId);
    setLanguage(speaker.language);
    setSpeed(speaker.speed);
    setCustomBlendEnabled(false);

    const model = models.find(
      (m) => m.engineType === targetEngine && m.status === "DEPLOYED",
    );
    if (model) setSelectedModelId(model.id);
  };

  const insertSpeakerCue = (speakerName: string) => {
    const cue = `[${speakerName}]: `;
    setText((prev) => {
      const trimmedEnd = prev.trimEnd();
      return trimmedEnd ? `${trimmedEnd}\n${cue}` : cue;
    });
    scriptTextareaRef.current?.focus();
  };

  const previewSpeakerVoice = async (
    speakerName: string,
    speakerVoiceId: string,
    speakerLang: string,
    speakerSpeed: number,
  ) => {
    const match = voices.find(
      (v) => v.slug === speakerVoiceId || v.id === speakerVoiceId,
    );
    const slug = match?.slug ?? speakerVoiceId;
    setPreviewingSpeaker(speakerName);
    setStatusBanner(null);

    try {
      const sampleText = `${speakerName}: ${getSampleTextForLanguage(speakerLang)}`.slice(0, 160);
      if (PUBLIC_AUDITION_VOICE_SLUGS.has(slug)) {
        const res = await api.createPublicAudition({
          text: sampleText,
          voiceId: slug,
          language: speakerLang,
          speed: speakerSpeed,
          format: "mp3",
        });
        setSpeakerPreviewClip({
          speaker: speakerName,
          src: res.audioUrl,
          peaks: res.waveformPeaks,
          durationMs: res.durationMs,
          language: speakerLang,
          engine: match?.engine ?? "ENGINE_A",
        });
      } else {
        // Fallback: load speaker into Studio & synthesize via authenticated generation if model available
        const targetEngine = match?.engine ?? "ENGINE_A";
        const model = models.find(
          (m) => m.engineType === targetEngine && m.status === "DEPLOYED",
        );
        if (!model) {
          throw new Error(`No deployed ${targetEngine} model available for preview.`);
        }
        const gen = await api.createGeneration({
          projectId: selectedProjectId || undefined,
          voiceId: slug,
          modelVersionId: model.id,
          text: sampleText,
          language: speakerLang,
          speed: speakerSpeed,
          format: "mp3",
          idempotencyKey: createIdempotencyKey(),
        });
        setActiveGeneration(gen);
        setRecentGenerations((prev) => [gen, ...prev]);
        setStatusBanner({
          tone: "info",
          title: `Queued speaker preview for ${speakerName}`,
          message: `Synthesizing ${slug} (${speakerLang.toUpperCase()}).`,
        });
      }
    } catch (err) {
      setStatusBanner({
        tone: "warning",
        title: `Preview unavailable for ${speakerName}`,
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setPreviewingSpeaker(null);
    }
  };

  const handleSaveProjectScript = async () => {
    if (!selectedProject) return;
    setSavingScript(true);
    try {
      const updated = await api.updateProject(selectedProject.id, {
        scriptText: text,
      });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setStatusBanner({
        tone: "success",
        title: "Script saved to project",
      });
    } catch (err) {
      setStatusBanner({
        tone: "error",
        title: "Failed to save project script",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingScript(false);
    }
  };

  const handleSaveStudioCast = async () => {
    if (!selectedProject) return;
    setSavingCast(true);
    try {
      if (activeCastId) {
        const updatedCast = await api.updateCast(activeCastId, {
          narratorConfig: castNarrator,
          characters: castCharacters,
        });
        setProjectCasts((prev) =>
          prev.map((c) => (c.id === updatedCast.id ? updatedCast : c)),
        );
      } else {
        const created = await api.createProjectCast(selectedProject.id, {
          name: `${selectedProject.name.slice(0, 40)} Studio Cast`,
          narratorConfig: castNarrator,
          characters: castCharacters,
        });
        setProjectCasts([created]);
        setActiveCastId(created.id);
      }

      const updatedProject = await api.updateProject(selectedProject.id, {
        castConfig: {
          narrator: castNarrator,
          characters: castCharacters,
        },
      });
      setProjects((prev) =>
        prev.map((p) => (p.id === updatedProject.id ? updatedProject : p)),
      );
      setStatusBanner({
        tone: "success",
        title: "Cast configuration saved",
      });
    } catch (err) {
      setStatusBanner({
        tone: "error",
        title: "Could not save cast",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingCast(false);
    }
  };

  const handleAddCastCharacter = () => {
    const trimmed = newCharName.trim();
    if (!trimmed) return;
    const match = voices.find((v) => v.slug === newCharVoice || v.id === newCharVoice);
    setCastCharacters((prev) => [
      ...prev,
      {
        name: trimmed,
        voiceId: match?.slug ?? newCharVoice,
        engine: match?.engine ?? "ENGINE_A",
        language: match?.language ?? "en-us",
        speed: 1.0,
      },
    ]);
    setNewCharName("");
  };

  const remainingChars = usage?.remainingChars ?? 0;
  const charCount = text.trim().length;
  const postRenderChars = remainingChars - charCount;
  const overQuota = usage !== null && charCount > remainingChars;
  const estDurationSec = charCount > 0 ? Math.max(0.5, charCount / (14 * speed)) : 0;

  const activeBlendPreview =
    customBlendEnabled && engine === "ENGINE_A"
      ? blendComponents
      : Array.isArray(selectedVoice?.blendSpec) && selectedVoice.blendSpec.length > 0
        ? selectedVoice.blendSpec
        : null;

  return (
    <div className="vaani-studio-root">
      <SectionHeader
        as="h1"
        index="STUDIO / WORKSPACE"
        title="Speech Synthesis & Cast Workspace"
        subtitle="Multi-cast script editor, Engine A / Engine B synthesis, and Kokoro voice blending."
        mark="acoustic-aperture"
        markTone="red"
        actions={
          <>
            <StatusStamp status={engine} />
            {activeGeneration ? (
              <StatusStamp status={activeGeneration.status} />
            ) : null}
          </>
        }
      />

      {catalogError ? (
        <ToastBanner
          tone="error"
          title="Studio Catalog Unavailable"
          message={catalogError}
          action={{ label: "Retry", onClick: () => void loadStudioData() }}
        />
      ) : null}

      {statusBanner ? (
        <ToastBanner
          tone={statusBanner.tone}
          title={statusBanner.title}
          message={statusBanner.message}
          onDismiss={() => setStatusBanner(null)}
        />
      ) : null}

      <div className="vaani-studio-grid">
        {/* Left Primary Column: Instrument Controls + Script Editor + Render Output */}
        <div className="vaani-studio-stack">
          <Panel
            surface="surface"
            border="ink"
            topBarTone={engine === "ENGINE_B" ? "blue" : "red"}
            indexTag="SYNTHESIS INSTRUMENT"
            padding="md"
          >
            <div className="vaani-studio-stack">
              {/* Engine Selector */}
              <div>
                <span
                  className="vaani-field__label"
                  style={{ display: "block", marginBottom: "0.375rem" }}
                >
                  Acoustic Synthesis Engine
                </span>
                <div
                  className="vaani-studio-segmented"
                  role="group"
                  aria-label="Synthesis engine selector"
                >
                  <button
                    type="button"
                    className="vaani-studio-segmented__btn"
                    aria-pressed={engine === "ENGINE_A"}
                    onClick={() => handleEngineSwitch("ENGINE_A")}
                  >
                    Engine A · kokoro-82m-v1.0
                  </button>
                  <button
                    type="button"
                    className="vaani-studio-segmented__btn"
                    aria-pressed={engine === "ENGINE_B"}
                    disabled={!hasEngineBModels && !catalogLoading}
                    onClick={() => handleEngineSwitch("ENGINE_B")}
                  >
                    Engine B · Fine-Tuned
                  </button>
                </div>
              </div>

              {engine === "ENGINE_B" && engineModels.length > 0 ? (
                <Select
                  label="Deployed Engine B Checkpoint"
                  value={activeModel?.id ?? ""}
                  onChange={(e) => setSelectedModelId(e.target.value)}
                  options={engineModels.map((m) => ({
                    value: m.id,
                    label: `${m.displayName} (${m.slug} v${m.version} · ${m.supportedLanguages.join(", ").toUpperCase()})`,
                  }))}
                />
              ) : null}

              {/* Language Filter Pills */}
              <div>
                <span
                  className="vaani-field__label"
                  style={{ display: "block", marginBottom: "0.375rem" }}
                >
                  Language Filter (9 Languages)
                </span>
                <div
                  className="vaani-studio-lang-pills"
                  role="group"
                  aria-label="Filter voices by language"
                >
                  <button
                    type="button"
                    className="vaani-studio-pill"
                    aria-pressed={languageFilter === "ALL"}
                    onClick={() => handleLanguageFilterSelect("ALL")}
                  >
                    ALL ({voices.filter((v) => v.engine === engine).length})
                  </button>
                  {MATRIX_LANGUAGES.map((lang) => (
                    <button
                      key={lang.code}
                      type="button"
                      className="vaani-studio-pill"
                      aria-pressed={languageFilter === lang.code}
                      onClick={() => handleLanguageFilterSelect(lang.code)}
                    >
                      {lang.code.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              {/* Voice + Target Language Row */}
              <div className="vaani-studio-controls-row">
                <Select
                  label="Speaker Voice"
                  value={selectedVoice?.slug ?? ""}
                  disabled={customBlendEnabled && engine === "ENGINE_A"}
                  onChange={(e) => handleSelectVoice(e.target.value)}
                  options={engineVoices.map((v) => ({
                    value: v.slug,
                    label: `${v.name} (${v.slug} · ${v.language.toUpperCase()}${v.blendSpec ? " · BLEND" : ""})`,
                  }))}
                />

                <Select
                  label="Synthesis Language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  options={MATRIX_LANGUAGES.map((l) => ({
                    value: l.code,
                    label: l.label,
                  }))}
                />
              </div>

              {/* Selected Voice Spec & Blend Recipe Visualization */}
              {selectedVoice ? (
                <div className="vaani-voice-summary-box">
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                      <strong className="vaani-font-display">
                        {customBlendEnabled && engine === "ENGINE_A"
                          ? "Custom Blend Recipe"
                          : selectedVoice.displayName}
                      </strong>
                      <StatusStamp status={selectedVoice.language} showFullLanguage />
                      <Badge tone="neutral" variant="outline">
                        {selectedVoice.gender}
                      </Badge>
                      <Badge tone="neutral" variant="tinted">
                        {selectedVoice.style}
                      </Badge>
                    </div>

                    {engine === "ENGINE_A" ? (
                      <Button
                        variant={customBlendEnabled ? "ochre" : "outline"}
                        size="sm"
                        onClick={() => {
                          if (!customBlendEnabled && Array.isArray(selectedVoice.blendSpec) && selectedVoice.blendSpec.length >= 2) {
                            setBlendComponents(
                              selectedVoice.blendSpec.map((b) => ({
                                voiceId: b.voiceId,
                                weight: b.weight,
                              })),
                            );
                          }
                          setCustomBlendEnabled((prev) => !prev);
                        }}
                      >
                        {customBlendEnabled ? "Close Custom Blend" : "Custom Blend Builder"}
                      </Button>
                    ) : null}
                  </div>

                  {activeBlendPreview && activeBlendPreview.length > 0 ? (
                    <>
                      <div className="vaani-blend-bar" aria-label="Voice blend weights">
                        {activeBlendPreview.map((comp, idx) => (
                          <div
                            key={`${comp.voiceId}-${idx}`}
                            style={{
                              width: `${Math.max(5, Math.round(comp.weight * 100))}%`,
                              backgroundColor: BLEND_COLORS[idx % BLEND_COLORS.length],
                            }}
                            title={`${comp.voiceId}: ${Math.round(comp.weight * 100)}%`}
                          />
                        ))}
                      </div>
                      <span
                        className="vaani-font-mono"
                        style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                      >
                        BLEND: {activeBlendPreview.map((c) => `${Math.round(c.weight * 100)}% ${c.voiceId}`).join(" + ")}
                      </span>
                    </>
                  ) : null}
                </div>
              ) : null}

              {/* Custom Blend Builder */}
              <AnimatePresence initial={false}>
                {customBlendEnabled && engine === "ENGINE_A" ? (
                  <motion.div
                    key="custom-blend-builder"
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    className="vaani-blend-builder"
                    aria-label="Custom voice blend builder"
                  >
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                    }}
                  >
                    <span className="vaani-field__label">
                      Custom Kokoro Blend ({blendComponents.length} / 6 Voices)
                    </span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          loadBlendIntoBuilder([
                            { voiceId: "am_adam", weight: 0.6 },
                            { voiceId: "am_michael", weight: 0.4 },
                          ])
                        }
                      >
                        60/40 Adam+Michael
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          loadBlendIntoBuilder([
                            { voiceId: "am_adam", weight: 0.65 },
                            { voiceId: "am_puck", weight: 0.35 },
                          ])
                        }
                      >
                        65/35 Adam+Puck
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={normalizeBlendWeights}
                      >
                        Normalize to 1.00
                      </Button>
                    </div>
                  </div>

                  {blendComponents.map((comp, idx) => (
                    <div key={idx} className="vaani-blend-row">
                      <Select
                        label={`Voice #${idx + 1}`}
                        value={comp.voiceId}
                        onChange={(e) =>
                          setBlendComponents((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, voiceId: e.target.value } : item,
                            ),
                          )
                        }
                        options={baseEngineAVoices.map((v) => ({
                          value: v.slug,
                          label: `${v.name} (${v.slug} · ${v.language.toUpperCase()})`,
                        }))}
                      />
                      <RangeSlider
                        label="Weight"
                        min={0.05}
                        max={0.95}
                        step={0.05}
                        value={comp.weight}
                        formatValue={(val) => `${Math.round(val * 100)}%`}
                        onChange={(val) =>
                          setBlendComponents((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, weight: val } : item,
                            ),
                          )
                        }
                      />
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={blendComponents.length <= 2}
                        onClick={() =>
                          setBlendComponents((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))}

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
                      className="vaani-font-mono vaani-tabular"
                      style={{
                        fontSize: "0.75rem",
                        color: blendSumValid
                          ? "var(--vaani-green-text)"
                          : "var(--vaani-red-text)",
                        fontWeight: 700,
                      }}
                    >
                      Weight Sum: {blendWeightSum.toFixed(2)} {blendSumValid ? "(VALID)" : "(MUST EQUAL ~1.00)"}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={blendComponents.length >= 6}
                      onClick={() => {
                        const used = new Set(blendComponents.map((c) => c.voiceId));
                        const nextVoice =
                          baseEngineAVoices.find((v) => !used.has(v.slug))?.slug ??
                          "af_heart";
                        setBlendComponents((prev) => [
                          ...prev,
                          { voiceId: nextVoice, weight: 0.2 },
                        ]);
                      }}
                    >
                      Add Voice +
                    </Button>
                  </div>
                </motion.div>
                ) : null}
              </AnimatePresence>

              {/* Speed Hardware Fader + Format Toggle */}
              <div className="vaani-studio-controls-row">
                <RangeSlider
                  label="Playback & Synthesis Speed"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  ticks={[0.5, 0.75, 1.0, 1.25, 1.5, 2.0]}
                  value={speed}
                  tone={engine === "ENGINE_B" ? "blue" : "red"}
                  onChange={setSpeed}
                />

                <div>
                  <span
                    className="vaani-field__label"
                    style={{ display: "block", marginBottom: "0.375rem" }}
                  >
                    Output Audio Format (24 kHz)
                  </span>
                  <div
                    className="vaani-studio-segmented"
                    role="group"
                    aria-label="Output audio format"
                  >
                    <button
                      type="button"
                      className="vaani-studio-segmented__btn"
                      aria-pressed={format === "mp3"}
                      onClick={() => setFormat("mp3")}
                    >
                      MP3 (192 kbps)
                    </button>
                    <button
                      type="button"
                      className="vaani-studio-segmented__btn"
                      aria-pressed={format === "wav"}
                      onClick={() => setFormat("wav")}
                    >
                      WAV (PCM 16-bit)
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </Panel>

          {/* Project Attachment & Script Editor */}
          <Panel
            surface="surface"
            border="ink"
            topBarTone="ink"
            indexTag="SCRIPT EDITOR"
            padding="md"
          >
            <div className="vaani-studio-stack">
              <div className="vaani-studio-controls-row">
                <Select
                  label="Attach Project Workspace"
                  value={selectedProjectId}
                  onChange={(e) => handleProjectSelect(e.target.value)}
                >
                  <option value="">Standalone Synthesis (No Project)</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>

                <div style={{ display: "flex", alignItems: "flex-end", gap: "0.5rem", flexWrap: "wrap" }}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setText(getSampleTextForLanguage(language))}
                  >
                    Insert {language.toUpperCase()} Sample
                  </Button>
                  {selectedProject ? (
                    <Button
                      variant="outline"
                      size="sm"
                      loading={savingScript}
                      onClick={() => void handleSaveProjectScript()}
                    >
                      Save Script to Project
                    </Button>
                  ) : null}
                </div>
              </div>

              <Textarea
                ref={scriptTextareaRef}
                label="Speech Script"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={5000}
                showCount
                rows={6}
                placeholder="Enter speech text or insert character cue lines from the Cast Studio panel..."
              />

              {/* Live Character & Quota Impact Estimator */}
              <div className="vaani-quota-estimator" data-testid="quota-impact-estimator">
                <div className="vaani-quota-stat">
                  <span className="vaani-quota-stat__label">Script Cost</span>
                  <span className="vaani-quota-stat__val">
                    {charCount.toLocaleString("en-US")} chars
                  </span>
                </div>
                <div className="vaani-quota-stat">
                  <span className="vaani-quota-stat__label">Est. Duration</span>
                  <span className="vaani-quota-stat__val">
                    ~{estDurationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="vaani-quota-stat">
                  <span className="vaani-quota-stat__label">Remaining Quota</span>
                  <span className="vaani-quota-stat__val">
                    {remainingChars.toLocaleString("en-US")}
                  </span>
                </div>
                <div className="vaani-quota-stat">
                  <span className="vaani-quota-stat__label">After Render</span>
                  <span
                    className="vaani-quota-stat__val"
                    style={{
                      color: overQuota
                        ? "var(--vaani-red-text)"
                        : "var(--vaani-green-text)",
                    }}
                  >
                    {postRenderChars.toLocaleString("en-US")}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.75rem",
                }}
              >
                <span
                  className="vaani-font-mono"
                  style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                >
                  Idempotent POST /api/generations · {activeModel?.slug ?? engine}
                </span>

                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  {activeGeneration &&
                  (activeGeneration.status === "QUEUED" ||
                    activeGeneration.status === "PROCESSING") ? (
                    <Button
                      variant="outline"
                      size="md"
                      onClick={() => void handleCancelActive()}
                    >
                      Cancel Job
                    </Button>
                  ) : null}
                  <Button
                    variant={engine === "ENGINE_B" ? "cobalt" : "primary-red"}
                    size="lg"
                    loading={submitting}
                    loadingLabel="Dispatching..."
                    disabled={charCount === 0 || overQuota}
                    onClick={() => void handleGenerateAudio()}
                  >
                    GENERATE AUDIO ↗
                  </Button>
                </div>
              </div>
            </div>
          </Panel>

          {/* Active Render Output & WaveformPlayer */}
          <AnimatePresence initial={false}>
            {activeGeneration ? (
              <motion.div
                key={activeGeneration.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                <Panel
                  surface="surface"
                  border="ink"
                  topBarTone={
                    activeGeneration.status === "COMPLETED"
                      ? "green"
                      : activeGeneration.status === "FAILED"
                        ? "red"
                        : "yellow"
                  }
                  indexTag="RENDER OUTPUT"
                  padding="md"
                >
                  <div className="vaani-studio-stack">
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.625rem",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        <StatusStamp status={activeGeneration.status} />
                        <StatusStamp status={engine} />
                        <StatusStamp status={activeGeneration.language} />
                        <Badge tone="neutral" variant="outline">
                          {activeGeneration.format.toUpperCase()}
                        </Badge>
                      </div>

                      {activeGeneration.status === "COMPLETED" ? (
                        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                          <Button
                            variant="primary-ink"
                            size="sm"
                            onClick={() => dockGenerationToTransport(activeGeneration)}
                          >
                            Dock to Transport Bar
                          </Button>
                          <a
                            href={getGenerationAudioUrl(activeGeneration.id, true)}
                            download={`vaani-${activeGeneration.id}.${activeGeneration.format}`}
                            className="vaani-btn vaani-btn--outline vaani-btn--sm"
                          >
                            Download {activeGeneration.format.toUpperCase()}
                          </a>
                        </div>
                      ) : null}
                    </div>

                    {activeGeneration.status === "COMPLETED" ? (
                      <WaveformPlayer
                        src={getGenerationAudioUrl(activeGeneration.id)}
                        peaks={activeGeneration.waveformPeaks ?? []}
                        durationMs={activeGeneration.durationMs}
                        title={
                          selectedVoice
                            ? `${selectedVoice.name} · Synthesis Render`
                            : "Synthesis Render"
                        }
                        subtitle={`${activeModel?.displayName ?? engine} · ${activeGeneration.speed.toFixed(2)}x`}
                        voiceLabel={selectedVoice?.slug ?? activeGeneration.voiceId}
                        engine={engine}
                        language={activeGeneration.language}
                        downloadUrl={getGenerationAudioUrl(activeGeneration.id, true)}
                        downloadFilename={`vaani-${activeGeneration.id}.${activeGeneration.format}`}
                      />
                    ) : activeGeneration.status === "FAILED" ||
                      activeGeneration.status === "CANCELLED" ? (
                      <ToastBanner
                        tone={activeGeneration.status === "CANCELLED" ? "info" : "error"}
                        title={
                          activeGeneration.status === "CANCELLED"
                            ? "Job Cancelled"
                            : "Synthesis Failed"
                        }
                        message={
                          activeGeneration.errorMessage ??
                          "Synthesis did not complete."
                        }
                      />
                    ) : (
                      <div
                        style={{
                          padding: "1rem",
                          border: "1px dashed var(--vaani-ink)",
                          backgroundColor: "var(--vaani-paper)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.5rem",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                          <StatusStamp status={activeGeneration.status === "QUEUED" ? "QUEUED" : "VERIFIED"} label="QUEUED" />
                          <span className="vaani-font-mono">→</span>
                          <StatusStamp status={activeGeneration.status === "PROCESSING" ? "PROCESSING" : "DRAFT"} label="PROCESSING" />
                          <span className="vaani-font-mono">→</span>
                          <StatusStamp status="DRAFT" label="COMPLETED" />
                        </div>
                        <span className="vaani-font-mono" style={{ fontSize: "0.75rem" }}>
                          Job {activeGeneration.id} is {activeGeneration.status}. Polling GET /api/generations/:id...
                        </span>
                      </div>
                    )}
                  </div>
                </Panel>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>

        {/* Right Secondary Column: Multi-Speaker Cast Studio & Recent Session Strip */}
        <div className="vaani-studio-stack">
          <Panel
            surface="surface"
            border="ink"
            topBarTone="yellow"
            indexTag="CAST STUDIO"
            padding="md"
          >
            <div className="vaani-studio-stack">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <h2
                    className="vaani-font-display"
                    style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
                  >
                    Multi-Speaker Cast Studio
                  </h2>
                  <p
                    style={{
                      margin: "0.25rem 0 0",
                      fontSize: "0.8125rem",
                      color: "var(--vaani-ink-muted)",
                    }}
                  >
                    {selectedProject
                      ? `Synced with ${selectedProject.name}`
                      : "Session cast roster — attach a project to persist."}
                  </p>
                </div>

                {selectedProject ? (
                  <Button
                    variant="ochre"
                    size="sm"
                    loading={savingCast}
                    onClick={() => void handleSaveStudioCast()}
                  >
                    Save Cast
                  </Button>
                ) : (
                  <Link to="/projects">
                    <Button variant="outline" size="sm">
                      Manage Projects ↗
                    </Button>
                  </Link>
                )}
              </div>

              {projectCasts.length > 1 ? (
                <Select
                  label="Active Cast Profile"
                  value={activeCastId}
                  onChange={(e) => {
                    const found = projectCasts.find((c) => c.id === e.target.value);
                    if (!found) return;
                    setActiveCastId(found.id);
                    const rawN =
                      found.narratorConfig && typeof found.narratorConfig === "object"
                        ? (found.narratorConfig as Record<string, unknown>)
                        : {};
                    setCastNarrator({
                      voiceId:
                        typeof rawN.voiceId === "string"
                          ? rawN.voiceId
                          : castNarrator.voiceId,
                      modelSlug:
                        typeof rawN.modelSlug === "string"
                          ? rawN.modelSlug
                          : castNarrator.modelSlug,
                      language:
                        typeof rawN.language === "string"
                          ? rawN.language
                          : castNarrator.language,
                      speed:
                        typeof rawN.speed === "number"
                          ? rawN.speed
                          : castNarrator.speed,
                    });
                    if (Array.isArray(found.characters)) {
                      setCastCharacters(parseCastCharacters(found.characters));
                    }
                  }}
                  options={projectCasts.map((c) => ({
                    value: c.id,
                    label: c.name,
                  }))}
                />
              ) : null}

              {/* Lead Narrator Card */}
              <div className="vaani-cast-speaker">
                <div className="vaani-cast-speaker__head">
                  <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                    <Badge tone="yellow" variant="solid">
                      NARRATOR
                    </Badge>
                    <strong style={{ fontSize: "0.875rem" }}>{castNarrator.voiceId}</strong>
                    <StatusStamp status={castNarrator.language} />
                  </div>
                  <span className="vaani-font-mono" style={{ fontSize: "0.6875rem" }}>
                    {castNarrator.speed.toFixed(2)}x
                  </span>
                </div>

                <Select
                  label="Narrator Voice"
                  value={castNarrator.voiceId}
                  onChange={(e) => {
                    const m = voices.find((v) => v.slug === e.target.value);
                    setCastNarrator((prev) => ({
                      ...prev,
                      voiceId: e.target.value,
                      language: m?.language ?? prev.language,
                    }));
                  }}
                  options={voices.map((v) => ({
                    value: v.slug,
                    label: `${v.name} (${v.slug})`,
                  }))}
                />

                <div className="vaani-cast-speaker__actions">
                  <Button
                    variant="primary-ink"
                    size="sm"
                    onClick={() =>
                      applySpeakerToStudio({
                        voiceId: castNarrator.voiceId,
                        language: castNarrator.language,
                        speed: castNarrator.speed,
                      })
                    }
                  >
                    Apply Voice
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => insertSpeakerCue("Narrator")}
                  >
                    Insert Cue
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    loading={previewingSpeaker === "Narrator"}
                    onClick={() =>
                      void previewSpeakerVoice(
                        "Narrator",
                        castNarrator.voiceId,
                        castNarrator.language,
                        castNarrator.speed,
                      )
                    }
                  >
                    Preview ▸
                  </Button>
                </div>
              </div>

              {/* Character Roster */}
              {castCharacters.map((char, idx) => (
                <div key={`${char.name}-${idx}`} className="vaani-cast-speaker">
                  <div className="vaani-cast-speaker__head">
                    <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                      <strong className="vaani-font-display" style={{ fontSize: "0.875rem" }}>
                        {char.name}
                      </strong>
                      <StatusStamp status={char.engine} />
                      <StatusStamp status={char.language} />
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setCastCharacters((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </Button>
                  </div>

                  <span
                    className="vaani-font-mono"
                    style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                  >
                    {char.voiceId} · {char.speed.toFixed(2)}x
                    {char.styleNote ? ` · ${char.styleNote}` : ""}
                  </span>

                  <div className="vaani-cast-speaker__actions">
                    <Button
                      variant="primary-ink"
                      size="sm"
                      onClick={() => applySpeakerToStudio(char)}
                    >
                      Apply Voice
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => insertSpeakerCue(char.name)}
                    >
                      Insert Cue
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      loading={previewingSpeaker === char.name}
                      onClick={() =>
                        void previewSpeakerVoice(
                          char.name,
                          char.voiceId,
                          char.language,
                          char.speed,
                        )
                      }
                    >
                      Preview ▸
                    </Button>
                  </div>
                </div>
              ))}

              {/* Quick Add Cast Member */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) auto",
                  gap: "0.5rem",
                  alignItems: "end",
                  paddingTop: "0.5rem",
                  borderTop: "1px solid var(--vaani-rule)",
                }}
              >
                <Input
                  label="New Speaker"
                  placeholder="Character name..."
                  value={newCharName}
                  onChange={(e) => setNewCharName(e.target.value)}
                />
                <Select
                  label="Voice"
                  value={newCharVoice}
                  onChange={(e) => setNewCharVoice(e.target.value)}
                  options={voices.map((v) => ({
                    value: v.slug,
                    label: `${v.name} (${v.slug})`,
                  }))}
                />
                <Button
                  variant="outline"
                  size="md"
                  disabled={!newCharName.trim()}
                  onClick={handleAddCastCharacter}
                >
                  Add +
                </Button>
              </div>

              <AnimatePresence initial={false}>
                {speakerPreviewClip ? (
                  <motion.div
                    key={speakerPreviewClip.speaker + speakerPreviewClip.src}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <WaveformPlayer
                      compact
                      src={speakerPreviewClip.src}
                      peaks={speakerPreviewClip.peaks}
                      durationMs={speakerPreviewClip.durationMs}
                      title={`${speakerPreviewClip.speaker} · Audition`}
                      engine={speakerPreviewClip.engine}
                      language={speakerPreviewClip.language}
                    />
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          </Panel>

          {/* Recent Session Generations Strip */}
          <Panel
            surface="surface"
            border="ink"
            topBarTone="blue"
            indexTag="RECENT RENDERS"
            padding="md"
          >
            <div className="vaani-studio-stack">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                <h2
                  className="vaani-font-display"
                  style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}
                >
                  Recent Session Generations
                </h2>
                <Link to="/history">
                  <Button variant="outline" size="sm">
                    Full History ↗
                  </Button>
                </Link>
              </div>

              {recentGenerations.length === 0 ? (
                <EmptyState
                  title="No renders yet"
                  description="Your synthesized clips will appear here for instant replay or docking."
                  mark="solid-bar"
                  markTone="blue"
                />
              ) : (
                <div className="vaani-session-strip">
                  {recentGenerations.slice(0, 6).map((gen) => {
                    const v = voices.find(
                      (item) => item.id === gen.voiceId || item.slug === gen.voiceId,
                    );
                    return (
                      <div key={gen.id} className="vaani-session-row">
                        <div className="vaani-session-row__head">
                          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                            <StatusStamp status={gen.status} />
                            <StatusStamp status={gen.language} />
                            <span className="vaani-font-mono" style={{ fontSize: "0.6875rem" }}>
                              {v?.slug ?? gen.voiceId}
                            </span>
                          </div>
                          <span className="vaani-font-mono vaani-tabular" style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}>
                            {gen.durationMs ? formatTimecode(gen.durationMs / 1000) : gen.format.toUpperCase()}
                          </span>
                        </div>
                        <p
                          style={{
                            margin: 0,
                            fontSize: "0.8125rem",
                            color: "var(--vaani-ink-muted)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {gen.text}
                        </p>
                        <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setActiveGeneration(gen)}
                          >
                            Load in Player
                          </Button>
                          {gen.status === "COMPLETED" ? (
                            <Button
                              variant="primary-ink"
                              size="sm"
                              onClick={() => dockGenerationToTransport(gen)}
                            >
                              Dock
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

export function StudioPage() {
  const location = useLocation();
  if (location.pathname.startsWith("/projects")) {
    const projectId =
      location.pathname.replace(/^\/projects\/?/, "").split("/")[0] || undefined;
    return <HistoryPage initialTab="projects" initialProjectId={projectId} />;
  }
  return <StudioSynthesisWorkspace />;
}
