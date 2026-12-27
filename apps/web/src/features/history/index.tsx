import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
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
  Tabs,
  ToastBanner,
  WaveformPlayer,
  formatTimecode,
  useAudioTransport,
} from "@vaani/ui";
import { useAuth } from "../../context/AuthContext";
import {
  api,
  getGenerationAudioUrl,
  type GenerationDto,
  type GenerationStatus,
  type ModelVersionDto,
  type ProjectDto,
  type VoiceDto,
} from "../../lib/api";
import { ProjectsWorkspace } from "./ProjectsWorkspace";
import "./history.css";

export interface HistoryPageProps {
  initialTab?: "history" | "projects";
  initialProjectId?: string;
}

const STATUS_FILTERS: readonly { id: "ALL" | GenerationStatus; label: string }[] = [
  { id: "ALL", label: "ALL" },
  { id: "COMPLETED", label: "COMPLETED" },
  { id: "QUEUED", label: "QUEUED" },
  { id: "PROCESSING", label: "PROCESSING" },
  { id: "FAILED", label: "FAILED" },
  { id: "CANCELLED", label: "CANCELLED" },
];

export function HistoryPage({ initialTab, initialProjectId }: HistoryPageProps = {}) {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { refreshSession } = useAuth();
  const transport = useAudioTransport();

  const resolvedDefaultTab = useMemo<"history" | "projects">(() => {
    if (initialTab) return initialTab;
    if (
      location.pathname.startsWith("/projects") ||
      searchParams.get("tab") === "projects"
    ) {
      return "projects";
    }
    return "history";
  }, [initialTab, location.pathname, searchParams]);

  const [activeTab, setActiveTab] = useState<"history" | "projects">(resolvedDefaultTab);

  useEffect(() => {
    setActiveTab(resolvedDefaultTab);
  }, [resolvedDefaultTab]);

  // Shared reference datasets
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [voices, setVoices] = useState<VoiceDto[]>([]);
  const [models, setModels] = useState<ModelVersionDto[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);

  // History filters & list
  const [generations, setGenerations] = useState<GenerationDto[]>([]);
  const [totalGenerations, setTotalGenerations] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | GenerationStatus>("ALL");
  const [projectFilter, setProjectFilter] = useState<string>("ALL");
  const [modelFilter, setModelFilter] = useState<string>("ALL");

  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const [confirmDeleteGenId, setConfirmDeleteGenId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info" | "warning";
    title: string;
    message?: string;
  } | null>(null);

  const voiceByIdOrSlug = useMemo(() => {
    const map = new Map<string, VoiceDto>();
    for (const v of voices) {
      map.set(v.id, v);
      map.set(v.slug, v);
    }
    return map;
  }, [voices]);

  const modelByIdOrSlug = useMemo(() => {
    const map = new Map<string, ModelVersionDto>();
    for (const m of models) {
      map.set(m.id, m);
      map.set(m.slug, m);
    }
    return map;
  }, [models]);

  const projectById = useMemo(() => {
    const map = new Map<string, ProjectDto>();
    for (const p of projects) {
      map.set(p.id, p);
    }
    return map;
  }, [projects]);

  const fetchMetadata = useCallback(async () => {
    setProjectsLoading(true);
    try {
      const [projRes, voiceRes, modelRes] = await Promise.all([
        api.listProjects(),
        api.listVoices(),
        api.listModels(),
      ]);
      setProjects(projRes.projects);
      setVoices(voiceRes.voices);
      setModels(modelRes.models);
    } catch (err) {
      setBanner({
        tone: "warning",
        title: "Workspace metadata incomplete",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  const fetchGenerations = useCallback(
    async (silent = false) => {
      if (!silent) setHistoryLoading(true);
      try {
        const res = await api.listGenerations({
          limit: 50,
          q: searchText.trim() || undefined,
          status: statusFilter === "ALL" ? undefined : statusFilter,
          projectId: projectFilter === "ALL" ? undefined : projectFilter,
          modelVersionId: modelFilter === "ALL" ? undefined : modelFilter,
        });
        setGenerations(res.generations);
        setTotalGenerations(res.total);
      } catch (err) {
        if (!silent) {
          setBanner({
            tone: "error",
            title: "Could not load generation history",
            message: err instanceof Error ? err.message : undefined,
          });
        }
      } finally {
        if (!silent) setHistoryLoading(false);
      }
    },
    [searchText, statusFilter, projectFilter, modelFilter],
  );

  useEffect(() => {
    void fetchMetadata();
  }, [fetchMetadata]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchGenerations(false);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [fetchGenerations]);

  const hasActiveJobs = useMemo(
    () =>
      generations.some(
        (g) => g.status === "QUEUED" || g.status === "PROCESSING",
      ),
    [generations],
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const timer = window.setInterval(() => {
      void fetchGenerations(true).then(() => refreshSession());
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, fetchGenerations, refreshSession]);

  const handleDockToTransport = (gen: GenerationDto) => {
    const voice = voiceByIdOrSlug.get(gen.voiceId);
    const model = modelByIdOrSlug.get(gen.modelVersionId);
    const ext = gen.format === "wav" ? "wav" : "mp3";
    const audioUrl = getGenerationAudioUrl(gen.id);
    transport.playTrack({
      id: gen.id,
      title: voice ? `${voice.name} · ${gen.format.toUpperCase()}` : `Generation ${gen.id.slice(0, 8)}`,
      subtitle: gen.text.slice(0, 64),
      src: audioUrl,
      peaks: gen.waveformPeaks ?? [],
      durationMs: gen.durationMs,
      voiceLabel: voice?.slug ?? gen.voiceId,
      engine: model?.engineType ?? voice?.engine,
      language: gen.language,
      downloadUrl: getGenerationAudioUrl(gen.id, true),
      downloadFilename: `vaani-${gen.id}.${ext}`,
    });
  };

  const handleCancelJob = async (genId: string) => {
    setBusyActionId(genId);
    setBanner(null);
    try {
      const updated = await api.cancelGeneration(genId);
      setGenerations((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      await refreshSession();
      setBanner({
        tone: "info",
        title: "Generation job cancelled",
        message: "Reserved character quota has been refunded to your ledger.",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Could not cancel job",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteGeneration = async (genId: string) => {
    setBusyActionId(genId);
    setBanner(null);
    try {
      await api.deleteGeneration(genId);
      setGenerations((prev) => prev.filter((item) => item.id !== genId));
      setTotalGenerations((prev) => Math.max(0, prev - 1));
      setConfirmDeleteGenId(null);
      if (expandedPlayerId === genId) setExpandedPlayerId(null);
      await refreshSession();
      setBanner({ tone: "info", title: "Generation removed" });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Could not delete generation",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRegenerate = async (gen: GenerationDto) => {
    setBusyActionId(gen.id);
    setBanner(null);
    try {
      const freshKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `regen-${crypto.randomUUID()}`
          : `regen-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const created = await api.createGeneration({
        projectId: gen.projectId ?? undefined,
        voiceId: gen.voiceId,
        modelVersionId: gen.modelVersionId,
        text: gen.text,
        language: gen.language,
        speed: gen.speed,
        format: gen.format,
        idempotencyKey: freshKey,
      });
      setGenerations((prev) => [created, ...prev]);
      setTotalGenerations((prev) => prev + 1);
      await refreshSession();
      setBanner({
        tone: "success",
        title: "Re-synthesis queued",
        message: "Tracking live job progress below.",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Regeneration failed",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const historyContent = (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      <Panel
        surface="surface"
        border="ink"
        topBarTone="blue"
        indexTag="FILTER MATRIX"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div className="vaani-history-filters">
            <Input
              label="Search Script Text"
              placeholder="Search generations by script phrase..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
            <Select
              label="Project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
            >
              <option value="ALL">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Select
              label="Model"
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value)}
            >
              <option value="ALL">All Models</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} ({m.engineType})
                </option>
              ))}
            </Select>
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
            <div
              className="vaani-history-status-pills"
              role="group"
              aria-label="Filter generations by status"
            >
              {STATUS_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="vaani-history-pill"
                  aria-pressed={statusFilter === item.id}
                  onClick={() => setStatusFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <span
              className="vaani-font-mono vaani-tabular"
              style={{ fontSize: "0.75rem", color: "var(--vaani-ink-muted)" }}
            >
              {generations.length} / {totalGenerations} RENDERS
            </span>
          </div>
        </div>
      </Panel>

      {historyLoading ? (
        <Panel surface="surface" border="ink" padding="lg">
          <p className="vaani-font-mono" style={{ margin: 0, fontSize: "0.8125rem" }}>
            Loading generation archive...
          </p>
        </Panel>
      ) : generations.length === 0 ? (
        <EmptyState
          title="No matching generations found"
          description="Synthesize speech in Studio or adjust your status, search, or project filters."
          mark="solid-bar"
          markTone="blue"
          actions={
            <>
              {(searchText || statusFilter !== "ALL" || projectFilter !== "ALL" || modelFilter !== "ALL") ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setSearchText("");
                    setStatusFilter("ALL");
                    setProjectFilter("ALL");
                    setModelFilter("ALL");
                  }}
                >
                  Reset Filters
                </Button>
              ) : null}
              <Link to="/studio">
                <Button variant="primary-red">Open Studio ↗</Button>
              </Link>
            </>
          }
        />
      ) : (
        <div className="vaani-history-list">
          {generations.map((gen) => {
            const voice = voiceByIdOrSlug.get(gen.voiceId);
            const model = modelByIdOrSlug.get(gen.modelVersionId);
            const project = gen.projectId ? projectById.get(gen.projectId) : undefined;
            const voiceSlug = voice?.slug ?? gen.voiceId;
            const engineType = model?.engineType ?? voice?.engine ?? "ENGINE_A";
            const ext = gen.format === "wav" ? "wav" : "mp3";
            const audioUrl = getGenerationAudioUrl(gen.id);
            const downloadUrl = getGenerationAudioUrl(gen.id, true);
            const isExpanded = expandedPlayerId === gen.id;
            const isBusy = busyActionId === gen.id;

            return (
              <article key={gen.id} className="vaani-history-item">
                <div className="vaani-history-item__top">
                  <div className="vaani-history-item__badges">
                    <StatusStamp status={gen.status} />
                    <StatusStamp status={engineType} />
                    <StatusStamp status={gen.language} />
                    <Badge tone="neutral" variant="outline">
                      {gen.format.toUpperCase()}
                    </Badge>
                    {project ? (
                      <Badge tone="yellow" variant="tinted">
                        {project.name}
                      </Badge>
                    ) : null}
                  </div>

                  <div className="vaani-history-item__meta">
                    <span>{voice ? `${voice.name} (${voice.slug})` : gen.voiceId}</span>
                    <span>{gen.speed.toFixed(2)}x</span>
                    <span>
                      {gen.durationMs ? formatTimecode(gen.durationMs / 1000) : "--:--.--"}
                    </span>
                    <span>{new Date(gen.createdAt).toLocaleString()}</span>
                  </div>
                </div>

                <p className="vaani-history-item__script">{gen.text}</p>

                {gen.errorMessage ? (
                  <ToastBanner
                    tone={gen.status === "CANCELLED" ? "info" : "error"}
                    title={gen.status === "CANCELLED" ? "Job Cancelled" : "Synthesis Error"}
                    message={gen.errorMessage}
                  />
                ) : null}

                <AnimatePresence initial={false}>
                  {isExpanded && gen.status === "COMPLETED" ? (
                    <motion.div
                      key={`player-${gen.id}`}
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    >
                      <WaveformPlayer
                        src={audioUrl}
                        peaks={gen.waveformPeaks ?? []}
                        durationMs={gen.durationMs}
                        title={voice ? `${voice.name} · ${model?.displayName ?? engineType}` : gen.id}
                        subtitle={`${gen.format.toUpperCase()} · ${gen.speed.toFixed(2)}x · ${gen.text.length} chars`}
                        voiceLabel={voiceSlug}
                        engine={engineType}
                        language={gen.language}
                        downloadUrl={downloadUrl}
                        downloadFilename={`vaani-${gen.id}.${ext}`}
                      />
                    </motion.div>
                  ) : null}
                </AnimatePresence>

                <div className="vaani-history-item__actions">
                  <div className="vaani-history-item__btn-group">
                    {gen.status === "COMPLETED" ? (
                      <>
                        <Button
                          variant={isExpanded ? "primary-ink" : "primary-red"}
                          size="sm"
                          onClick={() =>
                            setExpandedPlayerId(isExpanded ? null : gen.id)
                          }
                        >
                          {isExpanded ? "Hide Player" : "Play Waveform ▸"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleDockToTransport(gen)}
                        >
                          Dock to Transport
                        </Button>
                        <a
                          href={downloadUrl}
                          download={`vaani-${gen.id}.${ext}`}
                          className="vaani-btn vaani-btn--outline vaani-btn--sm"
                        >
                          Download {gen.format.toUpperCase()}
                        </a>
                      </>
                    ) : null}

                    {(gen.status === "QUEUED" || gen.status === "PROCESSING") ? (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={isBusy}
                        onClick={() => void handleCancelJob(gen.id)}
                      >
                        Cancel Job
                      </Button>
                    ) : null}
                  </div>

                  <div className="vaani-history-item__btn-group">
                    <Button
                      variant="outline"
                      size="sm"
                      loading={isBusy}
                      onClick={() => void handleRegenerate(gen)}
                    >
                      Regenerate
                    </Button>
                    <Link
                      to={`/studio?voice=${encodeURIComponent(voiceSlug)}&engine=${encodeURIComponent(engineType)}${gen.projectId ? `&projectId=${encodeURIComponent(gen.projectId)}` : ""}`}
                    >
                      <Button variant="ghost" size="sm">
                        Open in Studio ↗
                      </Button>
                    </Link>

                    {confirmDeleteGenId === gen.id ? (
                      <>
                        <Button
                          variant="primary-red"
                          size="sm"
                          loading={isBusy}
                          onClick={() => void handleDeleteGeneration(gen.id)}
                        >
                          Confirm Delete
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeleteGenId(null)}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDeleteGenId(gen.id)}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="vaani-history-root">
      <SectionHeader
        as="h1"
        index={activeTab === "projects" ? "WORKSPACES / PROJECTS" : "ARCHIVE / GENERATIONS"}
        title={
          activeTab === "projects"
            ? "Project & Cast Workspaces"
            : "Audio Generation History"
        }
        subtitle={
          activeTab === "projects"
            ? "Organize multi-speaker scripts, narrator presets, and cast rosters synced directly with Speech Studio."
            : "Stream private MinIO renders, scrub waveforms, inspect queue telemetry, cancel active jobs, and export WAV/MP3."
        }
        mark={activeTab === "projects" ? "quarter-circle" : "solid-bar"}
        markTone={activeTab === "projects" ? "yellow" : "blue"}
        actions={
          <>
            {activeTab === "projects" ? (
              <Button
                variant="primary-red"
                size="sm"
                onClick={() => setCreateProjectOpen(true)}
              >
                New Project +
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void fetchGenerations(false)}
              >
                Refresh Archive
              </Button>
            )}
            <Link to="/studio">
              <Button variant="outline" size="sm">
                Open Studio ↗
              </Button>
            </Link>
          </>
        }
      />

      {banner ? (
        <ToastBanner
          tone={banner.tone}
          title={banner.title}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      <Tabs
        ariaLabel="Projects and Generation History sections"
        value={activeTab}
        onValueChange={(next) =>
          setActiveTab(next === "projects" ? "projects" : "history")
        }
        items={[
          {
            id: "history",
            label: "Generation History",
            badge: totalGenerations,
            content: historyContent,
          },
          {
            id: "projects",
            label: "Project Workspaces",
            badge: projects.length,
            content: (
              <ProjectsWorkspace
                projects={projects}
                voices={voices}
                models={models}
                loading={projectsLoading}
                initialProjectId={initialProjectId}
                createModalOpen={createProjectOpen}
                onOpenCreateModal={() => setCreateProjectOpen(true)}
                onCloseCreateModal={() => setCreateProjectOpen(false)}
                onProjectsChange={setProjects}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
