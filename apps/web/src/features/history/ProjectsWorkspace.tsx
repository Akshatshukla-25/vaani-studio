import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  ModalDrawer,
  Panel,
  RangeSlider,
  Select,
  StatusStamp,
  Textarea,
  ToastBanner,
} from "@vaani/ui";
import {
  api,
  type CastCharacterProfile,
  type CastDto,
  type EngineType,
  type ModelVersionDto,
  type NarratorConfig,
  type ProjectDto,
  type VoiceDto,
} from "../../lib/api";
import { MATRIX_LANGUAGES } from "../landing/landingData";

export interface ProjectsWorkspaceProps {
  projects: ProjectDto[];
  voices: VoiceDto[];
  models: ModelVersionDto[];
  loading: boolean;
  initialProjectId?: string;
  createModalOpen: boolean;
  onCloseCreateModal: () => void;
  onOpenCreateModal: () => void;
  onProjectsChange: (next: ProjectDto[]) => void;
}

export function parseCastCharacters(raw: unknown): CastCharacterProfile[] {
  if (!Array.isArray(raw)) return [];
  const out: CastCharacterProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const c = item as Record<string, unknown>;
    out.push({
      name: typeof c.name === "string" ? c.name : "Speaker",
      voiceId: typeof c.voiceId === "string" ? c.voiceId : "af_heart",
      engine: c.engine === "ENGINE_B" ? "ENGINE_B" : "ENGINE_A",
      language: typeof c.language === "string" ? c.language : "en-us",
      speed: typeof c.speed === "number" ? c.speed : 1.0,
      styleNote: typeof c.styleNote === "string" ? c.styleNote : undefined,
    });
  }
  return out;
}

function parseProjectCastConfig(project: ProjectDto): {
  narrator: NarratorConfig;
  characters: CastCharacterProfile[];
} {
  const raw =
    project.castConfig && typeof project.castConfig === "object"
      ? (project.castConfig as Record<string, unknown>)
      : {};
  const rawNarrator =
    raw.narrator && typeof raw.narrator === "object"
      ? (raw.narrator as Record<string, unknown>)
      : {};
  const narrator: NarratorConfig = {
    voiceId:
      typeof rawNarrator.voiceId === "string" && rawNarrator.voiceId
        ? rawNarrator.voiceId
        : "am_adam_michael",
    modelSlug:
      typeof rawNarrator.modelSlug === "string" && rawNarrator.modelSlug
        ? rawNarrator.modelSlug
        : "kokoro-82m-v1.0",
    language:
      typeof rawNarrator.language === "string" && rawNarrator.language
        ? rawNarrator.language
        : "en-us",
    speed:
      typeof rawNarrator.speed === "number" && Number.isFinite(rawNarrator.speed)
        ? rawNarrator.speed
        : 1.0,
  };
  return { narrator, characters: parseCastCharacters(raw.characters) };
}

function normalizeCastDto(cast: CastDto): {
  narrator: NarratorConfig;
  characters: CastCharacterProfile[];
} {
  const rawN =
    cast.narratorConfig && typeof cast.narratorConfig === "object"
      ? (cast.narratorConfig as Record<string, unknown>)
      : {};
  const narrator: NarratorConfig = {
    voiceId: typeof rawN.voiceId === "string" ? rawN.voiceId : "am_adam_michael",
    modelSlug:
      typeof rawN.modelSlug === "string" ? rawN.modelSlug : "kokoro-82m-v1.0",
    language: typeof rawN.language === "string" ? rawN.language : "en-us",
    speed: typeof rawN.speed === "number" ? rawN.speed : 1.0,
  };
  return { narrator, characters: parseCastCharacters(cast.characters) };
}

