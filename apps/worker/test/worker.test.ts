import assert from "node:assert/strict";
import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prisma } from "@vaani/database";
import { loadWorkerConfig } from "../src/config.js";
import { createAudioGenerationProcessor } from "../src/processors/audioGeneration.js";
import {
  buildPipelineConfigJson,
  createTrainingRunProcessor,
} from "../src/processors/trainingRun.js";

describe("Worker processors (audio-generation + training-run)", () => {
  const cleanupUserIds: string[] = [];
  const cleanupGenIds: string[] = [];
  const cleanupRunIds: string[] = [];
  const cleanupModelSlugs: string[] = [];

  afterAll(async () => {
    if (cleanupGenIds.length > 0) {
      await prisma.usageLedger.deleteMany({
        where: { generationId: { in: cleanupGenIds } },
      });
      await prisma.generation.deleteMany({
        where: { id: { in: cleanupGenIds } },
      });
    }
    if (cleanupModelSlugs.length > 0) {
      await prisma.modelVersion.deleteMany({
        where: { slug: { in: cleanupModelSlugs } },
      });
    }
    if (cleanupRunIds.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { targetId: { in: cleanupRunIds } },
      });
      await prisma.trainingRun.deleteMany({
        where: { id: { in: cleanupRunIds } },
      });
    }
    if (cleanupUserIds.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { actorId: { in: cleanupUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: cleanupUserIds } },
      });
    }
    await disconnectPrisma();
  });

  it("processes audio-generation success (COMPLETED + SETTLE) and failure (FAILED + REFUND)", async () => {
    const config = loadWorkerConfig();
    const user = await prisma.user.create({
      data: {
        email: `worker-test-${Date.now()}@example.com`,
        name: "Worker Tester",
        role: "USER",
      },
    });
    cleanupUserIds.push(user.id);

    const voice = await prisma.voice.findUniqueOrThrow({
      where: { slug: "am_adam" },
    });
    const model = await prisma.modelVersion.findUniqueOrThrow({
      where: { slug: "kokoro-82m-v1.0" },
    });

    const genOk = await prisma.generation.create({
      data: {
        userId: user.id,
        voiceId: voice.id,
        modelVersionId: model.id,
        text: "Worker success synthesis test.",
        language: "en-us",
        speed: 1.0,
        format: "mp3",
        status: "QUEUED",
        idempotencyKey: `w-ok-${crypto.randomUUID()}`,
      },
    });
    cleanupGenIds.push(genOk.id);

    await prisma.usageLedger.create({
      data: {
        userId: user.id,
        generationId: genOk.id,
        kind: "RESERVE",
        characters: genOk.text.length,
      },
    });

    const okProcessor = createAudioGenerationProcessor({
      prisma,
      config,
      synthesize: async (input) => {
        expect(input.voiceId).toBe("am_adam");
        expect(input.modelVersion).toBe("kokoro-82m-v1.0");
        return {
          storageKey: `generations/${input.generationId}.mp3`,
          contentType: "audio/mpeg",
          durationMs: 1850,
          waveformPeaks: new Array(64).fill(0.35),
          modelVersion: "kokoro-82m-v1.0",
          processingMs: 190,
        };
      },
    });

    const okResult = await okProcessor({
      data: { generationId: genOk.id },
      attemptsMade: 0,
      opts: { attempts: 1 },
    });
    expect(okResult.status).toBe("COMPLETED");

    const updatedOk = await prisma.generation.findUniqueOrThrow({
      where: { id: genOk.id },
    });
    expect(updatedOk.status).toBe("COMPLETED");
    expect(updatedOk.storageKey).toBe(`generations/${genOk.id}.mp3`);
    expect(updatedOk.durationMs).toBe(1850);

    const settleRow = await prisma.usageLedger.findFirst({
      where: { generationId: genOk.id, kind: "SETTLE" },
    });
    assert.ok(settleRow);
    expect(settleRow.characters).toBe(genOk.text.length);
    expect(settleRow.computeMs).toBe(190);

    // Failure path refunds quota
    const genFail = await prisma.generation.create({
      data: {
        userId: user.id,
        voiceId: voice.id,
        modelVersionId: model.id,
        text: "Worker failure refund test.",
        language: "en-us",
        speed: 1.0,
        format: "mp3",
        status: "QUEUED",
        idempotencyKey: `w-fail-${crypto.randomUUID()}`,
      },
    });
    cleanupGenIds.push(genFail.id);

    await prisma.usageLedger.create({
      data: {
        userId: user.id,
        generationId: genFail.id,
        kind: "RESERVE",
        characters: genFail.text.length,
      },
    });

    const failProcessor = createAudioGenerationProcessor({
      prisma,
      config,
      synthesize: async () => {
        throw new Error("Simulated inference outage");
      },
    });

    await expect(
      failProcessor({
        data: { generationId: genFail.id },
        attemptsMade: 0,
        opts: { attempts: 1 },
      }),
    ).rejects.toThrow("Simulated inference outage");

    const failedGen = await prisma.generation.findUniqueOrThrow({
      where: { id: genFail.id },
    });
    expect(failedGen.status).toBe("FAILED");
    expect(failedGen.errorMessage).toContain("Simulated inference outage");

    const refundRow = await prisma.usageLedger.findFirst({
      where: { generationId: genFail.id, kind: "REFUND" },
    });
    assert.ok(refundRow);
    expect(refundRow.characters).toBe(genFail.text.length);
  });

  it("translates TrainingRunConfig and updates TrainingRun + EVALUATING ModelVersion without auto-deploying", async () => {
    const config = loadWorkerConfig();
    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@vaani.studio" },
    });
    const dataset = await prisma.dataset.findFirstOrThrow();

    const targetSlug = `vaani-worker-eval-${Date.now()}`;
    cleanupModelSlugs.push(targetSlug);

    const { pipelineConfig, meta } = await buildPipelineConfigJson({
      trainingServiceDir: config.trainingServiceDir,
      rawConfig: {
        runName: targetSlug,
        datasetName: dataset.name,
        datasetVersion: dataset.version,
        baseModel: "kokoro-82m-v1.0",
        baseVoice: "hf_alpha",
        targetSlug,
        displayName: "Worker Eval Candidate",
        targetLanguage: "hi",
        epochs: 15,
      },
      datasetName: dataset.name,
      datasetVersion: dataset.version,
      baseModel: "kokoro-82m-v1.0",
      seed: 99,
    });
    expect(meta.targetSlug).toBe(targetSlug);
    expect(pipelineConfig.targetSpeakerFilter).toBe("vaani_hindi_warm_v1");

    const run = await prisma.trainingRun.create({
      data: {
        datasetId: dataset.id,
        baseModel: "kokoro-82m-v1.0",
        seed: 99,
        status: "QUEUED",
        approvalStatus: "PENDING",
        createdById: admin.id,
        config: {
          runName: targetSlug,
          datasetName: dataset.name,
          datasetVersion: dataset.version,
          baseModel: "kokoro-82m-v1.0",
          baseVoice: "hf_alpha",
          targetSlug,
          displayName: "Worker Eval Candidate",
          targetLanguage: "hi",
          epochs: 15,
        },
      },
    });
    cleanupRunIds.push(run.id);

    const sha = "b".repeat(64);
    const processor = createTrainingRunProcessor({
      prisma,
      config,
      runPipeline: async ({ runId }) => ({
        runId,
        targetSlug,
        outputStorageKey: `models/engine-b/${targetSlug}/${runId}/bundle.tar.gz`,
        checksumSha256: sha,
        sampleAudioKeys: [
          `models/engine-b/${targetSlug}/${runId}/samples/eval_hi_01_engine_a.wav`,
          `models/engine-b/${targetSlug}/${runId}/samples/eval_hi_01_engine_b.wav`,
        ],
        metrics: {
          epochsCompleted: 15,
          finalTrainLoss: 0.21,
          finalValLoss: 0.23,
          lossHistory: [{ epoch: 1, trainLoss: 0.5, valLoss: 0.52 }],
          mcdProxy: 5.1,
          spectralDistance: 1.4,
          loudnessLufs: -17.5,
          rmsDb: -17.8,
          snrDb: 34.2,
          rtfLatency: 0.45,
          durationSec: 4.2,
        },
        approvalStatus: "PENDING",
      }),
    });

    const out = await processor({ data: { trainingRunId: run.id } });
    expect(out.status).toBe("COMPLETED");

    const updatedRun = await prisma.trainingRun.findUniqueOrThrow({
      where: { id: run.id },
    });
    expect(updatedRun.status).toBe("COMPLETED");
    expect(updatedRun.approvalStatus).toBe("PENDING");
    expect(updatedRun.checksumSha256).toBe(sha);

    const candidateModel = await prisma.modelVersion.findUniqueOrThrow({
      where: { slug: targetSlug },
    });
    expect(candidateModel.status).toBe("EVALUATING");
    expect(candidateModel.trainingRunId).toBe(run.id);
  });
});
