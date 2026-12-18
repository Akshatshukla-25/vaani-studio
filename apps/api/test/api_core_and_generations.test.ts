import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALL_SEED_VOICES } from "@vaani/contracts";
import { disconnectPrisma, prisma } from "@vaani/database";
import { createApp, type VaaniApiInstance } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { InferenceClient } from "../src/lib/inference.js";
import type { QueueManager } from "../src/lib/queues.js";
import { SlidingWindowRateLimiter } from "../src/lib/rateLimit.js";
import type { ObjectStorageClient } from "../src/lib/s3.js";
import { issueSession } from "../src/middleware/auth.js";

describe("Core Product API, Idempotency, Transactional Quota, Audio Streaming & Admin Deploy", () => {
  let api: VaaniApiInstance;
  const enqueuedJobs: string[] = [];
  const fakeS3Objects = new Map<string, { data: Buffer; contentType: string }>();
  const registeredModels: string[] = [];
  const cleanupUserIds: string[] = [];
  const cleanupProjectIds: string[] = [];
  const cleanupGenIds: string[] = [];
  const cleanupRunIds: string[] = [];
  const cleanupModelSlugs: string[] = [];
  const cleanupVoiceSlugs: string[] = [];

  beforeAll(() => {
    const config = loadConfig({ nodeEnv: "development", devAuthBypass: true });

    const queues: QueueManager = {
      async enqueueAudioGeneration(p) {
        enqueuedJobs.push(p.generationId);
        return p.generationId;
      },
      async removeAudioGeneration() {},
      async enqueueTrainingRun(p) {
        return p.trainingRunId;
      },
      async checkHealth() {
        return true;
      },
      async close() {},
    };

    const storage: ObjectStorageClient = {
      async checkHealth() {
        return true;
      },
      async getObjectRange(storageKey, rangeHeader, fallbackContentType) {
        const found = fakeS3Objects.get(storageKey);
        if (!found) {
          throw new Error(`Missing mock S3 key: ${storageKey}`);
        }
        const total = found.data.length;
        if (rangeHeader) {
          const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
          if (m) {
            const start = Number.parseInt(m[1]!, 10);
            const end = m[2] ? Number.parseInt(m[2], 10) : total - 1;
            const slice = found.data.subarray(start, end + 1);
            return {
              stream: Readable.from(slice),
              contentType: found.contentType || fallbackContentType || "audio/mpeg",
              contentLength: slice.length,
              contentRange: `bytes ${start}-${end}/${total}`,
              statusCode: 206,
            };
          }
        }
        return {
          stream: Readable.from(found.data),
          contentType: found.contentType || fallbackContentType || "audio/mpeg",
          contentLength: total,
          statusCode: 200,
        };
      },
      async deleteObject(key) {
        fakeS3Objects.delete(key);
      },
    };

    const inference: InferenceClient = {
      async health() {
        return { status: "ok", service: "vaani-inference", kokoro_loaded: true };
      },
      async synthesize(input) {
        const key = `${input.outputPrefix ?? "audio"}/${crypto.randomUUID()}.${input.format}`;
        const bytes = Buffer.from(`AUDIO:${input.voiceId}:${input.text}`);
        fakeS3Objects.set(key, {
          data: bytes,
          contentType: input.format === "wav" ? "audio/wav" : "audio/mpeg",
        });
        return {
          storageKey: key,
          contentType: input.format === "wav" ? "audio/wav" : "audio/mpeg",
          durationMs: 1450,
          waveformPeaks: new Array(64).fill(0.42),
          modelVersion: input.modelVersion,
          processingMs: 85,
        };
      },
      async registerModel(input) {
        registeredModels.push(input.slug);
        return {
          registered: true,
          slug: input.slug,
          engineType: "ENGINE_B",
        };
      },
    };

    api = createApp({
      config,
      prisma,
      queues,
      storage,
      inference,
      auditionRateLimiter: new SlidingWindowRateLimiter(3, 60_000),
    });
  });

  afterAll(async () => {
    if (cleanupGenIds.length > 0) {
      await prisma.usageLedger.deleteMany({
        where: { generationId: { in: cleanupGenIds } },
      });
      await prisma.generation.deleteMany({
        where: { id: { in: cleanupGenIds } },
      });
    }
    if (cleanupProjectIds.length > 0) {
      await prisma.project.deleteMany({
        where: { id: { in: cleanupProjectIds } },
      });
    }
    if (cleanupModelSlugs.length > 0) {
      await prisma.modelVersion.deleteMany({
        where: { slug: { in: cleanupModelSlugs } },
      });
    }
    if (cleanupVoiceSlugs.length > 0) {
      await prisma.voice.deleteMany({
        where: { slug: { in: cleanupVoiceSlugs } },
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
    await api.close();
    await disconnectPrisma();
  });

  it("serves public audition with max 160 chars, allowlist, rate limiting, and audio playback", async () => {
    const tooLong = await request(api.app)
      .post("/api/public/audition")
      .send({ text: "x".repeat(161), voiceId: "af_heart" });
    expect(tooLong.status).toBe(400);

    const badVoice = await request(api.app)
      .post("/api/public/audition")
      .send({ text: "Hello", voiceId: "../../../etc/passwd" });
    expect(badVoice.status).toBe(400);

    const ok1 = await request(api.app)
      .post("/api/public/audition")
      .send({ text: "Welcome to Vaani Studio.", voiceId: "am_adam_michael" });
    expect(ok1.status).toBe(201);
    expect(ok1.body.audioUrl).toMatch(/^\/api\/public\/audition\/aud_[a-f0-9]{32}$/);

    const play = await request(api.app).get(ok1.body.audioUrl);
    expect(play.status).toBe(200);
    expect(play.headers["content-type"]).toContain("audio/mpeg");
    expect(play.headers["accept-ranges"]).toBe("bytes");

    const traversal = await request(api.app).get(
      "/api/public/audition/generations%2Fsecret.mp3",
    );
    expect(traversal.status).toBe(404);

    // Exhaust limiter (3 requests allowed)
    await request(api.app)
      .post("/api/public/audition")
      .send({ text: "Clip two", voiceId: "af_heart" });
    await request(api.app)
      .post("/api/public/audition")
      .send({ text: "Clip three", voiceId: "af_heart" });
    const limited = await request(api.app)
      .post("/api/public/audition")
      .send({ text: "Clip four", voiceId: "af_heart" });
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBeDefined();
  });

  it("filters 59 seeded voices and returns only DEPLOYED models on /api/models", async () => {
    const login = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio" });
    const cookie = login.headers["set-cookie"] as unknown as string[];

    const modelsRes = await request(api.app)
      .get("/api/models")
      .set("Cookie", cookie);
    expect(modelsRes.status).toBe(200);
    const slugs = modelsRes.body.models.map((m: { slug: string }) => m.slug);
    expect(slugs).toContain("kokoro-82m-v1.0");
    expect(slugs).toContain("vaani-acoustic-v1");
    expect(slugs).not.toContain("vaani-acoustic-v2-rc");

    const allVoices = await request(api.app)
      .get("/api/voices")
      .set("Cookie", cookie);
    expect(allVoices.status).toBe(200);
    expect(allVoices.body.total).toBeGreaterThanOrEqual(59);
    const voiceSlugs = new Set(
      allVoices.body.voices.map((v: { slug: string }) => v.slug),
    );
    for (const seedVoice of ALL_SEED_VOICES) {
      expect(voiceSlugs.has(seedVoice.slug)).toBe(true);
    }

    const hindiVoices = await request(api.app)
      .get("/api/voices?language=hi&featured=true")
      .set("Cookie", cookie);
    expect(hindiVoices.status).toBe(200);
    expect(hindiVoices.body.voices.length).toBeGreaterThanOrEqual(3);
    expect(
      hindiVoices.body.voices.every(
        (v: { language: string; isFeatured: boolean }) =>
          v.language === "hi" && v.isFeatured,
      ),
    ).toBe(true);
  });

  it("enforces transactional quota, concurrency safety, idempotencyKey, cancel refund, and private audio streaming", async () => {
    // Create isolated user with exact 25-char monthly quota
    const user = await prisma.user.create({
      data: {
        email: `quota-tester-${Date.now()}@example.com`,
        name: "Quota Tester",
        role: "USER",
      },
    });
    cleanupUserIds.push(user.id);

    await prisma.subscription.create({
      data: {
        userId: user.id,
        plan: "FREE",
        status: "ACTIVE",
        monthlyCharQuota: 25,
      },
    });
    await prisma.usageLedger.create({
      data: {
        userId: user.id,
        kind: "GRANT",
        characters: 25,
        note: "Test 25 char quota",
      },
    });

    const { rawToken } = await issueSession(prisma, api.config, {
      userId: user.id,
      authMode: "dev_bypass",
    });
    const cookie = `vaani_sid=${rawToken}`;

    // Reject non-deployed model
    const badModel = await request(api.app)
      .post("/api/generations")
      .set("Cookie", cookie)
      .send({
        voiceId: "am_adam",
        modelVersionId: "vaani-acoustic-v2-rc",
        text: "Hello",
      });
    expect(badModel.status).toBe(400);

    // Create generation with idempotencyKey (15 chars -> 10 remaining)
    const idemKey = `idem-${crypto.randomUUID()}`;
    const gen1 = await request(api.app)
      .post("/api/generations")
      .set("Cookie", cookie)
      .send({
        voiceId: "am_adam",
        modelVersionId: "kokoro-82m-v1.0",
        text: "123456789012345",
        idempotencyKey: idemKey,
      });
    expect(gen1.status).toBe(201);
    cleanupGenIds.push(gen1.body.id);
    const jobsAfterFirst = enqueuedJobs.length;

    // Replay same idempotencyKey -> 200 same ID, NO extra enqueue, NO extra reservation
    const gen1Replay = await request(api.app)
      .post("/api/generations")
      .set("Cookie", cookie)
      .send({
        voiceId: "am_adam",
        modelVersionId: "kokoro-82m-v1.0",
        text: "123456789012345",
        idempotencyKey: idemKey,
      });
    expect(gen1Replay.status).toBe(200);
    expect(gen1Replay.body.id).toBe(gen1.body.id);
    expect(enqueuedJobs.length).toBe(jobsAfterFirst);

    // Concurrent overdraw guard: two parallel 8-char requests when only 10 chars remain
    const [concA, concB] = await Promise.all([
      request(api.app)
        .post("/api/generations")
        .set("Cookie", cookie)
        .send({
          voiceId: "am_adam",
          modelVersionId: "kokoro-82m-v1.0",
          text: "12345678",
          idempotencyKey: `conc-a-${crypto.randomUUID()}`,
        }),
      request(api.app)
        .post("/api/generations")
        .set("Cookie", cookie)
        .send({
          voiceId: "am_adam",
          modelVersionId: "kokoro-82m-v1.0",
          text: "abcdefgh",
          idempotencyKey: `conc-b-${crypto.randomUUID()}`,
        }),
    ]);

    const statuses = [concA.status, concB.status].sort();
    expect(statuses).toEqual([201, 402]);
    const succeededGen = concA.status === 201 ? concA.body : concB.body;
    cleanupGenIds.push(succeededGen.id);

    // Cancel gen1 -> refunds 15 chars
    const cancelRes = await request(api.app)
      .post(`/api/generations/${gen1.body.id}/cancel`)
      .set("Cookie", cookie);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe("CANCELLED");

    const usageRes = await request(api.app)
      .get("/api/usage")
      .set("Cookie", cookie);
    expect(usageRes.status).toBe(200);
    // 25 total - 8 active reserved = 17 remaining
    expect(usageRes.body.balance.remainingChars).toBe(17);

    // Mark succeededGen COMPLETED with mock S3 object and stream + test owner isolation & Range 206
    const s3Key = `generations/${succeededGen.id}.mp3`;
    fakeS3Objects.set(s3Key, {
      data: Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
      contentType: "audio/mpeg",
    });
    await prisma.generation.update({
      where: { id: succeededGen.id },
      data: {
        status: "COMPLETED",
        storageKey: s3Key,
        contentType: "audio/mpeg",
        durationMs: 900,
        waveformPeaks: new Array(64).fill(0.5),
        completedAt: new Date(),
      },
    });

    const audioRes = await request(api.app)
      .get(`/api/generations/${succeededGen.id}/audio`)
      .set("Cookie", cookie);
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers["content-type"]).toContain("audio/mpeg");
    expect(audioRes.headers["accept-ranges"]).toBe("bytes");
    expect(Buffer.from(audioRes.body).toString("utf8")).toBe(
      "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    );

    const rangeRes = await request(api.app)
      .get(`/api/generations/${succeededGen.id}/audio`)
      .set("Cookie", cookie)
      .set("Range", "bytes=0-9");
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers["content-range"]).toBe("bytes 0-9/36");
    expect(Buffer.from(rangeRes.body).toString("utf8")).toBe("0123456789");

    // Different user cannot stream owner's audio (404)
    const creatorLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio" });
    const creatorCookie = creatorLogin.headers["set-cookie"] as unknown as string[];
    const idorAudio = await request(api.app)
      .get(`/api/generations/${succeededGen.id}/audio`)
      .set("Cookie", creatorCookie);
    expect(idorAudio.status).toBe(404);
  });

  it("supports Projects & Casts CRUD with cross-user IDOR isolation and GET /health", async () => {
    const healthRes = await request(api.app).get("/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.checks.postgres).toBe(true);

    const creatorLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio" });
    const creatorCookie = creatorLogin.headers["set-cookie"] as unknown as string[];

    const adminLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "admin@vaani.studio" });
    const adminCookie = adminLogin.headers["set-cookie"] as unknown as string[];

    const createProj = await request(api.app)
      .post("/api/projects")
      .set("Cookie", creatorCookie)
      .send({
        name: "Test Studio Project",
        description: "Multi-cast recap script",
        scriptText: "Line one of script.",
        defaultVoiceId: "am_adam_michael",
        defaultModelVersionId: "kokoro-82m-v1.0",
      });
    expect(createProj.status).toBe(201);
    const projectId = createProj.body.id as string;
    cleanupProjectIds.push(projectId);

    const patchProj = await request(api.app)
      .patch(`/api/projects/${projectId}`)
      .set("Cookie", creatorCookie)
      .send({ name: "Updated Studio Project" });
    expect(patchProj.status).toBe(200);
    expect(patchProj.body.name).toBe("Updated Studio Project");

    const createCast = await request(api.app)
      .post(`/api/projects/${projectId}/casts`)
      .set("Cookie", creatorCookie)
      .send({
        name: "Main Cast",
        narratorConfig: {
          voiceId: "am_adam_michael",
          modelSlug: "kokoro-82m-v1.0",
          language: "en-us",
          speed: 1.05,
        },
        characters: [
          {
            name: "Hero",
            voiceId: "am_fenrir",
            engine: "ENGINE_A",
            language: "en-us",
            speed: 1.0,
          },
        ],
      });
    expect(createCast.status).toBe(201);
    const castId = createCast.body.id as string;

    // Cross-user IDOR check: admin cannot read or patch creator's private project/cast
    const otherProj = await request(api.app)
      .get(`/api/projects/${projectId}`)
      .set("Cookie", adminCookie);
    expect(otherProj.status).toBe(404);

    const otherCast = await request(api.app)
      .patch(`/api/casts/${castId}`)
      .set("Cookie", adminCookie)
      .send({ name: "Hijacked" });
    expect(otherCast.status).toBe(404);

    const delCast = await request(api.app)
      .delete(`/api/casts/${castId}`)
      .set("Cookie", creatorCookie);
    expect(delCast.status).toBe(200);

    const delProj = await request(api.app)
      .delete(`/api/projects/${projectId}`)
      .set("Cookie", creatorCookie);
    expect(delProj.status).toBe(200);
  });

  it("supports admin approve + deploy workflow with sample WAV streaming and AuditEvent logging", async () => {
    const adminLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "admin@vaani.studio" });
    const adminCookie = adminLogin.headers["set-cookie"] as unknown as string[];

    const dataset = await prisma.dataset.findFirstOrThrow();
    const slug = `vaani-test-model-${Date.now()}`;
    const voiceSlug = slug.replace(/-/g, "_");
    cleanupModelSlugs.push(slug);
    cleanupVoiceSlugs.push(voiceSlug);

    const createRun = await request(api.app)
      .post("/api/admin/training-runs")
      .set("Cookie", adminCookie)
      .send({
        datasetId: dataset.id,
        baseModel: "kokoro-82m-v1.0",
        seed: 77,
        config: {
          runName: slug,
          datasetName: dataset.name,
          datasetVersion: dataset.version,
          baseModel: "kokoro-82m-v1.0",
          baseVoice: "am_adam",
          targetSlug: slug,
          displayName: "Vaani Test Model",
          targetLanguage: "en-us",
          epochs: 10,
        },
      });
    expect(createRun.status).toBe(201);
    const runId = createRun.body.id as string;
    cleanupRunIds.push(runId);

    // Simulate worker completion
    const sampleKey = `models/engine-b/${slug}/${runId}/samples/eval_01_engine_b.wav`;
    fakeS3Objects.set(sampleKey, {
      data: Buffer.from("RIFFDATA"),
      contentType: "audio/wav",
    });
    const sha256 = "a".repeat(64);
    await prisma.trainingRun.update({
      where: { id: runId },
      data: {
        status: "COMPLETED",
        outputStorageKey: `models/engine-b/${slug}/${runId}/bundle.tar.gz`,
        checksumSha256: sha256,
        sampleAudioKeys: [sampleKey],
        completedAt: new Date(),
      },
    });

    // Stream sample WAV and reject traversal filename
    const badSample = await request(api.app)
      .get(`/api/admin/training-runs/${runId}/samples/..%2Fsecret.wav`)
      .set("Cookie", adminCookie);
    expect(badSample.status).toBe(400);

    const sampleRes = await request(api.app)
      .get(`/api/admin/training-runs/${runId}/samples/eval_01_engine_b.wav`)
      .set("Cookie", adminCookie);
    expect(sampleRes.status).toBe(200);
    expect(sampleRes.headers["content-type"]).toContain("audio/wav");

    // Approve training run -> APPROVED ModelVersion + inactive Voice
    const approveRes = await request(api.app)
      .post(`/api/admin/training-runs/${runId}/approve`)
      .set("Cookie", adminCookie)
      .send({ decision: "APPROVED" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.trainingRun.approvalStatus).toBe("APPROVED");
    expect(approveRes.body.modelVersion.status).toBe("APPROVED");
    expect(approveRes.body.voice.isActive).toBe(false);

    // Deploy approved model -> calls Inference /internal/models/register & marks DEPLOYED + active Voice
    const modelId = approveRes.body.modelVersion.id as string;
    const deployRes = await request(api.app)
      .post(`/api/admin/models/${modelId}/deploy`)
      .set("Cookie", adminCookie);
    expect(deployRes.status).toBe(200);
    expect(deployRes.body.model.status).toBe("DEPLOYED");
    expect(deployRes.body.voice.isActive).toBe(true);
    expect(registeredModels).toContain(slug);

    const auditRes = await request(api.app)
      .get("/api/admin/audit-events?action=MODEL_DEPLOYED")
      .set("Cookie", adminCookie);
    expect(auditRes.status).toBe(200);
    expect(
      auditRes.body.events.some(
        (e: { targetId: string }) => e.targetId === modelId,
      ),
    ).toBe(true);
  });
});
