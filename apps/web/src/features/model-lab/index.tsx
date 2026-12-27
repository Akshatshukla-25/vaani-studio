import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  LossCurveChart,
  MetricBlock,
  Panel,
  SectionHeader,
  Select,
  SpecTable,
  StatusStamp,
  ToastBanner,
  WaveformPlayer,
  useAudioTransport,
  type LossCurvePoint,
  type SpecTableRow,
} from "@vaani/ui";
import {
  api,
  getTrainingSampleAudioUrl,
  VaaniApiError,
  type AdminAuditEventDto,
  type AdminDatasetDto,
  type AdminTrainingRunDto,
  type ModelVersionDto,
} from "../../lib/api";
import "./model-lab.css";

type ExperimentPresetId = "vaani_acoustic_v1" | "vaani_hindi_warm_v1";

interface ExperimentPresetMeta {
  id: ExperimentPresetId;
  label: string;
  runName: string;
  targetSlug: string;
  displayName: string;
  baseVoice: string;
  targetLanguage: string;
  epochs: number;
  learningRate: number;
  styleRegularization: number;
  spectralTargetWeight: number;
}

const EXPERIMENT_PRESETS: Record<ExperimentPresetId, ExperimentPresetMeta> = {
  vaani_acoustic_v1: {
    id: "vaani_acoustic_v1",
    label: "vaani_acoustic_v1 (EN Editorial)",
    runName: "vaani-acoustic-v1-run",
    targetSlug: "vaani-acoustic-v1",
    displayName: "Vaani Acoustic v1 (Editorial English)",
    baseVoice: "am_adam",
    targetLanguage: "en-us",
    epochs: 45,
    learningRate: 0.035,
    styleRegularization: 0.015,
    spectralTargetWeight: 0.5,
  },
  vaani_hindi_warm_v1: {
    id: "vaani_hindi_warm_v1",
    label: "vaani_hindi_warm_v1 (HI Warm)",
    runName: "vaani-hindi-warm-v1-run",
    targetSlug: "vaani-hindi-warm-v1",
    displayName: "Vaani Hindi Warm v1",
    baseVoice: "hf_alpha",
    targetLanguage: "hi",
    epochs: 45,
    learningRate: 0.035,
    styleRegularization: 0.015,
    spectralTargetWeight: 0.5,
  },
};

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseLossHistory(metrics: Record<string, unknown>): LossCurvePoint[] {
  const raw = metrics.lossHistory;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item, idx) => ({
      epoch: asNumber(item.epoch) ?? idx + 1,
      trainLoss: asNumber(item.trainLoss) ?? 0,
      valLoss: asNumber(item.valLoss) ?? 0,
    }));
}

function extractFilename(storageKey: string): string {
  const parts = storageKey.split("/");
  return parts[parts.length - 1] || storageKey;
}

function classifySampleEngine(filename: string): "ENGINE_A" | "ENGINE_B" {
  const lower = filename.toLowerCase();
  if (lower.includes("engine_a") || lower.includes("engine-a") || lower.includes("baseline")) {
    return "ENGINE_A";
  }
  return "ENGINE_B";
}

