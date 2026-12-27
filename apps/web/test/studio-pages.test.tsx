import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { App } from "../src/App";
import type {
  AdminAuditEventDto,
  AdminDatasetDto,
  AdminTrainingRunDto,
  CastDto,
  GenerationDto,
  MeResponse,
  ModelVersionDto,
  ProjectDto,
  UsageLedgerEntryDto,
  VoiceDto,
} from "../src/lib/api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_PEAKS = Array.from({ length: 32 }, (_, i) =>
  Number((0.25 + 0.65 * Math.abs(Math.sin(i * 0.35))).toFixed(3)),
);

const CREATOR_ME: MeResponse = {
  user: {
    id: "user_creator_1",
    email: "creator@vaani.studio",
    name: "Vaani Studio Creator",
    imageUrl: null,
    role: "USER",
    createdAt: "2026-12-25T10:00:00.000Z",
  },
  subscription: {
    id: "sub_1",
    plan: "CREATOR",
    status: "ACTIVE",
    monthlyCharQuota: 250000,
  },
  usage: {
    monthlyCharQuota: 250000,
    grantedChars: 250000,
    usedChars: 1200,
    reservedChars: 0,
    remainingChars: 248800,
  },
  authMode: "dev_bypass",
};

const ADMIN_ME: MeResponse = {
  user: {
    id: "user_admin_1",
    email: "admin@vaani.studio",
    name: "Vaani Platform Admin",
    imageUrl: null,
    role: "ADMIN",
    createdAt: "2026-12-25T10:00:00.000Z",
  },
  subscription: {
    id: "sub_2",
    plan: "ENTERPRISE",
    status: "ACTIVE",
    monthlyCharQuota: 2000000,
  },
  usage: {
    monthlyCharQuota: 2000000,
    grantedChars: 2000000,
    usedChars: 420,
    reservedChars: 0,
    remainingChars: 1999580,
  },
  authMode: "dev_bypass",
};

const PROVIDERS = {
  google: true,
  github: false,
  devSandboxEnabled: true,
  devSandboxAccounts: ["creator@vaani.studio", "admin@vaani.studio"],
};

const HEALTH = {
  status: "ok",
  service: "vaani-api",
  version: "0.1.0",
  checks: {
    postgres: true,
    redis: true,
    s3: true,
    inference: "ok",
    kokoroLoaded: true,
  },
  timestamp: "2026-12-25T12:00:00.000Z",
};

const VOICES: VoiceDto[] = [
  {
    id: "v_heart",
    slug: "af_heart",
    name: "Heart",
    displayName: "American Female - Heart",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "FEMALE",
    style: "Intimate & Natural",
    blendSpec: null,
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    id: "v_adam",
    slug: "am_adam",
    name: "Adam",
    displayName: "American Male - Adam",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Deep & Authoritative",
    blendSpec: null,
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    id: "v_michael",
    slug: "am_michael",
    name: "Michael",
    displayName: "American Male - Michael",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Confident Storyteller",
    blendSpec: null,
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    id: "v_manhwa",
    slug: "am_adam_michael",
    name: "YouTube Storyteller (Adam + Michael)",
    displayName: "YouTube Storyteller (60% Adam + 40% Michael)",
    engine: "ENGINE_A",
    language: "en-us",
    gender: "MALE",
    style: "Balanced Storytelling",
    blendSpec: [
      { voiceId: "am_adam", weight: 0.6 },
      { voiceId: "am_michael", weight: 0.4 },
    ],
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    id: "v_hindi",
    slug: "hf_alpha",
    name: "Alpha HI",
    displayName: "Hindi Female - Alpha",
    engine: "ENGINE_A",
    language: "hi",
    gender: "FEMALE",
    style: "Clear Studio",
    blendSpec: null,
    license: "Apache-2.0",
    isFeatured: true,
    isActive: true,
  },
  {
    id: "v_editorial",
    slug: "vaani_editorial_v1",
    name: "Vaani Editorial v1",
    displayName: "Vaani Editorial v1 (Fine-Tuned English)",
    engine: "ENGINE_B",
    language: "en-us",
    gender: "MALE",
    style: "Warm Studio Documentary",
    blendSpec: null,
    license: "Vaani-Consent-Verified-1.0",
    isFeatured: true,
    isActive: true,
  },
];

