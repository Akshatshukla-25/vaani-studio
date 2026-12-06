import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";
import { Prisma, PrismaClient } from "@prisma/client";
import { ALL_SEED_VOICES } from "@vaani/contracts";

function ensureEnvLoaded(): void {
  if (process.env.DATABASE_URL) {
    return;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../../.env"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(process.cwd(), "../../.env"),
  ];
  for (const envPath of candidates) {
    if (existsSync(envPath)) {
      loadDotenv({ path: envPath });
      if (process.env.DATABASE_URL) {
        return;
      }
    }
  }
}

ensureEnvLoaded();

const prisma = new PrismaClient();

const SEED_IDS = {
  creatorGrant: "seed-grant-creator-initial",
  adminGrant: "seed-grant-admin-initial",
  trainingRunV1: "seed-training-run-vaani-acoustic-v1",
  trainingRunV2Rc: "seed-training-run-vaani-acoustic-v2-rc",
  projectManhwa: "seed-project-manhwa-recap",
  projectHindi: "seed-project-hindi-editorial",
  castManhwa: "seed-cast-manhwa-recap",
  castHindi: "seed-cast-hindi-editorial",
  auditInit: "seed-audit-initial-baseline",
} as const;

export async function runSeed(): Promise<void> {
  // 1. Seed all 59 voices (54 Kokoro v1.0 + 3 Aniflow blends + 2 Engine B voices)
  const voiceBySlug = new Map<string, { id: string; slug: string }>();
  for (const voice of ALL_SEED_VOICES) {
    const saved = await prisma.voice.upsert({
      where: { slug: voice.slug },
      update: {
        name: voice.name,
        displayName: voice.displayName,
        engine: voice.engine,
        language: voice.language,
        gender: voice.gender,
        style: voice.style,
        blendSpec:
          voice.blendSpec === null
            ? Prisma.JsonNull
            : (voice.blendSpec as unknown as Prisma.InputJsonValue),
        license: voice.license,
        isFeatured: voice.isFeatured,
        isActive: voice.isActive,
      },
      create: {
        slug: voice.slug,
        name: voice.name,
        displayName: voice.displayName,
        engine: voice.engine,
        language: voice.language,
        gender: voice.gender,
        style: voice.style,
        blendSpec:
          voice.blendSpec === null
            ? Prisma.JsonNull
            : (voice.blendSpec as unknown as Prisma.InputJsonValue),
        license: voice.license,
        isFeatured: voice.isFeatured,
        isActive: voice.isActive,
      },
      select: { id: true, slug: true },
    });
    voiceBySlug.set(saved.slug, saved);
  }

  // 2. Seed Creator (USER) and Admin (ADMIN) accounts
  const creatorUser = await prisma.user.upsert({
    where: { email: "creator@vaani.studio" },
    update: {
      name: "Vaani Studio Creator",
      role: "USER",
      deletedAt: null,
    },
    create: {
      email: "creator@vaani.studio",
      name: "Vaani Studio Creator",
      role: "USER",
    },
  });

  const adminUser = await prisma.user.upsert({
    where: { email: "admin@vaani.studio" },
    update: {
      name: "Vaani Platform Admin",
      role: "ADMIN",
      deletedAt: null,
    },
    create: {
      email: "admin@vaani.studio",
      name: "Vaani Platform Admin",
      role: "ADMIN",
    },
  });

  // 3. Seed Subscriptions & Initial UsageLedger GRANT entries
  await prisma.subscription.upsert({
    where: { userId: creatorUser.id },
    update: {
      plan: "CREATOR",
      status: "ACTIVE",
      monthlyCharQuota: 250_000,
    },
    create: {
      userId: creatorUser.id,
      plan: "CREATOR",
      status: "ACTIVE",
      monthlyCharQuota: 250_000,
    },
  });

  await prisma.subscription.upsert({
    where: { userId: adminUser.id },
    update: {
      plan: "ENTERPRISE",
      status: "ACTIVE",
      monthlyCharQuota: 2_000_000,
    },
    create: {
      userId: adminUser.id,
      plan: "ENTERPRISE",
      status: "ACTIVE",
      monthlyCharQuota: 2_000_000,
    },
  });

  await prisma.usageLedger.upsert({
    where: { id: SEED_IDS.creatorGrant },
    update: {
      userId: creatorUser.id,
      kind: "GRANT",
      characters: 250_000,
      note: "Initial Creator monthly character grant",
    },
    create: {
      id: SEED_IDS.creatorGrant,
      userId: creatorUser.id,
      kind: "GRANT",
      characters: 250_000,
      computeMs: 0,
      costMicrocents: 0,
      note: "Initial Creator monthly character grant",
    },
  });

  await prisma.usageLedger.upsert({
    where: { id: SEED_IDS.adminGrant },
    update: {
      userId: adminUser.id,
      kind: "GRANT",
      characters: 2_000_000,
      note: "Initial Enterprise Admin character grant",
    },
    create: {
      id: SEED_IDS.adminGrant,
      userId: adminUser.id,
      kind: "GRANT",
      characters: 2_000_000,
      computeMs: 0,
      costMicrocents: 0,
      note: "Initial Enterprise Admin character grant",
    },
  });

  // 4. Seed Consent-Verified Dataset
  const dataset = await prisma.dataset.upsert({
    where: {
      name_version: {
        name: "vaani-multilingual-consent-v1",
        version: "1.0.0",
      },
    },
    update: {
      license: "CC-BY-4.0-Consent-Verified",
      consentStatus: "VERIFIED",
      consentRecordKey:
        "datasets/vaani-multilingual-consent-v1/consent-record.json",
      storageKey: "datasets/vaani-multilingual-consent-v1/manifest.json",
      clipCount: 24,
      totalDurationSec: 180.0,
      languages: ["en-us", "hi"],
    },
    create: {
      name: "vaani-multilingual-consent-v1",
      version: "1.0.0",
      license: "CC-BY-4.0-Consent-Verified",
      consentStatus: "VERIFIED",
      consentRecordKey:
        "datasets/vaani-multilingual-consent-v1/consent-record.json",
      storageKey: "datasets/vaani-multilingual-consent-v1/manifest.json",
      clipCount: 24,
      totalDurationSec: 180.0,
      languages: ["en-us", "hi"],
    },
  });

  // 5. Seed Sample TrainingRuns (one approved deployed run, one pending evaluation candidate)
  const v1SampleAudioKeys = [
    "models/engine-b/vaani-acoustic-v1/baseline/samples/eval_en_01_engine_a.wav",
    "models/engine-b/vaani-acoustic-v1/baseline/samples/eval_en_01_engine_b.wav",
  ];
  const v1OutputStorageKey =
    "models/engine-b/vaani-acoustic-v1/baseline/bundle.tar.gz";
  const v1ChecksumSha256 =
    "79787d467a29c68ac4b96b91a787d1eac3989997c87052ef3c5646d8166bcb1f";
  const v1Config = {
    runName: "vaani-acoustic-v1-editorial",
    datasetName: "vaani-multilingual-consent-v1",
    datasetVersion: "1.0.0",
    baseModel: "kokoro-82m-v1.0",
    baseVoice: "am_adam",
    targetSlug: "vaani-acoustic-v1",
    displayName: "Vaani Acoustic v1",
    targetLanguage: "en-us",
    seed: 42,
    epochs: 45,
    learningRate: 0.025,
    batchSize: 8,
    styleRegularization: 0.01,
    spectralTargetWeight: 0.5,
    device: "cpu",
  };
  const v1Metrics = {
    epochsCompleted: 45,
    finalTrainLoss: 0.387651,
    finalValLoss: 0.373741,
    lossHistory: [
      { epoch: 1, trainLoss: 0.9421, valLoss: 0.9184 },
      { epoch: 5, trainLoss: 0.7642, valLoss: 0.7495 },
      { epoch: 10, trainLoss: 0.6285, valLoss: 0.6148 },
      { epoch: 15, trainLoss: 0.5419, valLoss: 0.5292 },
      { epoch: 20, trainLoss: 0.4832, valLoss: 0.4716 },
      { epoch: 25, trainLoss: 0.4437, valLoss: 0.4319 },
      { epoch: 30, trainLoss: 0.4178, valLoss: 0.4054 },
      { epoch: 35, trainLoss: 0.4009, valLoss: 0.3881 },
      { epoch: 40, trainLoss: 0.3918, valLoss: 0.3782 },
      { epoch: 45, trainLoss: 0.387651, valLoss: 0.373741 },
    ],
    mcdProxy: 5.9986,
    spectralDistance: 1.1449,
    loudnessLufs: -17.721,
    rmsDb: -17.413,
    snrDb: 34.344,
    rtfLatency: 0.6337,
    durationSec: 12.4,
    baselineComparison: {
      engineA: {
        spectralDistance: 2.8364,
        mcdProxy: 8.2173,
        loudnessLufs: -18.346,
        rmsDb: -18.199,
        snrDb: 35.126,
        rtfLatency: 0.5838,
      },
      engineB: {
        spectralDistance: 1.1449,
        mcdProxy: 5.9986,
        loudnessLufs: -17.721,
        rmsDb: -17.413,
        snrDb: 34.344,
        rtfLatency: 0.6337,
      },
      mcdImprovementPct: 27.0,
      spectralImprovementPct: 59.64,
    },
  };

  const trainingRunV1 = await prisma.trainingRun.upsert({
    where: { id: SEED_IDS.trainingRunV1 },
    update: {
      datasetId: dataset.id,
      baseModel: "kokoro-82m-v1.0",
      seed: 42,
      status: "COMPLETED",
      approvalStatus: "APPROVED",
      createdById: adminUser.id,
      outputStorageKey: v1OutputStorageKey,
      checksumSha256: v1ChecksumSha256,
      sampleAudioKeys: v1SampleAudioKeys,
      config: v1Config,
      metrics: v1Metrics,
      completedAt: new Date("2026-12-20T10:00:00.000Z"),
    },
    create: {
      id: SEED_IDS.trainingRunV1,
      datasetId: dataset.id,
      baseModel: "kokoro-82m-v1.0",
      seed: 42,
      status: "COMPLETED",
      approvalStatus: "APPROVED",
      createdById: adminUser.id,
      outputStorageKey: v1OutputStorageKey,
      checksumSha256: v1ChecksumSha256,
      sampleAudioKeys: v1SampleAudioKeys,
      config: v1Config,
      metrics: v1Metrics,
      completedAt: new Date("2026-12-20T10:00:00.000Z"),
    },
  });

  const v2OutputStorageKey =
    "models/engine-b/vaani-acoustic-v2-rc/seed-training-run-vaani-acoustic-v2-rc/bundle.tar.gz";
  const v2ChecksumSha256 =
    "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b";
  const v2Config = {
    runName: "vaani-acoustic-v2-rc-hindi-editorial",
    datasetName: "vaani-multilingual-consent-v1",
    datasetVersion: "1.0.0",
    baseModel: "kokoro-82m-v1.0",
    baseVoice: "hf_alpha",
    targetSlug: "vaani-acoustic-v2-rc",
    displayName: "Vaani Acoustic v2 RC",
    targetLanguage: "hi",
    seed: 108,
    epochs: 50,
    learningRate: 0.02,
    batchSize: 8,
    styleRegularization: 0.015,
    spectralTargetWeight: 0.6,
    device: "cpu",
  };
  const v2Metrics = {
    epochsCompleted: 50,
    finalTrainLoss: 0.0361,
    finalValLoss: 0.0439,
    lossHistory: [
      { epoch: 1, trainLoss: 0.412, valLoss: 0.438 },
      { epoch: 10, trainLoss: 0.224, valLoss: 0.249 },
      { epoch: 20, trainLoss: 0.129, valLoss: 0.148 },
      { epoch: 30, trainLoss: 0.078, valLoss: 0.092 },
      { epoch: 40, trainLoss: 0.049, valLoss: 0.059 },
      { epoch: 50, trainLoss: 0.0361, valLoss: 0.0439 },
    ],
    mcdProxy: 3.92,
    spectralDistance: 0.128,
    loudnessLufs: -15.9,
    rmsDb: -18.1,
    snrDb: 35.4,
    rtfLatency: 0.22,
    durationSec: 15.8,
  };

  const trainingRunV2Rc = await prisma.trainingRun.upsert({
    where: { id: SEED_IDS.trainingRunV2Rc },
    update: {
      datasetId: dataset.id,
      baseModel: "kokoro-82m-v1.0",
      seed: 108,
      status: "EVALUATING",
      approvalStatus: "PENDING",
      createdById: adminUser.id,
      outputStorageKey: v2OutputStorageKey,
      checksumSha256: v2ChecksumSha256,
      sampleAudioKeys: [],
      config: v2Config,
      metrics: v2Metrics,
    },
    create: {
      id: SEED_IDS.trainingRunV2Rc,
      datasetId: dataset.id,
      baseModel: "kokoro-82m-v1.0",
      seed: 108,
      status: "EVALUATING",
      approvalStatus: "PENDING",
      createdById: adminUser.id,
      outputStorageKey: v2OutputStorageKey,
      checksumSha256: v2ChecksumSha256,
      sampleAudioKeys: [],
      config: v2Config,
      metrics: v2Metrics,
    },
  });

  // 6. Seed Engine A + Engine B ModelVersions
  const kokoroModel = await prisma.modelVersion.upsert({
    where: { slug: "kokoro-82m-v1.0" },
    update: {
      engineType: "ENGINE_A",
      baseModel: "Kokoro-82M",
      version: "1.0.0",
      displayName: "Kokoro 82M v1.0",
      description:
        "Production multilingual ONNX speech synthesis engine supporting all 54 Kokoro v1.0 voices and custom speaker blends.",
      supportedLanguages: [
        "en-us",
        "en-gb",
        "es",
        "fr-fr",
        "hi",
        "it",
        "ja",
        "pt-br",
        "cmn",
      ],
      status: "DEPLOYED",
    },
    create: {
      slug: "kokoro-82m-v1.0",
      engineType: "ENGINE_A",
      baseModel: "Kokoro-82M",
      version: "1.0.0",
      displayName: "Kokoro 82M v1.0",
      description:
        "Production multilingual ONNX speech synthesis engine supporting all 54 Kokoro v1.0 voices and custom speaker blends.",
      supportedLanguages: [
        "en-us",
        "en-gb",
        "es",
        "fr-fr",
        "hi",
        "it",
        "ja",
        "pt-br",
        "cmn",
      ],
      status: "DEPLOYED",
      storageKey: "models/engine-a/kokoro-v1.0.onnx",
      metrics: {
        rtfLatency: 0.18,
        sampleRateHz: 24000,
        parametersMillions: 82,
      },
    },
  });

  const engineBV1Model = await prisma.modelVersion.upsert({
    where: { slug: "vaani-acoustic-v1" },
    update: {
      engineType: "ENGINE_B",
      baseModel: "kokoro-82m-v1.0",
      version: "1.0.0",
      displayName: "Vaani Acoustic v1",
      description:
        "Fine-tuned 256-dim speaker-style adaptation with studio editorial spectral shaping.",
      supportedLanguages: ["en-us", "hi"],
      status: "DEPLOYED",
      storageKey: v1OutputStorageKey,
      checksumSha256: trainingRunV1.checksumSha256,
      metrics: {
        mcdProxy: 5.9986,
        spectralDistance: 1.1449,
        snrDb: 34.344,
        rtfLatency: 0.6337,
      },
      trainingRunId: trainingRunV1.id,
    },
    create: {
      slug: "vaani-acoustic-v1",
      engineType: "ENGINE_B",
      baseModel: "kokoro-82m-v1.0",
      version: "1.0.0",
      displayName: "Vaani Acoustic v1",
      description:
        "Fine-tuned 256-dim speaker-style adaptation with studio editorial spectral shaping.",
      supportedLanguages: ["en-us", "hi"],
      status: "DEPLOYED",
      storageKey: v1OutputStorageKey,
      checksumSha256: trainingRunV1.checksumSha256,
      metrics: {
        mcdProxy: 5.9986,
        spectralDistance: 1.1449,
        snrDb: 34.344,
        rtfLatency: 0.6337,
      },
      trainingRunId: trainingRunV1.id,
    },
  });

  await prisma.modelVersion.upsert({
    where: { slug: "vaani-acoustic-v2-rc" },
    update: {
      engineType: "ENGINE_B",
      baseModel: "kokoro-82m-v1.0",
      version: "2.0.0-rc1",
      displayName: "Vaani Acoustic v2 (Release Candidate)",
      description:
        "Candidate bilingual English + Hindi acoustic checkpoint undergoing A/B blind evaluation.",
      supportedLanguages: ["en-us", "hi"],
      status: "EVALUATING",
      storageKey: v2OutputStorageKey,
      checksumSha256: trainingRunV2Rc.checksumSha256,
      trainingRunId: trainingRunV2Rc.id,
    },
    create: {
      slug: "vaani-acoustic-v2-rc",
      engineType: "ENGINE_B",
      baseModel: "kokoro-82m-v1.0",
      version: "2.0.0-rc1",
      displayName: "Vaani Acoustic v2 (Release Candidate)",
      description:
        "Candidate bilingual English + Hindi acoustic checkpoint undergoing A/B blind evaluation.",
      supportedLanguages: ["en-us", "hi"],
      status: "EVALUATING",
      storageKey: v2OutputStorageKey,
      checksumSha256: trainingRunV2Rc.checksumSha256,
      metrics: {
        mcdProxy: 3.92,
        snrDb: 35.4,
        rtfLatency: 0.22,
      },
      trainingRunId: trainingRunV2Rc.id,
    },
  });

  // 7. Seed 2 sample Projects + Casts for creator@vaani.studio
  const manhwaVoice = voiceBySlug.get("am_adam_michael");
  const hindiVoice = voiceBySlug.get("vaani_hindi_warm_v1");

  const manhwaCastConfig = {
    narrator: {
      voiceId: "am_adam_michael",
      modelSlug: "kokoro-82m-v1.0",
      language: "en-us",
      speed: 1.07,
    },
    characters: [
      {
        name: "Jin-Woo",
        voiceId: "am_fenrir",
        engine: "ENGINE_A",
        language: "en-us",
        speed: 1.0,
        styleNote: "Low, controlled tension",
      },
      {
        name: "Guild Master",
        voiceId: "bm_george",
        engine: "ENGINE_A",
        language: "en-gb",
        speed: 0.96,
        styleNote: "Measured authority",
      },
      {
        name: "System Alert",
        voiceId: "af_nicole",
        engine: "ENGINE_A",
        language: "en-us",
        speed: 1.04,
        styleNote: "Crisp synthetic whisper",
      },
    ],
  };

  const projectManhwa = await prisma.project.upsert({
    where: { id: SEED_IDS.projectManhwa },
    update: {
      ownerId: creatorUser.id,
      name: "Manhwa Recap: Shadow Sovereign Ep. 1",
      description:
        "Fast-paced YouTube recap narration using the 60/40 Adam + Michael storyteller blend and multi-character cast.",
      defaultVoiceId: manhwaVoice?.id ?? null,
      defaultModelVersionId: kokoroModel.id,
      castConfig: manhwaCastConfig,
    },
    create: {
      id: SEED_IDS.projectManhwa,
      ownerId: creatorUser.id,
      name: "Manhwa Recap: Shadow Sovereign Ep. 1",
      description:
        "Fast-paced YouTube recap narration using the 60/40 Adam + Michael storyteller blend and multi-character cast.",
      scriptText:
        "The dungeon gate flickers crimson as the weakest hunter steps across the threshold. Every sensor in the hall goes dead—and for the first time, the System whispers his name.",
      defaultVoiceId: manhwaVoice?.id ?? null,
      defaultModelVersionId: kokoroModel.id,
      castConfig: manhwaCastConfig,
    },
  });

  await prisma.cast.upsert({
    where: { id: SEED_IDS.castManhwa },
    update: {
      projectId: projectManhwa.id,
      name: "Shadow Sovereign Main Cast",
      narratorConfig: manhwaCastConfig.narrator,
      characters: manhwaCastConfig.characters,
    },
    create: {
      id: SEED_IDS.castManhwa,
      projectId: projectManhwa.id,
      name: "Shadow Sovereign Main Cast",
      narratorConfig: manhwaCastConfig.narrator,
      characters: manhwaCastConfig.characters,
    },
  });

  const hindiCastConfig = {
    narrator: {
      voiceId: "vaani_hindi_warm_v1",
      modelSlug: "vaani-acoustic-v1",
      language: "hi",
      speed: 1.0,
    },
    characters: [
      {
        name: "Editorial Host",
        voiceId: "vaani_editorial_v1",
        engine: "ENGINE_B",
        language: "en-us",
        speed: 1.0,
        styleNote: "Warm studio documentary lead",
      },
      {
        name: "Hindi Storyteller",
        voiceId: "hf_alpha",
        engine: "ENGINE_A",
        language: "hi",
        speed: 1.02,
        styleNote: "Clear literary narration",
      },
    ],
  };

  const projectHindi = await prisma.project.upsert({
    where: { id: SEED_IDS.projectHindi },
    update: {
      ownerId: creatorUser.id,
      name: "Vaani Multilingual Editorial Showcase",
      description:
        "Bilingual Hindi & English studio narration powered by Engine B fine-tuned checkpoints.",
      defaultVoiceId: hindiVoice?.id ?? null,
      defaultModelVersionId: engineBV1Model.id,
      castConfig: hindiCastConfig,
    },
    create: {
      id: SEED_IDS.projectHindi,
      ownerId: creatorUser.id,
      name: "Vaani Multilingual Editorial Showcase",
      description:
        "Bilingual Hindi & English studio narration powered by Engine B fine-tuned checkpoints.",
      scriptText:
        "नमस्ते, वाणी स्टूडियो में आपका स्वागत है। आज हम ध्वनि और कथावाचन की नई तकनीक के बारे में बात करेंगे।",
      defaultVoiceId: hindiVoice?.id ?? null,
      defaultModelVersionId: engineBV1Model.id,
      castConfig: hindiCastConfig,
    },
  });

  await prisma.cast.upsert({
    where: { id: SEED_IDS.castHindi },
    update: {
      projectId: projectHindi.id,
      name: "Editorial Bilingual Cast",
      narratorConfig: hindiCastConfig.narrator,
      characters: hindiCastConfig.characters,
    },
    create: {
      id: SEED_IDS.castHindi,
      projectId: projectHindi.id,
      name: "Editorial Bilingual Cast",
      narratorConfig: hindiCastConfig.narrator,
      characters: hindiCastConfig.characters,
    },
  });

  // 8. Seed initial baseline audit event
  await prisma.auditEvent.upsert({
    where: { id: SEED_IDS.auditInit },
    update: {},
    create: {
      id: SEED_IDS.auditInit,
      actorId: adminUser.id,
      action: "SYSTEM_SEED_INITIALIZED",
      targetType: "Database",
      targetId: "vaani-v1",
      metadata: {
        voicesSeeded: ALL_SEED_VOICES.length,
        modelsSeeded: 3,
      },
    },
  });

  console.log(
    `[vaani:seed] Seeded ${ALL_SEED_VOICES.length} voices, 3 models, 1 dataset, 2 training runs, 2 users, 2 projects.`,
  );
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  runSeed()
    .catch((err) => {
      console.error("[vaani:seed] Failed:", err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