export function ModelLabPage() {
  const transport = useAudioTransport();

  const [datasets, setDatasets] = useState<AdminDatasetDto[]>([]);
  const [trainingRuns, setTrainingRuns] = useState<AdminTrainingRunDto[]>([]);
  const [models, setModels] = useState<ModelVersionDto[]>([]);
  const [auditEvents, setAuditEvents] = useState<AdminAuditEventDto[]>([]);
  const [loading, setLoading] = useState(true);

  // Launch Training form
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>("");
  const [presetId, setPresetId] = useState<ExperimentPresetId>("vaani_acoustic_v1");
  const [targetSlug, setTargetSlug] = useState<string>(
    EXPERIMENT_PRESETS.vaani_acoustic_v1.targetSlug,
  );
  const [seedInput, setSeedInput] = useState<string>("42");
  const [epochsInput, setEpochsInput] = useState<string>(
    String(EXPERIMENT_PRESETS.vaani_acoustic_v1.epochs),
  );
  const [launching, setLaunching] = useState(false);

  // Inspector selection & governance actions
  const [selectedRunId, setSelectedRunId] = useState<string>("");
  const [approvalNote, setApprovalNote] = useState<string>("");
  const [approvingRunId, setApprovingRunId] = useState<string | null>(null);
  const [deployingModelId, setDeployingModelId] = useState<string | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState<string>("ALL");

  const [banner, setBanner] = useState<{
    tone: "success" | "error" | "info" | "warning";
    title: string;
    message?: string;
  } | null>(null);

  const loadLabData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [dsRes, runsRes, modelsRes, auditRes] = await Promise.all([
        api.admin.listDatasets(),
        api.admin.listTrainingRuns(),
        api.admin.listModels(),
        api.admin.listAuditEvents({ limit: 25 }),
      ]);
      setDatasets(dsRes.datasets);
      setTrainingRuns(runsRes.trainingRuns);
      setModels(modelsRes.models);
      setAuditEvents(auditRes.events);

      setSelectedDatasetId((prev) => {
        if (prev && dsRes.datasets.some((d) => d.id === prev)) return prev;
        const verified = dsRes.datasets.find((d) => d.consentStatus === "VERIFIED");
        return verified?.id ?? dsRes.datasets[0]?.id ?? "";
      });

      setSelectedRunId((prev) => {
        if (prev && runsRes.trainingRuns.some((r) => r.id === prev)) return prev;
        return runsRes.trainingRuns[0]?.id ?? "";
      });
    } catch (err) {
      if (!silent) {
        setBanner({
          tone: "error",
          title: "Failed to load Model Lab telemetry",
          message: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLabData(false);
  }, [loadLabData]);

  // Live polling while any training run is QUEUED or RUNNING
  const hasRunningJobs = useMemo(
    () =>
      trainingRuns.some((r) => r.status === "QUEUED" || r.status === "RUNNING"),
    [trainingRuns],
  );

  useEffect(() => {
    if (!hasRunningJobs) return;
    const timer = window.setInterval(() => {
      void loadLabData(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasRunningJobs, loadLabData]);

  const handleSelectPreset = (nextPresetId: ExperimentPresetId) => {
    setPresetId(nextPresetId);
    const meta = EXPERIMENT_PRESETS[nextPresetId];
    setTargetSlug(meta.targetSlug);
    setEpochsInput(String(meta.epochs));
  };

  const handleLaunchTraining = async () => {
    const ds = datasets.find((d) => d.id === selectedDatasetId);
    if (!ds) {
      setBanner({
        tone: "error",
        title: "Select a dataset",
      });
      return;
    }
    if (ds.consentStatus !== "VERIFIED") {
      setBanner({
        tone: "error",
        title: "Consent verification required",
        message: `Dataset "${ds.name}" status is ${ds.consentStatus}. Only VERIFIED datasets may train Engine B checkpoints.`,
      });
      return;
    }

    const cleanSlug = targetSlug.trim();
    if (!SAFE_SLUG_RE.test(cleanSlug) || cleanSlug === "kokoro-82m-v1.0") {
      setBanner({
        tone: "error",
        title: "Invalid target slug",
        message:
          "Use 2-64 lowercase alphanumeric, dot, underscore, or dash characters (kokoro-82m-v1.0 is reserved).",
      });
      return;
    }

    const seed = Math.max(0, Number.parseInt(seedInput, 10) || 42);
    const epochs = Math.min(500, Math.max(1, Number.parseInt(epochsInput, 10) || 45));
    const preset = EXPERIMENT_PRESETS[presetId];

    setLaunching(true);
    setBanner(null);

    try {
      const created = await api.admin.createTrainingRun({
        datasetId: ds.id,
        baseModel: "kokoro-82m-v1.0",
        seed,
        config: {
          runName: `${cleanSlug}-seed-${seed}`,
          datasetName: ds.name,
          datasetVersion: ds.version,
          baseModel: "kokoro-82m-v1.0",
          baseVoice: preset.baseVoice,
          targetSlug: cleanSlug,
          displayName: preset.displayName,
          targetLanguage: preset.targetLanguage,
          seed,
          epochs,
          learningRate: preset.learningRate,
          batchSize: 8,
          styleRegularization: preset.styleRegularization,
          spectralTargetWeight: preset.spectralTargetWeight,
          device: "cpu",
          samplePrompts: [],
        },
      });

      setTrainingRuns((prev) => [created, ...prev]);
      setSelectedRunId(created.id);
      setBanner({
        tone: "success",
        title: `Training run queued (${created.id.slice(0, 12)})`,
        message: `BullMQ training-run worker executing ${preset.id} with seed ${seed}.`,
      });
      void loadLabData(true);
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Training launch failed",
        message:
          err instanceof VaaniApiError
            ? err.message
            : "Could not enqueue training job.",
      });
    } finally {
      setLaunching(false);
    }
  };

  const handleApproveOrReject = async (
    runId: string,
    decision: "APPROVED" | "REJECTED",
  ) => {
    setApprovingRunId(runId);
    setBanner(null);
    try {
      const res = await api.admin.approveTrainingRun(runId, {
        decision,
        deployImmediately: false,
        note: approvalNote.trim() || undefined,
      });
      setApprovalNote("");
      setTrainingRuns((prev) =>
        prev.map((r) => (r.id === res.trainingRun.id ? res.trainingRun : r)),
      );
      await loadLabData(true);
      setBanner({
        tone: decision === "APPROVED" ? "success" : "info",
        title:
          decision === "APPROVED"
            ? `Checkpoint ${res.modelVersion?.slug ?? runId} APPROVED`
            : "Training checkpoint REJECTED",
        message:
          decision === "APPROVED"
            ? "ModelVersion registered as APPROVED. Deploy to Inference below when ready."
            : undefined,
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: `Could not ${decision.toLowerCase()} checkpoint`,
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApprovingRunId(null);
    }
  };

  const handleDeployModel = async (model: ModelVersionDto) => {
    setDeployingModelId(model.id);
    setBanner(null);
    try {
      const res = await api.admin.deployModel(model.id);
      await loadLabData(true);
      setBanner({
        tone: "success",
        title: `Model ${res.model.slug} DEPLOYED to Inference`,
        message: res.voice
          ? `Voice "${res.voice.slug}" activated in Studio catalog.`
          : "Inference engine registry updated.",
      });
    } catch (err) {
      setBanner({
        tone: "error",
        title: "Model deployment failed",
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeployingModelId(null);
    }
  };

  const selectedRun = useMemo(
    () =>
      trainingRuns.find((r) => r.id === selectedRunId) ?? trainingRuns[0] ?? null,
    [trainingRuns, selectedRunId],
  );

  const runConfig = useMemo(
    () => asRecord(selectedRun?.config),
    [selectedRun],
  );
  const runMetrics = useMemo(
    () => asRecord(selectedRun?.metrics),
    [selectedRun],
  );
  const lossHistory = useMemo(() => parseLossHistory(runMetrics), [runMetrics]);

  const baselineComparison = useMemo(
    () => asRecord(runMetrics.baselineComparison),
    [runMetrics],
  );
  const engineAMetrics = useMemo(
    () => asRecord(baselineComparison.engineA),
    [baselineComparison],
  );
  const engineBMetrics = useMemo(
    () => asRecord(baselineComparison.engineB),
    [baselineComparison],
  );

  const metricTableRows = useMemo<SpecTableRow[]>(() => {
    if (!selectedRun) return [];
    const specDistB =
      asNumber(engineBMetrics.spectralDistance) ??
      asNumber(runMetrics.spectralDistance);
    const specDistA = asNumber(engineAMetrics.spectralDistance);
    const mcdB =
      asNumber(engineBMetrics.mcdProxy) ?? asNumber(runMetrics.mcdProxy);
    const mcdA = asNumber(engineAMetrics.mcdProxy);
    const mcdGain = asNumber(baselineComparison.mcdImprovementPct);
    const lufsB =
      asNumber(engineBMetrics.loudnessLufs) ?? asNumber(runMetrics.loudnessLufs);
    const lufsA = asNumber(engineAMetrics.loudnessLufs);
    const snrB = asNumber(engineBMetrics.snrDb) ?? asNumber(runMetrics.snrDb);
    const snrA = asNumber(engineAMetrics.snrDb);
    const rtfB =
      asNumber(engineBMetrics.rtfLatency) ?? asNumber(runMetrics.rtfLatency);
    const rtfA = asNumber(engineAMetrics.rtfLatency);

    return [
      {
        key: "spectralDistance",
        label: "Spectral Distance",
        value:
          specDistB !== null
            ? specDistA !== null
              ? `${specDistA.toFixed(4)} (Engine A) -> ${specDistB.toFixed(4)} (Engine B)`
              : specDistB.toFixed(4)
            : "--",
      },
      {
        key: "mcdProxy",
        label: "MCD Proxy",
        value:
          mcdB !== null
            ? mcdA !== null
              ? `${mcdA.toFixed(4)} -> ${mcdB.toFixed(4)}${
                  mcdGain !== null
                    ? mcdGain >= 0
                      ? ` (-${mcdGain.toFixed(1)}%)`
                      : ` (+${Math.abs(mcdGain).toFixed(1)}%)`
                    : ""
                }`
              : mcdB.toFixed(4)
            : "--",
      },
      {
        key: "lufs",
        label: "LUFS (Loudness)",
        value:
          lufsB !== null
            ? lufsA !== null
              ? `${lufsA.toFixed(2)} LUFS -> ${lufsB.toFixed(2)} LUFS`
              : `${lufsB.toFixed(2)} LUFS`
            : "--",
      },
      {
        key: "snr",
        label: "SNR (Signal-to-Noise)",
        value:
          snrB !== null
            ? snrA !== null
              ? `${snrA.toFixed(2)} dB -> ${snrB.toFixed(2)} dB`
              : `${snrB.toFixed(2)} dB`
            : "--",
      },
      {
        key: "rtf",
        label: "RTF (Real-Time Factor)",
        value:
          rtfB !== null
            ? rtfA !== null
              ? `${rtfA.toFixed(4)}x -> ${rtfB.toFixed(4)}x`
              : `${rtfB.toFixed(4)}x`
            : "--",
      },
    ];
  }, [selectedRun, runMetrics, engineAMetrics, engineBMetrics, baselineComparison]);

  const sampleFiles = useMemo(() => {
    if (!selectedRun || !Array.isArray(selectedRun.sampleAudioKeys)) return [];
    return selectedRun.sampleAudioKeys
      .map((key) => String(key))
      .filter(Boolean)
      .map((key) => {
        const filename = extractFilename(key);
        const engine = classifySampleEngine(filename);
        return {
          key,
          filename,
          engine,
          url: getTrainingSampleAudioUrl(selectedRun.id, filename),
        };
      });
  }, [selectedRun]);

  const canApproveSelectedRun = Boolean(
    selectedRun &&
      (selectedRun.status === "COMPLETED" ||
        (selectedRun.status === "EVALUATING" &&
          selectedRun.outputStorageKey &&
          selectedRun.checksumSha256)),
  );

  const uniqueAuditActions = useMemo(
    () => Array.from(new Set(auditEvents.map((e) => e.action))),
    [auditEvents],
  );

  const filteredAuditEvents = useMemo(() => {
    if (auditActionFilter === "ALL") return auditEvents;
    return auditEvents.filter((e) => e.action === auditActionFilter);
  }, [auditEvents, auditActionFilter]);

  return (
    <div className="vaani-modellab-root">
      <SectionHeader
        as="h1"
        index="OPERATOR / MODEL LAB"
        title="Engine B Fine-Tuning & Governance"
        subtitle="Consent-verified datasets, deterministic PyTorch runs, A/B acoustic comparison, and model deployment."
        mark="triangle"
        markTone="blue"
        actions={
          <>
            <StatusStamp status="ADMIN" />
            <Button
              variant="outline"
              size="sm"
              onClick={() => void loadLabData(false)}
            >
              Refresh Lab
            </Button>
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

      {/* 1. Datasets & Consent Governance Table */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="green"
        indexTag="CONSENT GOVERNANCE"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div>
            <h2
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              Datasets &amp; Consent Governance
            </h2>
            <p
              style={{
                margin: "0.25rem 0 0",
                fontSize: "0.8125rem",
                color: "var(--vaani-ink-muted)",
              }}
            >
              Only datasets carrying VERIFIED speaker consent records are permitted for Engine B training runs.
            </p>
          </div>

          {datasets.length === 0 && !loading ? (
            <EmptyState
              title="No training datasets registered"
              description="Register or seed a consent-verified dataset manifest to launch Engine B training."
              mark="triangle"
              markTone="blue"
            />
          ) : (
            <div className="vaani-modellab-table-wrap">
              <table className="vaani-modellab-table">
                <thead>
                  <tr>
                    <th>Dataset</th>
                    <th>License</th>
                    <th>Consent</th>
                    <th>Clips / Duration</th>
                    <th>Languages</th>
                    <th>Consent Record Ref</th>
                  </tr>
                </thead>
                <tbody>
                  {datasets.map((ds) => (
                    <tr key={ds.id}>
                      <td>
                        <strong className="vaani-font-display">{ds.name}</strong>
                        <div className="vaani-font-mono" style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}>
                          v{ds.version}
                        </div>
                      </td>
                      <td className="vaani-font-mono">{ds.license}</td>
                      <td>
                        <StatusStamp status={ds.consentStatus} />
                      </td>
                      <td className="vaani-font-mono vaani-tabular">
                        {ds.clipCount} clips · {ds.totalDurationSec.toFixed(0)}s
                      </td>
                      <td>
                        <div style={{ display: "flex", gap: "0.25rem", flexWrap: "wrap" }}>
                          {ds.languages.map((lang) => (
                            <StatusStamp key={lang} status={lang} />
                          ))}
                        </div>
                      </td>
                      <td className="vaani-font-mono" style={{ fontSize: "0.75rem" }}>
                        {ds.consentRecordKey ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      {/* 2. Launch Training Run Panel */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="blue"
        indexTag="EXPERIMENT LAUNCHER"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div>
            <h2
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              Launch Deterministic Engine B Training Run
            </h2>
            <p
              style={{
                margin: "0.25rem 0 0",
                fontSize: "0.8125rem",
                color: "var(--vaani-ink-muted)",
              }}
            >
              Dispatches a real BullMQ <code className="vaani-font-mono">training-run</code> job to train, evaluate A/B against Kokoro-82M, and stage artifacts as PENDING.
            </p>
          </div>

          <div>
            <span
              className="vaani-field__label"
              style={{ display: "block", marginBottom: "0.375rem" }}
            >
              Experiment Preset Config
            </span>
            <div
              className="vaani-modellab-preset-group"
              role="group"
              aria-label="Experiment configuration preset"
            >
              {(["vaani_acoustic_v1", "vaani_hindi_warm_v1"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  className="vaani-modellab-preset-btn"
                  aria-pressed={presetId === id}
                  onClick={() => handleSelectPreset(id)}
                >
                  {EXPERIMENT_PRESETS[id].label}
                </button>
              ))}
            </div>
          </div>

          <div className="vaani-modellab-launch-grid">
            <Select
              label="Verified Dataset"
              value={selectedDatasetId}
              onChange={(e) => setSelectedDatasetId(e.target.value)}
              options={datasets.map((ds) => ({
                value: ds.id,
                label: `${ds.name} v${ds.version} (${ds.consentStatus})`,
              }))}
            />

            <Input
              label="Target Model Slug"
              mono
              value={targetSlug}
              onChange={(e) => setTargetSlug(e.target.value)}
              placeholder="vaani-acoustic-v1"
            />

            <Input
              label="Deterministic Seed"
              type="number"
              min={0}
              mono
              value={seedInput}
              onChange={(e) => setSeedInput(e.target.value)}
            />

            <Input
              label="Epochs"
              type="number"
              min={1}
              max={500}
              mono
              value={epochsInput}
              onChange={(e) => setEpochsInput(e.target.value)}
            />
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
              Base Voice: {EXPERIMENT_PRESETS[presetId].baseVoice} · Language:{" "}
              {EXPERIMENT_PRESETS[presetId].targetLanguage.toUpperCase()} · LR:{" "}
              {EXPERIMENT_PRESETS[presetId].learningRate}
            </span>

            <Button
              variant="cobalt"
              size="md"
              loading={launching}
              loadingLabel="Enqueueing Run..."
              disabled={!selectedDatasetId}
              onClick={() => void handleLaunchTraining()}
            >
              LAUNCH TRAINING RUN ↗
            </Button>
          </div>
        </div>
      </Panel>

      {/* 3. Training Runs Inspector */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="yellow"
        indexTag="RUN INSPECTOR"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem",
              flexWrap: "wrap",
            }}
          >
            <h2
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              Training Runs Inspector &amp; A/B Acoustic Evaluation
            </h2>
            {hasRunningJobs ? (
              <StatusStamp status="RUNNING" label="POLLING LIVE RUNS" />
            ) : null}
          </div>

          {trainingRuns.length === 0 ? (
            <EmptyState
              title="No training runs recorded"
              description="Launch an Engine B training run above to inspect loss curves, A/B WAV samples, and SHA-256 checksums."
              mark="triangle"
              markTone="blue"
            />
          ) : (
            <div className="vaani-modellab-inspector-grid">
              {/* Run Selector Column */}
              <div className="vaani-run-list" aria-label="Training runs list">
                {trainingRuns.map((run) => {
                  const cfg = asRecord(run.config);
                  const slug = String(cfg.targetSlug ?? cfg.runName ?? run.id);
                  return (
                    <button
                      key={run.id}
                      type="button"
                      className="vaani-run-selector"
                      aria-pressed={selectedRun?.id === run.id}
                      onClick={() => setSelectedRunId(run.id)}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.375rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <strong className="vaani-font-mono" style={{ fontSize: "0.8125rem" }}>
                          {slug}
                        </strong>
                        <StatusStamp status={run.status} />
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.375rem",
                          flexWrap: "wrap",
                        }}
                      >
                        <StatusStamp status={run.approvalStatus} />
                        <span
                          className="vaani-font-mono vaani-tabular"
                          style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                        >
                          seed {run.seed}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Selected Run Telemetry + A/B Audio + Approval */}
              <AnimatePresence mode="wait" initial={false}>
                {selectedRun ? (
                  <motion.div
                    key={selectedRun.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                    style={{ display: "flex", flexDirection: "column", gap: "1rem", minWidth: 0 }}
                  >
                  <div className="vaani-modellab-metrics-row">
                    <MetricBlock
                      label="Epochs"
                      value={asNumber(runMetrics.epochsCompleted) ?? "--"}
                      topBarTone="blue"
                    />
                    <MetricBlock
                      label="Final Train Loss"
                      value={
                        asNumber(runMetrics.finalTrainLoss) !== null
                          ? asNumber(runMetrics.finalTrainLoss)!.toFixed(4)
                          : "--"
                      }
                      topBarTone="red"
                    />
                    <MetricBlock
                      label="Final Val Loss"
                      value={
                        asNumber(runMetrics.finalValLoss) !== null
                          ? asNumber(runMetrics.finalValLoss)!.toFixed(4)
                          : "--"
                      }
                      topBarTone="yellow"
                    />
                    <MetricBlock
                      label="Run Duration"
                      value={
                        asNumber(runMetrics.durationSec) !== null
                          ? `${asNumber(runMetrics.durationSec)!.toFixed(1)}s`
                          : "--"
                      }
                      topBarTone="green"
                    />
                  </div>

                  <LossCurveChart
                    data={lossHistory}
                    title={`Loss Telemetry · ${String(runConfig.targetSlug ?? selectedRun.id)}`}
                  />

                  <SpecTable
                    title="Objective A/B Improvement Metrics"
                    indexTag="EVAL REPORT"
                    rows={metricTableRows}
                  />

                  <SpecTable
                    title="Checkpoint Artifact & Checksum Verification"
                    indexTag="SHA-256"
                    dense
                    rows={[
                      {
                        key: "runId",
                        label: "Run ID",
                        value: selectedRun.id,
                        copyValue: selectedRun.id,
                      },
                      {
                        key: "targetSlug",
                        label: "Target Slug",
                        value: String(runConfig.targetSlug ?? "--"),
                      },
                      {
                        key: "outputKey",
                        label: "Bundle Storage Key",
                        value: selectedRun.outputStorageKey ?? "Pending export",
                        copyValue: selectedRun.outputStorageKey ?? undefined,
                      },
                      {
                        key: "sha256",
                        label: "SHA-256 Checksum",
                        value: selectedRun.checksumSha256 ?? "Pending computation",
                        copyValue: selectedRun.checksumSha256 ?? undefined,
                      },
                    ]}
                  />

                  {/* A/B Audio Comparison */}
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.625rem" }}>
                    <span className="vaani-field__label">
                      A/B Blind Audio Comparison (Engine A Baseline vs Engine B Checkpoint)
                    </span>
                    {sampleFiles.length === 0 ? (
                      <p
                        className="vaani-font-mono"
                        style={{
                          margin: 0,
                          fontSize: "0.75rem",
                          color: "var(--vaani-ink-muted)",
                        }}
                      >
                        No evaluation WAV sample pairs uploaded for this run yet.
                      </p>
                    ) : (
                      <div className="vaani-ab-grid">
                        {sampleFiles.map((sample) => (
                          <div key={sample.key} className="vaani-ab-card">
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: "0.5rem",
                                flexWrap: "wrap",
                              }}
                            >
                              <StatusStamp status={sample.engine} />
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  transport.playTrack({
                                    id: `${selectedRun.id}-${sample.filename}`,
                                    title: `${sample.engine === "ENGINE_A" ? "Engine A Base" : "Engine B Fine-Tuned"} · ${sample.filename}`,
                                    subtitle: `Run ${selectedRun.id.slice(0, 10)}`,
                                    src: sample.url,
                                    engine: sample.engine,
                                    language: String(runConfig.targetLanguage ?? "en-us"),
                                    downloadUrl: sample.url,
                                    downloadFilename: sample.filename,
                                  })
                                }
                              >
                                Dock Sample
                              </Button>
                            </div>
                            <WaveformPlayer
                              compact
                              src={sample.url}
                              peaks={[]}
                              title={sample.filename}
                              subtitle={
                                sample.engine === "ENGINE_A"
                                  ? "Engine A Base (Kokoro-82M)"
                                  : "Engine B Candidate Checkpoint"
                              }
                              engine={sample.engine}
                              language={String(runConfig.targetLanguage ?? "en-us")}
                              downloadUrl={sample.url}
                              downloadFilename={sample.filename}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Governance Approval Bar */}
                  <div
                    style={{
                      padding: "0.875rem",
                      border: "1px solid var(--vaani-ink)",
                      borderRadius: "var(--vaani-radius-xs)",
                      backgroundColor: "var(--vaani-paper)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.75rem",
                    }}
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
                        Governance Gate (No Auto-Deployment)
                      </span>
                      <StatusStamp status={selectedRun.approvalStatus} />
                    </div>

                    <Input
                      label="Operator Review Note (Optional)"
                      placeholder="e.g. Verified MCD improvement and zero clipping on A/B samples."
                      value={approvalNote}
                      onChange={(e) => setApprovalNote(e.target.value)}
                    />

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                      <Button
                        variant="primary-ink"
                        size="md"
                        loading={approvingRunId === selectedRun.id}
                        disabled={!canApproveSelectedRun}
                        onClick={() =>
                          void handleApproveOrReject(selectedRun.id, "APPROVED")
                        }
                      >
                        APPROVE CHECKPOINT
                      </Button>
                      <Button
                        variant="outline"
                        size="md"
                        loading={approvingRunId === selectedRun.id}
                        disabled={!canApproveSelectedRun}
                        onClick={() =>
                          void handleApproveOrReject(selectedRun.id, "REJECTED")
                        }
                      >
                        REJECT CHECKPOINT
                      </Button>
                    </div>
                  </div>
                </motion.div>
                ) : null}
              </AnimatePresence>
            </div>
          )}
        </div>
      </Panel>

      {/* 4. Model Registry & Deployment */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="red"
        indexTag="MODEL REGISTRY"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div>
            <h2
              className="vaani-font-display"
              style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
            >
              Model Registry &amp; Inference Deployment
            </h2>
            <p
              style={{
                margin: "0.25rem 0 0",
                fontSize: "0.8125rem",
                color: "var(--vaani-ink-muted)",
              }}
            >
              Inspect lifecycle states (DRAFT / EVALUATING / APPROVED / DEPLOYED) and promote approved Engine B checkpoints to live synthesis.
            </p>
          </div>

          <div className="vaani-model-cards">
            {models.map((model) => {
              const metrics = asRecord(model.metrics);
              const mcd = asNumber(metrics.mcdProxy);
              const snr = asNumber(metrics.snrDb);
              const rtf = asNumber(metrics.rtfLatency);
              const canDeploy =
                model.engineType === "ENGINE_A" ||
                model.status === "APPROVED" ||
                model.status === "DEPLOYED";

              return (
                <article key={model.id} className="vaani-model-card">
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <div>
                        <h3
                          className="vaani-font-display"
                          style={{ margin: 0, fontSize: "1rem", fontWeight: 700 }}
                        >
                          {model.displayName}
                        </h3>
                        <span
                          className="vaani-font-mono"
                          style={{ fontSize: "0.75rem", color: "var(--vaani-ink-muted)" }}
                        >
                          {model.slug} · v{model.version}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
                        <StatusStamp status={model.engineType} />
                        <StatusStamp status={model.status} />
                      </div>
                    </div>

                    {model.description ? (
                      <p
                        style={{
                          margin: 0,
                          fontSize: "0.8125rem",
                          color: "var(--vaani-ink-muted)",
                          lineHeight: 1.45,
                        }}
                      >
                        {model.description}
                      </p>
                    ) : null}

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.25rem" }}>
                      {model.supportedLanguages.map((lang) => (
                        <StatusStamp key={lang} status={lang} />
                      ))}
                    </div>

                    <div
                      className="vaani-font-mono vaani-tabular"
                      style={{ fontSize: "0.6875rem", color: "var(--vaani-ink-muted)" }}
                    >
                      {mcd !== null ? `MCD ${mcd.toFixed(2)} · ` : ""}
                      {snr !== null ? `SNR ${snr.toFixed(1)} dB · ` : ""}
                      {rtf !== null ? `RTF ${rtf.toFixed(2)}x` : ""}
                      {model.checksumSha256
                        ? ` · SHA ${model.checksumSha256.slice(0, 12)}...`
                        : ""}
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                      paddingTop: "0.625rem",
                      borderTop: "1px solid var(--vaani-rule)",
                    }}
                  >
                    <Badge
                      tone={model.status === "DEPLOYED" ? "green" : "neutral"}
                      variant="outline"
                    >
                      {model.status === "DEPLOYED"
                        ? "LIVE ON INFERENCE"
                        : model.status === "APPROVED"
                          ? "READY TO DEPLOY"
                          : "APPROVE RUN FIRST"}
                    </Badge>
                    <Button
                      variant={model.status === "DEPLOYED" ? "outline" : "primary-red"}
                      size="sm"
                      loading={deployingModelId === model.id}
                      disabled={!canDeploy}
                      onClick={() => void handleDeployModel(model)}
                    >
                      {model.status === "DEPLOYED"
                        ? "RE-REGISTER INFERENCE"
                        : "DEPLOY TO INFERENCE"}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </Panel>

      {/* 5. Recent Security Audit Events Log */}
      <Panel
        surface="surface"
        border="ink"
        topBarTone="ink"
        indexTag="AUDIT LOG"
        padding="md"
      >
        <div style={{ display: "flex", flexDirection: "column", gap: "0.875rem" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.75rem",
            }}
          >
            <div>
              <h2
                className="vaani-font-display"
                style={{ margin: 0, fontSize: "1.0625rem", fontWeight: 700 }}
              >
                Recent Security Audit Events
              </h2>
              <p
                style={{
                  margin: "0.25rem 0 0",
                  fontSize: "0.8125rem",
                  color: "var(--vaani-ink-muted)",
                }}
              >
                Immutable operational audit trail for training runs, model promotions, logins, and account actions.
              </p>
            </div>

            <div style={{ minWidth: "14rem" }}>
              <Select
                label="Filter by Action"
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
              >
                <option value="ALL">ALL ACTIONS ({auditEvents.length})</option>
                {uniqueAuditActions.map((act) => (
                  <option key={act} value={act}>
                    {act}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {filteredAuditEvents.length === 0 ? (
            <EmptyState
              title="No audit events match this filter"
              mark="triangle"
              markTone="ink"
            />
          ) : (
            <div className="vaani-modellab-table-wrap">
              <table className="vaani-modellab-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Action</th>
                    <th>Target</th>
                    <th>Actor</th>
                    <th>Metadata</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAuditEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="vaani-font-mono vaani-tabular">
                        {new Date(ev.createdAt).toLocaleString()}
                      </td>
                      <td>
                        <Badge tone="ink" variant="outline">
                          {ev.action}
                        </Badge>
                      </td>
                      <td className="vaani-font-mono">
                        {ev.targetType}:{ev.targetId.slice(0, 14)}
                      </td>
                      <td className="vaani-font-mono">
                        {ev.actorId ? ev.actorId.slice(0, 12) : "system"}
                      </td>
                      <td
                        className="vaani-font-mono"
                        style={{
                          fontSize: "0.75rem",
                          color: "var(--vaani-ink-muted)",
                          maxWidth: "24rem",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={JSON.stringify(ev.metadata)}
                      >
                        {JSON.stringify(ev.metadata)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