export function ProjectsWorkspace({
  projects,
  voices,
  models,
  loading,
  initialProjectId,
  createModalOpen,
  onCloseCreateModal,
  onOpenCreateModal,
  onProjectsChange,
}: ProjectsWorkspaceProps) {
  const [selectedId, setSelectedId] = useState<string>("");
  const [casts, setCasts] = useState<CastDto[]>([]);
  const [castsLoading, setCastsLoading] = useState(false);

  // Project edit state
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editScriptText, setEditScriptText] = useState("");
  const [editDefaultVoiceId, setEditDefaultVoiceId] = useState("");
  const [editDefaultModelId, setEditDefaultModelId] = useState("");
  const [savingProject, setSavingProject] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  // Create Project modal state
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newScriptText, setNewScriptText] = useState("");
  const [newDefaultVoiceId, setNewDefaultVoiceId] = useState("");
  const [newDefaultModelId, setNewDefaultModelId] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);

  // Cast modal state
  const [castModalOpen, setCastModalOpen] = useState(false);
  const [editingCastId, setEditingCastId] = useState<string | null>(null);
  const [castName, setCastName] = useState("");
  const [castNarrator, setCastNarrator] = useState<NarratorConfig>({
    voiceId: "am_adam_michael",
    modelSlug: "kokoro-82m-v1.0",
    language: "en-us",
    speed: 1.0,
  });
  const [castCharacters, setCastCharacters] = useState<CastCharacterProfile[]>([]);
  const [savingCast, setSavingCast] = useState(false);

  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info";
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

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedId) ?? projects[0] ?? null,
    [projects, selectedId],
  );

  const initialProjectAppliedRef = useRef(false);

  useEffect(() => {
    if (projects.length === 0) {
      setSelectedId("");
      return;
    }
    if (
      !initialProjectAppliedRef.current &&
      initialProjectId &&
      projects.some((p) => p.id === initialProjectId)
    ) {
      initialProjectAppliedRef.current = true;
      setSelectedId(initialProjectId);
      return;
    }
    if (!selectedId || !projects.some((p) => p.id === selectedId)) {
      setSelectedId(projects[0]!.id);
    }
  }, [projects, initialProjectId, selectedId]);

  useEffect(() => {
    if (!selectedProject) return;
    setEditName(selectedProject.name);
    setEditDescription(selectedProject.description ?? "");
    setEditScriptText(selectedProject.scriptText);
    setEditDefaultVoiceId(selectedProject.defaultVoiceId ?? "");
    setEditDefaultModelId(selectedProject.defaultModelVersionId ?? "");
    setConfirmDeleteId(null);
  }, [selectedProject]);

  const loadCasts = useCallback(async (projectId: string) => {
    setCastsLoading(true);
    try {
      const res = await api.listProjectCasts(projectId);
      setCasts(res.casts);
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Failed to load project casts",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCastsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedProject) {
      setCasts([]);
      return;
    }
    void loadCasts(selectedProject.id);
  }, [selectedProject, loadCasts]);

  const handleCreateProject = async () => {
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setBanner({
        tone: "error",
        title: "Project name required",
        message: "Enter a descriptive project title before creating.",
      });
      return;
    }
    setCreatingProject(true);
    setBanner(null);
    try {
      const created = await api.createProject({
        name: trimmedName,
        description: newDescription.trim() || undefined,
        scriptText: newScriptText,
        defaultVoiceId: newDefaultVoiceId || undefined,
        defaultModelVersionId: newDefaultModelId || undefined,
      });
      onProjectsChange([created, ...projects]);
      setSelectedId(created.id);
      setNewName("");
      setNewDescription("");
      setNewScriptText("");
      setNewDefaultVoiceId("");
      setNewDefaultModelId("");
      onCloseCreateModal();
      setBanner({
        tone: "success",
        title: `Project "${created.name}" created`,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Could not create project",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingProject(false);
    }
  };

  const handleSaveProject = async () => {
    if (!selectedProject) return;
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setBanner({
        tone: "error",
        title: "Project name cannot be empty",
      });
      return;
    }
    setSavingProject(true);
    setBanner(null);
    try {
      const updated = await api.updateProject(selectedProject.id, {
        name: trimmedName,
        description: editDescription.trim() || undefined,
        scriptText: editScriptText,
        defaultVoiceId: editDefaultVoiceId || undefined,
        defaultModelVersionId: editDefaultModelId || undefined,
      });
      onProjectsChange(
        projects.map((p) => (p.id === updated.id ? updated : p)),
      );
      setBanner({
        tone: "success",
        title: "Project workspace saved",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Failed to save project",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingProject(false);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    setDeletingProject(true);
    setBanner(null);
    try {
      await api.deleteProject(projectId);
      const remaining = projects.filter((p) => p.id !== projectId);
      onProjectsChange(remaining);
      setConfirmDeleteId(null);
      setSelectedId(remaining[0]?.id ?? "");
      setBanner({
        tone: "info",
        title: "Project deleted",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Could not delete project",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingProject(false);
    }
  };

  const openNewCastModal = () => {
    if (!selectedProject) return;
    const fallback = parseProjectCastConfig(selectedProject);
    setEditingCastId(null);
    setCastName(`${selectedProject.name.slice(0, 32)} Cast`);
    setCastNarrator(fallback.narrator);
    setCastCharacters(
      fallback.characters.length > 0
        ? fallback.characters
        : [
            {
              name: "Lead Speaker",
              voiceId: voices[0]?.slug ?? "af_heart",
              engine: "ENGINE_A",
              language: "en-us",
              speed: 1.0,
              styleNote: "Clear studio delivery",
            },
          ],
    );
    setCastModalOpen(true);
  };

  const openEditCastModal = (cast: CastDto) => {
    const normalized = normalizeCastDto(cast);
    setEditingCastId(cast.id);
    setCastName(cast.name);
    setCastNarrator(normalized.narrator);
    setCastCharacters(normalized.characters);
    setCastModalOpen(true);
  };

  const handleSaveCast = async () => {
    if (!selectedProject) return;
    const trimmed = castName.trim();
    if (!trimmed) {
      setBanner({ tone: "error", title: "Cast profile name is required" });
      return;
    }
    setSavingCast(true);
    setBanner(null);
    try {
      const cleanedChars = castCharacters
        .filter((c) => c.name.trim().length > 0)
        .map((c) => ({
          ...c,
          name: c.name.trim(),
          styleNote: c.styleNote?.trim() ? c.styleNote.trim() : undefined,
        }));

      if (editingCastId) {
        const updated = await api.updateCast(editingCastId, {
          name: trimmed,
          narratorConfig: castNarrator,
          characters: cleanedChars,
        });
        setCasts((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      } else {
        const created = await api.createProjectCast(selectedProject.id, {
          name: trimmed,
          narratorConfig: castNarrator,
          characters: cleanedChars,
        });
        setCasts((prev) => [...prev, created]);
      }

      // Sync project castConfig snapshot too so Studio loads latest narrator + cast
      const updatedProject = await api.updateProject(selectedProject.id, {
        castConfig: {
          narrator: castNarrator,
          characters: cleanedChars,
        },
      });
      onProjectsChange(
        projects.map((p) => (p.id === updatedProject.id ? updatedProject : p)),
      );

      setCastModalOpen(false);
      setBanner({
        tone: "success",
        title: editingCastId ? "Cast profile updated" : "Cast profile created",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Failed to save cast profile",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingCast(false);
    }
  };

  const handleDeleteCast = async (castId: string) => {
    try {
      await api.deleteCast(castId);
      setCasts((prev) => prev.filter((c) => c.id !== castId));
      setBanner({ tone: "info", title: "Cast profile deleted" });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Failed to delete cast profile",
        message: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const updateCharacter = (
    idx: number,
    patch: Partial<CastCharacterProfile>,
  ) => {
    setCastCharacters((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)),
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {banner ? (
        <ToastBanner
          tone={banner.tone}
          title={banner.title}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {loading ? (
        <Panel surface="surface" border="ink" topBarTone="ink" padding="lg">
          <p className="vaani-font-mono" style={{ margin: 0, fontSize: "0.8125rem" }}>
            Loading project workspaces...
          </p>
        </Panel>
      ) : projects.length === 0 ? (
        <EmptyState
          title="No speech projects yet"
          description="Create a workspace to store scripts, default voices, and multi-character cast assignments."
          mark="quarter-circle"
          markTone="yellow"
          actions={
            <Button variant="primary-red" onClick={onOpenCreateModal}>
              Create First Project +
            </Button>
          }
        />
      ) : (
        <div className="vaani-projects-grid">
          <div className="vaani-projects-list" aria-label="User projects list">
            {projects.map((project) => {
              const voice = project.defaultVoiceId
                ? voiceByIdOrSlug.get(project.defaultVoiceId)
                : undefined;
              const isSelected = selectedProject?.id === project.id;
              return (
                <button
                  key={project.id}
                  type="button"
                  className="vaani-project-card"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedId(project.id)}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                    }}
                  >
                    <h3 className="vaani-project-card__title">{project.name}</h3>
                    {voice ? <StatusStamp status={voice.engine} /> : null}
                  </div>
                  {project.description ? (
                    <p className="vaani-project-card__desc">{project.description}</p>
                  ) : null}
                  <div className="vaani-project-card__meta">
                    <span>{project.scriptText.length.toLocaleString("en-US")} chars</span>
                    <span>{voice ? voice.slug : "Custom voice"}</span>
                  </div>
                </button>
              );
            })}
          </div>

          {selectedProject ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              <Panel
                surface="surface"
                border="ink"
                topBarTone="red"
                indexTag="PROJECT EDITOR"
                padding="md"
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.625rem",
                    }}
                  >
                    <h2
                      className="vaani-font-display"
                      style={{ margin: 0, fontSize: "1.125rem", fontWeight: 700 }}
                    >
                      {selectedProject.name}
                    </h2>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                      <Link
                        to={`/studio?projectId=${encodeURIComponent(selectedProject.id)}`}
                      >
                        <Button variant="primary-red" size="sm">
                          Open in Studio ↗
                        </Button>
                      </Link>
                      {confirmDeleteId === selectedProject.id ? (
                        <>
                          <Button
                            variant="primary-ink"
                            size="sm"
                            loading={deletingProject}
                            onClick={() => void handleDeleteProject(selectedProject.id)}
                          >
                            Confirm Delete
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmDeleteId(selectedProject.id)}
                        >
                          Delete Project
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="vaani-modal-grid-2">
                    <Input
                      label="Project Name"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                    <Input
                      label="Description"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="Short editorial brief..."
                    />
                  </div>

                  <div className="vaani-modal-grid-2">
                    <Select
                      label="Default Voice"
                      value={editDefaultVoiceId}
                      onChange={(e) => setEditDefaultVoiceId(e.target.value)}
                    >
                      <option value="">None (choose in Studio)</option>
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name} ({v.slug} · {v.language.toUpperCase()})
                        </option>
                      ))}
                    </Select>

                    <Select
                      label="Default Model"
                      value={editDefaultModelId}
                      onChange={(e) => setEditDefaultModelId(e.target.value)}
                    >
                      <option value="">None (auto-select deployed)</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName} ({m.slug})
                        </option>
                      ))}
                    </Select>
                  </div>

                  <Textarea
                    label="Project Script"
                    value={editScriptText}
                    onChange={(e) => setEditScriptText(e.target.value)}
                    maxLength={50000}
                    showCount
                    rows={5}
                    placeholder="Write or paste narration & multi-speaker cue lines..."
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
                      Updated {new Date(selectedProject.updatedAt).toLocaleString()}
                    </span>
                    <Button
                      variant="primary-ink"
                      size="sm"
                      loading={savingProject}
                      loadingLabel="Saving..."
                      onClick={() => void handleSaveProject()}
                    >
                      Save Project Settings
                    </Button>
                  </div>
                </div>
              </Panel>

              <Panel
                surface="surface"
                border="ink"
                topBarTone="yellow"
                indexTag="CAST PROFILES"
                padding="md"
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.75rem",
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <h3
                        className="vaani-font-display"
                        style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}
                      >
                        Multi-Speaker Cast Profiles
                      </h3>
                      <p
                        style={{
                          margin: "0.25rem 0 0",
                          fontSize: "0.8125rem",
                          color: "var(--vaani-ink-muted)",
                        }}
                      >
                        Assign narrator and character embeddings for rapid cue switching in Studio.
                      </p>
                    </div>
                    <Button variant="ochre" size="sm" onClick={openNewCastModal}>
                      New Cast Profile +
                    </Button>
                  </div>

                  {castsLoading ? (
                    <p className="vaani-font-mono" style={{ margin: 0, fontSize: "0.75rem" }}>
                      Loading cast profiles...
                    </p>
                  ) : casts.length === 0 ? (
                    <div className="vaani-cast-card">
                      <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--vaani-ink-muted)" }}>
                        No saved cast records for this project yet. Add a cast profile to persist narrator and character voice mappings.
                      </p>
                    </div>
                  ) : (
                    <div className="vaani-cast-list">
                      {casts.map((cast) => {
                        const parsed = normalizeCastDto(cast);
                        const narratorVoice = voiceByIdOrSlug.get(parsed.narrator.voiceId);
                        const narratorModel = modelByIdOrSlug.get(parsed.narrator.modelSlug);
                        return (
                          <div key={cast.id} className="vaani-cast-card">
                            <div className="vaani-cast-card__head">
                              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                                <strong className="vaani-font-display">{cast.name}</strong>
                                <Badge tone="yellow" variant="tinted">
                                  NARRATOR: {narratorVoice?.name ?? parsed.narrator.voiceId}
                                </Badge>
                                <StatusStamp status={parsed.narrator.language} />
                                {narratorModel ? (
                                  <StatusStamp status={narratorModel.engineType} />
                                ) : null}
                              </div>
                              <div style={{ display: "flex", gap: "0.375rem" }}>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openEditCastModal(cast)}
                                >
                                  Edit Cast
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void handleDeleteCast(cast.id)}
                                >
                                  Delete
                                </Button>
                              </div>
                            </div>

                            {parsed.characters.length > 0 ? (
                              <div className="vaani-cast-characters">
                                {parsed.characters.map((char, idx) => (
                                  <div key={`${cast.id}-${idx}`} className="vaani-cast-char-chip">
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.375rem" }}>
                                      <strong style={{ fontSize: "0.8125rem" }}>{char.name}</strong>
                                      <StatusStamp status={char.engine} />
                                    </div>
                                    <span className="vaani-font-mono" style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}>
                                      {char.voiceId} · {char.language.toUpperCase()} · {char.speed.toFixed(2)}x
                                    </span>
                                    {char.styleNote ? (
                                      <span style={{ fontSize: "0.75rem", color: "var(--vaani-ink-muted)" }}>
                                        {char.styleNote}
                                      </span>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <span className="vaani-font-mono" style={{ fontSize: "0.75rem", color: "var(--vaani-ink-muted)" }}>
                                Narrator-only cast (0 character voices).
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Panel>
            </div>
          ) : null}
        </div>
      )}

      {/* Create Project Modal */}
      <ModalDrawer
        open={createModalOpen}
        onClose={onCloseCreateModal}
        indexTag="NEW WORKSPACE"
        title="Create Speech Project"
        subtitle="Persist scripts, default engine/voice choices, and multi-speaker casts."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={onCloseCreateModal}>
              Cancel
            </Button>
            <Button
              variant="primary-red"
              loading={creatingProject}
              loadingLabel="Creating..."
              onClick={() => void handleCreateProject()}
            >
              Create Project
            </Button>
          </>
        }
      >
        <div className="vaani-modal-form">
          <Input
            label="Project Name"
            required
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Manhwa Recap Episode 02"
          />
          <Input
            label="Description"
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            placeholder="Optional production notes"
          />
          <div className="vaani-modal-grid-2">
            <Select
              label="Default Voice"
              value={newDefaultVoiceId}
              onChange={(e) => setNewDefaultVoiceId(e.target.value)}
            >
              <option value="">Select default voice...</option>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.slug})
                </option>
              ))}
            </Select>
            <Select
              label="Default Model"
              value={newDefaultModelId}
              onChange={(e) => setNewDefaultModelId(e.target.value)}
            >
              <option value="">Select default model...</option>
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
            </Select>
          </div>
          <Textarea
            label="Initial Script"
            value={newScriptText}
            onChange={(e) => setNewScriptText(e.target.value)}
            maxLength={50000}
            showCount
            rows={4}
            placeholder="Enter script text..."
          />
        </div>
      </ModalDrawer>

      {/* Create / Edit Cast Modal */}
      <ModalDrawer
        open={castModalOpen}
        onClose={() => setCastModalOpen(false)}
        indexTag="CAST STUDIO"
        title={editingCastId ? "Edit Cast Profile" : "Create Cast Profile"}
        subtitle="Configure the lead narrator and per-character voice roster."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setCastModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary-red"
              loading={savingCast}
              loadingLabel="Saving Cast..."
              onClick={() => void handleSaveCast()}
            >
              {editingCastId ? "Save Cast Changes" : "Create Cast Profile"}
            </Button>
          </>
        }
      >
        <div className="vaani-modal-form">
          <Input
            label="Cast Profile Name"
            value={castName}
            onChange={(e) => setCastName(e.target.value)}
          />

          <div
            style={{
              padding: "0.75rem",
              border: "1px solid var(--vaani-ink)",
              borderRadius: "var(--vaani-radius-xs)",
              backgroundColor: "var(--vaani-paper)",
              display: "flex",
              flexDirection: "column",
              gap: "0.625rem",
            }}
          >
            <span className="vaani-field__label">Lead Narrator</span>
            <div className="vaani-modal-grid-2">
              <Select
                label="Narrator Voice"
                value={castNarrator.voiceId}
                onChange={(e) =>
                  setCastNarrator((prev) => ({ ...prev, voiceId: e.target.value }))
                }
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.slug}>
                    {v.name} ({v.slug})
                  </option>
                ))}
              </Select>

              <Select
                label="Narrator Model"
                value={castNarrator.modelSlug}
                onChange={(e) =>
                  setCastNarrator((prev) => ({ ...prev, modelSlug: e.target.value }))
                }
              >
                {models.map((m) => (
                  <option key={m.id} value={m.slug}>
                    {m.displayName} ({m.slug})
                  </option>
                ))}
              </Select>

              <Select
                label="Narrator Language"
                value={castNarrator.language}
                onChange={(e) =>
                  setCastNarrator((prev) => ({ ...prev, language: e.target.value }))
                }
              >
                {MATRIX_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </Select>

              <RangeSlider
                label="Narrator Speed"
                min={0.5}
                max={2.0}
                step={0.05}
                value={castNarrator.speed}
                onChange={(val) =>
                  setCastNarrator((prev) => ({ ...prev, speed: val }))
                }
              />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
            <span className="vaani-field__label">
              Character Voices ({castCharacters.length})
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setCastCharacters((prev) => [
                  ...prev,
                  {
                    name: `Character ${prev.length + 1}`,
                    voiceId: voices[0]?.slug ?? "af_heart",
                    engine: "ENGINE_A",
                    language: "en-us",
                    speed: 1.0,
                    styleNote: "",
                  },
                ])
              }
            >
              Add Character +
            </Button>
          </div>

          {castCharacters.map((char, idx) => (
            <div key={idx} className="vaani-char-editor-row">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem" }}>
                <span className="vaani-font-mono" style={{ fontSize: "0.75rem", fontWeight: 700 }}>
                  CHARACTER #{idx + 1}
                </span>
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
              <div className="vaani-modal-grid-2">
                <Input
                  label="Character Name"
                  value={char.name}
                  onChange={(e) => updateCharacter(idx, { name: e.target.value })}
                />
                <Select
                  label="Voice"
                  value={char.voiceId}
                  onChange={(e) => {
                    const match = voices.find((v) => v.slug === e.target.value);
                    updateCharacter(idx, {
                      voiceId: e.target.value,
                      engine: (match?.engine ?? char.engine) as EngineType,
                      language: match?.language ?? char.language,
                    });
                  }}
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.slug}>
                      {v.name} ({v.slug} · {v.engine})
                    </option>
                  ))}
                </Select>
                <Select
                  label="Language"
                  value={char.language}
                  onChange={(e) =>
                    updateCharacter(idx, { language: e.target.value })
                  }
                >
                  {MATRIX_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </Select>
                <RangeSlider
                  label="Speed"
                  min={0.5}
                  max={2.0}
                  step={0.05}
                  value={char.speed}
                  onChange={(val) => updateCharacter(idx, { speed: val })}
                />
              </div>
              <Input
                label="Delivery Style Note"
                value={char.styleNote ?? ""}
                onChange={(e) =>
                  updateCharacter(idx, { styleNote: e.target.value })
                }
                placeholder="e.g. Low controlled tension"
              />
            </div>
          ))}
        </div>
      </ModalDrawer>
    </div>
  );
}