const MODELS = [
  {
    id: "model_kokoro",
    slug: "kokoro-82m-v1.0",
    engineType: "ENGINE_A",
    baseModel: "Kokoro-82M",
    version: "1.0.0",
    displayName: "Kokoro 82M v1.0",
    description: "Production multilingual ONNX speech synthesis engine.",
    supportedLanguages: ["en-us", "en-gb", "es", "fr-fr", "hi", "it", "ja", "pt-br", "cmn"],
    status: "DEPLOYED",
    storageKey: "models/engine-a/kokoro-v1.0.onnx",
    checksumSha256: null,
    metrics: { rtfLatency: 0.18 },
    trainingRunId: null,
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
  },
  {
    id: "model_eb_v1",
    slug: "vaani-acoustic-v1",
    engineType: "ENGINE_B",
    baseModel: "kokoro-82m-v1.0",
    version: "1.0.0",
    displayName: "Vaani Acoustic v1",
    description: "Fine-tuned studio editorial checkpoint.",
    supportedLanguages: ["en-us", "hi"],
    status: "DEPLOYED",
    storageKey: "models/engine-b/vaani-acoustic-v1/bundle.tar.gz",
    checksumSha256: "7d9f8c2e1b4a60f5c3d8e2a91b7c4d6e8f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c",
    metrics: { mcdProxy: 4.18, snrDb: 34.6, rtfLatency: 0.21 },
    trainingRunId: "run_v1",
    createdAt: "2026-12-20T10:00:00.000Z",
    updatedAt: "2026-12-20T10:00:00.000Z",
  },
  {
    id: "model_eb_v2",
    slug: "vaani-acoustic-v2-rc",
    engineType: "ENGINE_B",
    baseModel: "kokoro-82m-v1.0",
    version: "2.0.0-rc1",
    displayName: "Vaani Acoustic v2 RC",
    description: "Release candidate checkpoint pending approval.",
    supportedLanguages: ["en-us", "hi"],
    status: "EVALUATING",
    storageKey: "models/engine-b/vaani-acoustic-v2-rc/bundle.tar.gz",
    checksumSha256: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b",
    metrics: { mcdProxy: 3.92, snrDb: 35.4, rtfLatency: 0.22 },
    trainingRunId: "run_v2",
    createdAt: "2026-12-22T10:00:00.000Z",
    updatedAt: "2026-12-22T10:00:00.000Z",
  },
];

