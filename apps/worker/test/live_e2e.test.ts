import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Queue } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prisma } from "@vaani/database";
import { loadWorkerConfig } from "../src/config.js";
import { parseRedisConnectionOptions } from "../src/lib/redis.js";
import { AUDIO_GENERATION_QUEUE } from "../src/processors/audioGeneration.js";
import { TRAINING_RUN_QUEUE } from "../src/processors/trainingRun.js";
import { startWorkers, type WorkerRuntime } from "../src/worker.js";

async function waitFor<T>(
  check: () => Promise<T | null>,
  timeoutMs = 60_000,
  intervalMs = 300,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await check();
    if (val !== null) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for worker completion`);
}

describe("Live BullMQ Worker -> FastAPI Inference -> MinIO S3 & Training Pipeline Smoke Test", () => {
  let runtime: WorkerRuntime;
  let audioQueue: Queue;
  let trainingQueue: Queue;
  let inferenceReachable = false;
  const genIdsToCleanup: string[] = [];
  const runIdsToCleanup: string[] = [];
  const modelSlugsToCleanup: string[] = [];

  beforeAll(async () => {
    const config = loadWorkerConfig();
    try {
      const res = await fetch(`${config.inferenceUrl}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      inferenceReachable = res.ok;
    } catch {
      inferenceReachable = false;
    }

    const connection = parseRedisConnectionOptions(config.redisUrl);
    audioQueue = new Queue(AUDIO_GENERATION_QUEUE, { connection });
    trainingQueue = new Queue(TRAINING_RUN_QUEUE, { connection });
    runtime = startWorkers({ config, prisma });
  });

  afterAll(async () => {
    await runtime.close();
    await Promise.allSettled([audioQueue.close(), trainingQueue.close()]);

    if (genIdsToCleanup.length > 0) {
      await prisma.usageLedger.deleteMany({
        where: { generationId: { in: genIdsToCleanup } },
      });
      await prisma.generation.deleteMany({
        where: { id: { in: genIdsToCleanup } },
      });
    }
    if (modelSlugsToCleanup.length > 0) {
      await prisma.modelVersion.deleteMany({
        where: { slug: { in: modelSlugsToCleanup } },
      });
    }
    if (runIdsToCleanup.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { targetId: { in: runIdsToCleanup } },
      });
      await prisma.trainingRun.deleteMany({
        where: { id: { in: runIdsToCleanup } },
      });
    }
    await disconnectPrisma();
  });

  it("consumes BullMQ audio-generation job and synthesizes real MP3 via FastAPI + MinIO", async (ctx) => {
    if (!inferenceReachable) {
      ctx.skip("FastAPI inference not running on :8100");
      return;
    }

    const creator = await prisma.user.findUniqueOrThrow({
      where: { email: "creator@vaani.studio" },
    });
    const voice = await prisma.voice.findUniqueOrThrow({
      where: { slug: "am_adam_michael" },
    });
    const model = await prisma.modelVersion.findUniqueOrThrow({
      where: { slug: "kokoro-82m-v1.0" },
    });

    const generation = await prisma.generation.create({
      data: {
        userId: creator.id,
        voiceId: voice.id,
        modelVersionId: model.id,
        text: "Worker BullMQ live synthesis into MinIO storage.",
        language: "en-us",
        speed: 1.0,
        format: "mp3",
        status: "QUEUED",
        idempotencyKey: `live-worker-${crypto.randomUUID()}`,
      },
    });
    genIdsToCleanup.push(generation.id);

    await prisma.usageLedger.create({
      data: {
        userId: creator.id,
        generationId: generation.id,
        kind: "RESERVE",
        characters: generation.text.length,
      },
    });

    await audioQueue.add(
      "synthesize",
      { generationId: generation.id },
      { jobId: generation.id },
    );

    const completed = await waitFor(async () => {
      const row = await prisma.generation.findUnique({
        where: { id: generation.id },
      });
      if (!row) return null;
      if (row.status === "FAILED") {
        throw new Error(`Worker failed generation: ${row.errorMessage}`);
      }
      return row.status === "COMPLETED" ? row : null;
    });

    expect(completed.storageKey).toBe(`generations/${generation.id}.mp3`);
    expect(completed.contentType).toBe("audio/mpeg");
    expect(completed.durationMs).toBeGreaterThan(200);
    expect(Array.isArray(completed.waveformPeaks)).toBe(true);
    expect((completed.waveformPeaks as number[]).length).toBe(64);

    const settle = await prisma.usageLedger.findFirst({
      where: { generationId: generation.id, kind: "SETTLE" },
    });
    assert.ok(settle);
    expect(settle.characters).toBe(generation.text.length);
    expect(settle.computeMs).toBeGreaterThan(0);
  });

  it("consumes BullMQ training-run job and runs real Python vaani_training.run_pipeline end-to-end", async () => {
    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@vaani.studio" },
    });
    const dataset = await prisma.dataset.findFirstOrThrow();
    const targetSlug = `vaani-live-train-${Date.now()}`;
    modelSlugsToCleanup.push(targetSlug);

    const run = await prisma.trainingRun.create({
      data: {
        datasetId: dataset.id,
        baseModel: "kokoro-82m-v1.0",
        seed: 42,
        status: "QUEUED",
        approvalStatus: "PENDING",
        createdById: admin.id,
        config: {
          runName: targetSlug,
          datasetName: dataset.name,
          datasetVersion: dataset.version,
          baseModel: "kokoro-82m-v1.0",
          baseVoice: "am_adam",
          targetSlug,
          displayName: "Live Smoke Engine B Candidate",
          targetLanguage: "en-us",
          epochs: 3,
          learningRate: 0.03,
          batchSize: 8,
          styleRegularization: 0.015,
          spectralTargetWeight: 0.5,
          device: "cpu",
          samplePrompts: [
            {
              id: "smoke_01",
              language: "en-us",
              text: "Vaani Engine B live worker training smoke verification.",
            },
          ],
        },
      },
    });
    runIdsToCleanup.push(run.id);

    await trainingQueue.add(
      "train-engine-b",
      { trainingRunId: run.id },
      { jobId: run.id },
    );

    const completed = await waitFor(
      async () => {
        const row = await prisma.trainingRun.findUnique({
          where: { id: run.id },
        });
        if (!row) return null;
        if (row.status === "FAILED") {
          throw new Error(
            `Training run failed: ${JSON.stringify(row.metrics)}`,
          );
        }
        return row.status === "COMPLETED" ? row : null;
      },
      110_000,
      500,
    );

    expect(completed.approvalStatus).toBe("PENDING");
    expect(completed.outputStorageKey).toContain("bundle.tar.gz");
    expect(completed.checksumSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(Array.isArray(completed.sampleAudioKeys)).toBe(true);
    expect((completed.sampleAudioKeys as string[]).length).toBeGreaterThanOrEqual(2);

    const evalModel = await prisma.modelVersion.findUniqueOrThrow({
      where: { slug: targetSlug },
    });
    expect(evalModel.status).toBe("EVALUATING");
    expect(evalModel.checksumSha256).toBe(completed.checksumSha256);
  });
});