function createStatefulMock(options: { me?: MeResponse } = {}) {
  let me: MeResponse = structuredClone(options.me ?? CREATOR_ME);
  let projects: ProjectDto[] = [
    {
      id: "proj_manhwa",
      ownerId: me.user.id,
      name: "Manhwa Recap: Shadow Sovereign Ep. 1",
      description: "Fast-paced YouTube recap narration.",
      scriptText: "The dungeon gate flickers crimson across the threshold.",
      defaultVoiceId: "v_manhwa",
      defaultModelVersionId: "model_kokoro",
      castConfig: {
        narrator: {
          voiceId: "am_adam_michael",
          modelSlug: "kokoro-82m-v1.0",
          language: "en-us",
          speed: 1.07,
        },
        characters: [
          {
            name: "Jin-Woo",
            voiceId: "am_adam",
            engine: "ENGINE_A",
            language: "en-us",
            speed: 1.0,
            styleNote: "Low tension",
          },
        ],
      },
      createdAt: "2026-12-22T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:00.000Z",
    },
  ];
  let casts: CastDto[] = [
    {
      id: "cast_manhwa_1",
      projectId: "proj_manhwa",
      name: "Shadow Sovereign Main Cast",
      narratorConfig: {
        voiceId: "am_adam_michael",
        modelSlug: "kokoro-82m-v1.0",
        language: "en-us",
        speed: 1.07,
      },
      characters: [
        {
          name: "Jin-Woo",
          voiceId: "am_adam",
          engine: "ENGINE_A",
          language: "en-us",
          speed: 1.0,
          styleNote: "Low tension",
        },
      ],
      createdAt: "2026-12-22T10:00:00.000Z",
      updatedAt: "2026-12-22T10:00:00.000Z",
    },
  ];
  let generations: GenerationDto[] = [
    {
      id: "gen_completed_1",
      userId: me.user.id,
      projectId: "proj_manhwa",
      voiceId: "v_manhwa",
      modelVersionId: "model_kokoro",
      text: "Completed studio render sample line.",
      language: "en-us",
      speed: 1.0,
      format: "mp3",
      status: "COMPLETED",
      storageKey: "generations/gen_completed_1.mp3",
      contentType: "audio/mpeg",
      durationMs: 3200,
      waveformPeaks: SAMPLE_PEAKS,
      errorMessage: null,
      idempotencyKey: "idem-completed-1",
      audioUrl: "/api/generations/gen_completed_1/audio",
      createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:05.000Z",
      completedAt: "2026-12-24T10:00:05.000Z",
    },
    {
      id: "gen_queued_1",
      userId: me.user.id,
      projectId: "proj_manhwa",
      voiceId: "v_heart",
      modelVersionId: "model_kokoro",
      text: "Queued job waiting in worker.",
      language: "en-us",
      speed: 1.0,
      format: "wav",
      status: "QUEUED",
      storageKey: null,
      contentType: null,
      durationMs: null,
      waveformPeaks: null,
      errorMessage: null,
      idempotencyKey: "idem-queued-1",
      audioUrl: null,
      createdAt: "2026-12-25T10:00:00.000Z",
      updatedAt: "2026-12-25T10:00:00.000Z",
      completedAt: null,
    },
  ];
  let modelsState: ModelVersionDto[] = structuredClone(MODELS) as ModelVersionDto[];
  let trainingRuns: AdminTrainingRunDto[] = [
    {
      id: "run_v2",
      datasetId: "ds_1",
      baseModel: "kokoro-82m-v1.0",
      config: {
        runName: "vaani-acoustic-v2-rc",
        targetSlug: "vaani-acoustic-v2-rc",
        targetLanguage: "hi",
      },
      seed: 108,
      status: "EVALUATING",
      metrics: {
        epochsCompleted: 4,
        finalTrainLoss: 0.0361,
        finalValLoss: 0.0439,
        lossHistory: [
          { epoch: 1, trainLoss: 0.142, valLoss: 0.155 },
          { epoch: 2, trainLoss: 0.095, valLoss: 0.104 },
          { epoch: 3, trainLoss: 0.058, valLoss: 0.064 },
          { epoch: 4, trainLoss: 0.0361, valLoss: 0.0439 },
        ],
        mcdProxy: 3.92,
        spectralDistance: 0.128,
        loudnessLufs: -15.9,
        rmsDb: -18.1,
        snrDb: 35.4,
        rtfLatency: 0.22,
        durationSec: 15.8,
        baselineComparison: {
          engineA: {
            spectralDistance: 2.8364,
            mcdProxy: 8.2173,
            loudnessLufs: -18.346,
            rmsDb: -20.1,
            snrDb: 35.126,
            rtfLatency: 0.5838,
          },
          engineB: {
            spectralDistance: 0.128,
            mcdProxy: 3.92,
            loudnessLufs: -15.9,
            rmsDb: -18.1,
            snrDb: 35.4,
            rtfLatency: 0.22,
          },
          mcdImprovementPct: 52.3,
        },
      },
      sampleAudioKeys: [
        "models/engine-b/vaani-acoustic-v2-rc/run_v2/samples/eval_01_engine_a.wav",
        "models/engine-b/vaani-acoustic-v2-rc/run_v2/samples/eval_01_engine_b.wav",
      ],
      outputStorageKey: "models/engine-b/vaani-acoustic-v2-rc/bundle.tar.gz",
      checksumSha256: "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b",
      approvalStatus: "PENDING",
      createdById: ADMIN_ME.user.id,
      createdAt: "2026-12-22T10:00:00.000Z",
      updatedAt: "2026-12-22T10:00:00.000Z",
      completedAt: "2026-12-22T10:02:00.000Z",
    },
  ];
  const datasets: AdminDatasetDto[] = [
    {
      id: "ds_1",
      name: "vaani-multilingual-consent-v1",
      version: "1.0.0",
      license: "CC-BY-4.0-Consent-Verified",
      consentStatus: "VERIFIED",
      consentRecordKey: "datasets/vaani-multilingual-consent-v1/consent-record.json",
      storageKey: "datasets/vaani-multilingual-consent-v1/manifest.json",
      clipCount: 24,
      totalDurationSec: 180,
      languages: ["en-us", "hi"],
      createdAt: "2026-12-20T10:00:00.000Z",
      updatedAt: "2026-12-20T10:00:00.000Z",
    },
  ];
  const auditEvents: AdminAuditEventDto[] = [
    {
      id: "audit_1",
      actorId: ADMIN_ME.user.id,
      action: "SYSTEM_SEED_INITIALIZED",
      targetType: "Database",
      targetId: "vaani-v1",
      metadata: { voicesSeeded: 59 },
      ipAddress: "127.0.0.1",
      createdAt: "2026-12-20T10:00:00.000Z",
    },
  ];
  const usageEntries: UsageLedgerEntryDto[] = [
    {
      id: "ledger_1",
      userId: me.user.id,
      generationId: null,
      kind: "GRANT",
      characters: 250000,
      computeMs: 0,
      costMicrocents: 0,
      note: "Initial Creator monthly character grant",
      createdAt: "2026-12-20T10:00:00.000Z",
    },
    {
      id: "ledger_2",
      userId: me.user.id,
      generationId: "gen_completed_1",
      kind: "SETTLE",
      characters: 1200,
      computeMs: 480,
      costMicrocents: 18000,
      note: "Settled kokoro-82m-v1.0",
      createdAt: "2026-12-24T10:00:05.000Z",
    },
  ];

  let pollStep = 0;
  let capturedIdempotencyHeader: string | null = null;
  let deletedAccountCalled = false;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === "string" ? input : input.toString();
    const parsed = new URL(rawUrl, "http://localhost");
    const path = parsed.pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (path === "/health") return jsonResponse(HEALTH);
    if (path === "/api/auth/providers") return jsonResponse(PROVIDERS);
    if (path === "/api/auth/logout" && method === "POST") return jsonResponse({ ok: true });

    if (path === "/api/me" && method === "GET") return jsonResponse(me);
    if (path === "/api/me" && method === "PATCH") {
      me = {
        ...me,
        user: {
          ...me.user,
          name: typeof body.name === "string" ? body.name : me.user.name,
          imageUrl:
            body.imageUrl === null
              ? null
              : typeof body.imageUrl === "string"
                ? body.imageUrl
                : me.user.imageUrl,
        },
      };
      return jsonResponse(me);
    }

    if (path === "/api/usage") {
      return jsonResponse({
        balance: me.usage,
        computeMs: 480,
        subscription: me.subscription,
        entries: usageEntries,
      });
    }

    if (path === "/api/account/export") {
      return jsonResponse({
        exportedAt: "2026-12-25T15:00:00.000Z",
        user: me.user,
        subscription: me.subscription,
        projects,
        generations,
        usageLedger: usageEntries,
      });
    }

    if (path === "/api/account" && method === "DELETE") {
      deletedAccountCalled = true;
      return jsonResponse({ deleted: true, deletedAt: "2026-12-25T15:05:00.000Z" });
    }

    if (path === "/api/models") return jsonResponse({ models: modelsState, supportedLanguages: ["en-us", "hi"] });
    if (path === "/api/voices") return jsonResponse({ voices: VOICES, total: VOICES.length });

    if (path === "/api/public/audition" && method === "POST") {
      return jsonResponse(
        {
          key: "aud_abcdef1234567890abcdef1234567890",
          audioUrl: "/api/public/audition/aud_abcdef1234567890abcdef1234567890",
          contentType: "audio/mpeg",
          durationMs: 2800,
          waveformPeaks: SAMPLE_PEAKS,
          voiceId: String(body.voiceId ?? "af_heart"),
          modelVersion: "kokoro-82m-v1.0",
          expiresInSec: 900,
        },
        201,
      );
    }

    if (path === "/api/projects" && method === "GET") {
      return jsonResponse({ projects, total: projects.length });
    }
    if (path === "/api/projects" && method === "POST") {
      const created = {
        id: `proj_${projects.length + 1}`,
        ownerId: me.user.id,
        name: String(body.name ?? "Untitled"),
        description: typeof body.description === "string" ? body.description : null,
        scriptText: String(body.scriptText ?? ""),
        defaultVoiceId: typeof body.defaultVoiceId === "string" ? body.defaultVoiceId : null,
        defaultModelVersionId:
          typeof body.defaultModelVersionId === "string" ? body.defaultModelVersionId : null,
        castConfig: { narrator: { voiceId: "am_adam_michael", modelSlug: "kokoro-82m-v1.0", language: "en-us", speed: 1.0 }, characters: [] },
        createdAt: "2026-12-25T15:10:00.000Z",
        updatedAt: "2026-12-25T15:10:00.000Z",
      };
      projects = [created, ...projects];
      return jsonResponse(created, 201);
    }
    if (path.startsWith("/api/projects/") && path.endsWith("/casts") && method === "GET") {
      const pid = path.split("/")[3]!;
      return jsonResponse({ casts: casts.filter((c) => c.projectId === pid) });
    }
    if (path.startsWith("/api/projects/") && path.endsWith("/casts") && method === "POST") {
      const pid = path.split("/")[3]!;
      const created = {
        id: `cast_${casts.length + 1}`,
        projectId: pid,
        name: String(body.name ?? "New Cast"),
        narratorConfig: body.narratorConfig as typeof casts[number]["narratorConfig"],
        characters: (body.characters as typeof casts[number]["characters"]) ?? [],
        createdAt: "2026-12-25T15:12:00.000Z",
        updatedAt: "2026-12-25T15:12:00.000Z",
      };
      casts = [...casts, created];
      return jsonResponse(created, 201);
    }
    if (path.startsWith("/api/projects/") && method === "PATCH") {
      const pid = path.split("/")[3]!;
      projects = projects.map((p) =>
        p.id === pid
          ? {
              ...p,
              ...body,
              updatedAt: "2026-12-25T15:15:00.000Z",
            }
          : p,
      );
      return jsonResponse(projects.find((p) => p.id === pid));
    }

    if (path === "/api/generations" && method === "GET") {
      const statusParam = parsed.searchParams.get("status");
      const qParam = parsed.searchParams.get("q")?.toLowerCase() ?? "";
      const filtered = generations.filter((g) => {
        if (statusParam && g.status !== statusParam) return false;
        if (qParam && !g.text.toLowerCase().includes(qParam)) return false;
        return true;
      });
      return jsonResponse({ generations: filtered, total: filtered.length });
    }
    if (path === "/api/generations" && method === "POST") {
      const headers = new Headers(init?.headers);
      capturedIdempotencyHeader = headers.get("Idempotency-Key");
      pollStep = 0;
      const created: GenerationDto = {
        id: `gen_new_${generations.length + 1}`,
        userId: me.user.id,
        projectId: typeof body.projectId === "string" ? body.projectId : null,
        voiceId: String(body.voiceId ?? "am_adam_michael"),
        modelVersionId: String(body.modelVersionId ?? "model_kokoro"),
        text: String(body.text ?? ""),
        language: String(body.language ?? "en-us"),
        speed: Number(body.speed ?? 1.0),
        format: body.format === "wav" ? "wav" : "mp3",
        status: "QUEUED",
        storageKey: null,
        contentType: null,
        durationMs: null,
        waveformPeaks: null,
        errorMessage: null,
        idempotencyKey: String(body.idempotencyKey ?? "idem-gen"),
        audioUrl: null,
        createdAt: "2026-12-25T16:00:00.000Z",
        updatedAt: "2026-12-25T16:00:00.000Z",
        completedAt: null,
      };
      generations = [created, ...generations];
      return jsonResponse(created, 201);
    }
    if (path.startsWith("/api/generations/") && path.endsWith("/cancel") && method === "POST") {
      const id = path.split("/")[3]!;
      generations = generations.map((g) =>
        g.id === id ? { ...g, status: "CANCELLED", errorMessage: "Cancelled by user" } : g,
      );
      return jsonResponse(generations.find((g) => g.id === id));
    }
    if (path.startsWith("/api/generations/") && method === "GET") {
      const id = path.split("/")[3]!;
      pollStep += 1;
      generations = generations.map((g) => {
        if (g.id !== id) return g;
        if (pollStep === 1) return { ...g, status: "PROCESSING" };
        return {
          ...g,
          status: "COMPLETED",
          storageKey: `generations/${g.id}.${g.format}`,
          contentType: g.format === "wav" ? "audio/wav" : "audio/mpeg",
          durationMs: 4100,
          waveformPeaks: SAMPLE_PEAKS,
          audioUrl: `/api/generations/${g.id}/audio`,
          completedAt: "2026-12-25T16:00:04.000Z",
        };
      });
      return jsonResponse(generations.find((g) => g.id === id));
    }
    if (path.startsWith("/api/generations/") && method === "DELETE") {
      const id = path.split("/")[3]!;
      generations = generations.filter((g) => g.id !== id);
      return jsonResponse({ deleted: true, id });
    }

    // Admin / Model Lab
    if (path === "/api/admin/datasets") return jsonResponse({ datasets });
    if (path === "/api/admin/training-runs" && method === "GET") {
      return jsonResponse({ trainingRuns });
    }
    if (path === "/api/admin/training-runs" && method === "POST") {
      const cfg = (body.config as Record<string, unknown>) ?? {};
      const created: AdminTrainingRunDto = {
        id: `run_custom_${trainingRuns.length + 1}`,
        datasetId: String(body.datasetId ?? "ds_1"),
        baseModel: String(body.baseModel ?? "kokoro-82m-v1.0"),
        config: cfg,
        seed: Number(body.seed ?? 42),
        status: "COMPLETED",
        metrics: trainingRuns[0]!.metrics,
        sampleAudioKeys: trainingRuns[0]!.sampleAudioKeys,
        outputStorageKey: `models/engine-b/${String(cfg.targetSlug ?? "custom")}/bundle.tar.gz`,
        checksumSha256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        approvalStatus: "PENDING",
        createdById: ADMIN_ME.user.id,
        createdAt: "2026-12-25T16:30:00.000Z",
        updatedAt: "2026-12-25T16:31:00.000Z",
        completedAt: "2026-12-25T16:31:00.000Z",
      };
      trainingRuns = [created, ...trainingRuns];
      return jsonResponse(created, 201);
    }
    if (path.startsWith("/api/admin/training-runs/") && path.endsWith("/approve") && method === "POST") {
      const runId = path.split("/")[4]!;
      const decision: "APPROVED" | "REJECTED" =
        body.decision === "REJECTED" ? "REJECTED" : "APPROVED";
      trainingRuns = trainingRuns.map((r) =>
        r.id === runId ? { ...r, approvalStatus: decision } : r,
      );
      modelsState = modelsState.map((m) =>
        m.trainingRunId === runId ? { ...m, status: "APPROVED" } : m,
      );
      return jsonResponse({
        trainingRun: trainingRuns.find((r) => r.id === runId),
        modelVersion: modelsState.find((m) => m.trainingRunId === runId) ?? null,
        voice: null,
      });
    }
    if (path === "/api/admin/models") return jsonResponse({ models: modelsState });
    if (path.startsWith("/api/admin/models/") && path.endsWith("/deploy") && method === "POST") {
      const modelId = path.split("/")[4]!;
      modelsState = modelsState.map((m) =>
        m.id === modelId || m.slug === modelId ? { ...m, status: "DEPLOYED" } : m,
      );
      const deployed = modelsState.find((m) => m.id === modelId || m.slug === modelId)!;
      return jsonResponse({
        model: deployed,
        voice: null,
        registration: { registered: true, slug: deployed.slug, engineType: deployed.engineType },
      });
    }
    if (path === "/api/admin/audit-events") {
      return jsonResponse({ events: auditEvents, total: auditEvents.length });
    }

    return jsonResponse({ error: { code: "NOT_FOUND", message: `Unhandled ${method} ${path}` } }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    getIdempotencyHeader: () => capturedIdempotencyHeader,
    wasAccountDeleted: () => deletedAccountCalled,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Vaani Web Phase 3b Studio & Governance Pages", () => {
  it("prefills StudioPage from URL params, runs idempotent synthesis polling, and docks WaveformPlayer", async () => {
    const mock = createStatefulMock();

    render(
      <MemoryRouter initialEntries={["/studio?voice=am_adam_michael&projectId=proj_manhwa"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Speech Synthesis & Cast Workspace" }),
      ).toBeInTheDocument();
      expect(screen.getByDisplayValue(/flickers crimson across the threshold/i)).toBeInTheDocument();
      expect(screen.getByText("Jin-Woo")).toBeInTheDocument();
    });

    // Blend visualization loaded
    expect(screen.getByText(/60% am_adam \+ 40% am_michael/i)).toBeInTheDocument();

    // Insert speaker cue
    const cueButtons = screen.getAllByRole("button", { name: "Insert Cue" });
    fireEvent.click(cueButtons[1]!);
    expect(screen.getByDisplayValue(/\[Jin-Woo\]:/i)).toBeInTheDocument();

    // Toggle Custom Blend Builder
    fireEvent.click(screen.getByRole("button", { name: "Custom Blend Builder" }));
    expect(screen.getByLabelText("Custom voice blend builder")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close Custom Blend" }));

    // Trigger idempotent generation and wait for polling QUEUED -> PROCESSING -> COMPLETED
    fireEvent.click(screen.getByRole("button", { name: /GENERATE AUDIO/i }));

    await waitFor(() => {
      expect(mock.getIdempotencyHeader()).toBeTruthy();
    });

    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: "Dock to Transport Bar" })).toBeInTheDocument();
      },
      { timeout: 4000 },
    );

    // Dock to global CompactAudioTransport
    fireEvent.click(screen.getByRole("button", { name: "Dock to Transport Bar" }));
    expect(
      screen.getByRole("complementary", { name: "Global audio transport" }),
    ).toBeInTheDocument();
  });

  it("filters Voice Library across languages and Manhwa blends, auditions inline, and links to Studio", async () => {
    createStatefulMock();

    render(
      <MemoryRouter initialEntries={["/voices"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("Multilingual Voice Library")).toBeInTheDocument();
      expect(screen.getByText("am_adam_michael")).toBeInTheDocument();
    });

    // Manhwa Blends Only toggle
    fireEvent.click(screen.getByRole("button", { name: "Manhwa Blends Only" }));
    expect(screen.getByText("am_adam_michael")).toBeInTheDocument();
    expect(screen.queryByText("hf_alpha")).not.toBeInTheDocument();

    // Inline 1-click audition
    fireEvent.click(screen.getByRole("button", { name: /Audition/i }));
    await waitFor(() => {
      expect(screen.getByText("INLINE AUDITION")).toBeInTheDocument();
    });

    // Reset filter and filter by HI
    fireEvent.click(screen.getByRole("button", { name: "Manhwa Blends Only" }));
    fireEvent.click(screen.getByRole("button", { name: "HI" }));
    expect(screen.getByText("hf_alpha")).toBeInTheDocument();

    // Studio handoff link preserves voice param
    const studioLinks = screen.getAllByRole("link", { name: /Use in Studio/i });
    expect(studioLinks[0]).toHaveAttribute(
      "href",
      expect.stringContaining("/studio?voice="),
    );
  });

  it("handles /history generation actions and /projects project & cast CRUD", async () => {
    createStatefulMock();

    const { unmount } = render(
      <MemoryRouter initialEntries={["/history"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Audio Generation History" })).toBeInTheDocument();
      expect(screen.getByText("Completed studio render sample line.")).toBeInTheDocument();
    });

    // Cancel queued job
    fireEvent.click(screen.getByRole("button", { name: "Cancel Job" }));
    await waitFor(() => {
      expect(screen.getByText("Generation job cancelled")).toBeInTheDocument();
    });

    // Expand inline WaveformPlayer
    fireEvent.click(screen.getByRole("button", { name: /Play Waveform/i }));
    expect(screen.getByRole("slider", { name: "Audio playback position" })).toBeInTheDocument();

    unmount();

    // Now test /projects route via App -> StudioPage -> ProjectsWorkspace
    render(
      <MemoryRouter initialEntries={["/projects"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Project & Cast Workspaces" })).toBeInTheDocument();
      expect(screen.getByText("Shadow Sovereign Main Cast")).toBeInTheDocument();
    });

    // Open Create Project Modal and create new project
    fireEvent.click(screen.getByRole("button", { name: "New Project +" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Project Name/i), {
      target: { value: "Hindi Documentary Episode 2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create Project" }));

    await waitFor(() => {
      expect(screen.getByText(/Project "Hindi Documentary Episode 2" created/i)).toBeInTheDocument();
    });
  });

  it("supports Model Lab datasets, training launch, LossCurveChart, A/B samples, approval, and deployment", async () => {
    createStatefulMock({ me: ADMIN_ME });

    render(
      <MemoryRouter initialEntries={["/model-lab"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Engine B Fine-Tuning & Governance" }),
      ).toBeInTheDocument();
      expect(screen.getByText("vaani-multilingual-consent-v1")).toBeInTheDocument();
    });

    // LossCurveChart + SpecTable + SHA-256 + A/B WAV samples rendered
    expect(screen.getByText("TRAIN 0.0361")).toBeInTheDocument();
    expect(screen.getByText("Spectral Distance")).toBeInTheDocument();
    expect(screen.getByText("MCD Proxy")).toBeInTheDocument();
    expect(screen.getByText("eval_01_engine_a.wav")).toBeInTheDocument();
    expect(screen.getByText("eval_01_engine_b.wav")).toBeInTheDocument();

    // Launch training run with vaani_hindi_warm_v1 preset
    fireEvent.click(screen.getByRole("button", { name: /vaani_hindi_warm_v1/i }));
    fireEvent.click(screen.getByRole("button", { name: /LAUNCH TRAINING RUN/i }));

    await waitFor(() => {
      expect(screen.getByText(/Training run queued/i)).toBeInTheDocument();
    });

    // Select seeded run_v2 candidate, approve checkpoint, and deploy model
    const runButtons = screen.getAllByRole("button", { name: /vaani-acoustic-v2-rc/i });
    fireEvent.click(runButtons[0]!);
    fireEvent.click(screen.getByRole("button", { name: "APPROVE CHECKPOINT" }));
    await waitFor(() => {
      expect(screen.getByText(/APPROVED/i, { selector: "p.vaani-toast__title" })).toBeInTheDocument();
    });

    const deployButtons = screen.getAllByRole("button", { name: "DEPLOY TO INFERENCE" });
    expect(deployButtons.length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(deployButtons[0]).not.toBeDisabled();
    });
    fireEvent.click(deployButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/DEPLOYED to Inference/i)).toBeInTheDocument();
    });
  });

  it("updates Account profile, displays Usage Ledger, exports JSON, and requires typed DELETE confirmation", async () => {
    const mock = createStatefulMock();

    render(
      <MemoryRouter initialEntries={["/account"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Profile, Quota & Audit Ledger" }),
      ).toBeInTheDocument();
      expect(screen.getByText("Initial Creator monthly character grant")).toBeInTheDocument();
    });

    // Update profile
    fireEvent.change(screen.getByLabelText("Display Name"), {
      target: { value: "Akshat Studio Lead" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save Profile" }));
    await waitFor(() => {
      expect(screen.getByText("Account profile updated")).toBeInTheDocument();
    });

    // Export JSON
    fireEvent.click(screen.getByRole("button", { name: /Export Account JSON/i }));
    await waitFor(() => {
      expect(screen.getByText("Account JSON export generated")).toBeInTheDocument();
    });

    // Typed DELETE confirmation modal
    fireEvent.click(screen.getByRole("button", { name: "Delete Account..." }));
    const dialog = screen.getByRole("dialog");
    const confirmDeleteBtn = within(dialog).getByRole("button", {
      name: "Confirm Permanent Deletion",
    });
    expect(confirmDeleteBtn).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText(/Type DELETE to confirm/i), {
      target: { value: "DELETE" },
    });
    expect(confirmDeleteBtn).not.toBeDisabled();

    fireEvent.click(confirmDeleteBtn);
    await waitFor(() => {
      expect(mock.wasAccountDeleted()).toBe(true);
    });
  });
});
