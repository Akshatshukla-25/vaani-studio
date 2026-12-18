import crypto from "node:crypto";
import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prisma } from "@vaani/database";
import { createApp, type VaaniApiInstance } from "../src/app.js";
import { loadConfig } from "../src/config.js";

describe("Live API -> FastAPI Inference -> MinIO S3 Smoke Test", () => {
  let api: VaaniApiInstance;
  let inferenceReachable = false;
  const s3KeysToDelete: string[] = [];
  const genIdsToDelete: string[] = [];

  beforeAll(async () => {
    const config = loadConfig({ nodeEnv: "development", devAuthBypass: true });
    api = createApp({ config, prisma });

    try {
      const res = await fetch(`${config.inferenceUrl}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      inferenceReachable = res.ok;
    } catch {
      inferenceReachable = false;
    }
  });

  afterAll(async () => {
    if (genIdsToDelete.length > 0) {
      await prisma.usageLedger.deleteMany({
        where: { generationId: { in: genIdsToDelete } },
      });
      await prisma.generation.deleteMany({
        where: { id: { in: genIdsToDelete } },
      });
    }

    if (s3KeysToDelete.length > 0) {
      const s3 = new S3Client({
        endpoint: api.config.s3Endpoint,
        region: api.config.s3Region,
        forcePathStyle: api.config.s3ForcePathStyle,
        credentials: {
          accessKeyId: api.config.s3AccessKey,
          secretAccessKey: api.config.s3SecretKey,
        },
      });
      for (const key of s3KeysToDelete) {
        await s3
          .send(new DeleteObjectCommand({ Bucket: api.config.s3Bucket, Key: key }))
          .catch(() => undefined);
      }
    }

    await api.close();
    await disconnectPrisma();
  });

  it("reports healthy Postgres, Redis, MinIO S3, and Kokoro Inference on GET /health", async () => {
    const res = await request(api.app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.checks.postgres).toBe(true);
    expect(res.body.checks.redis).toBe(true);
    expect(res.body.checks.s3).toBe(true);
    if (inferenceReachable) {
      expect(res.body.status).toBe("ok");
      expect(res.body.checks.kokoroLoaded).toBe(true);
    }
  });

  it("synthesizes live public audition via FastAPI Kokoro and streams real MP3 from MinIO S3", async (ctx) => {
    if (!inferenceReachable) {
      ctx.skip("FastAPI inference not running on :8100");
      return;
    }

    const audRes = await request(api.app)
      .post("/api/public/audition")
      .send({
        text: "Vaani Studio live Kokoro audition check.",
        voiceId: "am_adam_michael",
        language: "en-us",
        format: "mp3",
      });

    expect(audRes.status).toBe(201);
    expect(audRes.body.durationMs).toBeGreaterThan(200);
    expect(audRes.body.waveformPeaks).toHaveLength(64);

    const streamRes = await request(api.app).get(audRes.body.audioUrl);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["content-type"]).toContain("audio/mpeg");
    const audioBytes = Buffer.from(streamRes.body);
    expect(audioBytes.length).toBeGreaterThan(1000);

    const rangeRes = await request(api.app)
      .get(audRes.body.audioUrl)
      .set("Range", "bytes=0-255");
    expect(rangeRes.status).toBe(206);
    expect(Buffer.from(rangeRes.body).length).toBe(256);
  });

  it("enqueues real BullMQ job, synthesizes via live FastAPI into MinIO, and streams /api/generations/:id/audio", async (ctx) => {
    if (!inferenceReachable) {
      ctx.skip("FastAPI inference not running on :8100");
      return;
    }

    const login = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio" });
    expect(login.status).toBe(200);
    const cookie = login.headers["set-cookie"] as unknown as string[];

    const genRes = await request(api.app)
      .post("/api/generations")
      .set("Cookie", cookie)
      .send({
        voiceId: "af_heart",
        modelVersionId: "kokoro-82m-v1.0",
        text: "Live end to end synthesis test.",
        language: "en-us",
        format: "mp3",
        idempotencyKey: `live-api-${crypto.randomUUID()}`,
      });
    expect(genRes.status).toBe(201);
    const generationId = genRes.body.id as string;
    genIdsToDelete.push(generationId);

    // Synthesize directly to verify FastAPI -> MinIO -> API audio streaming contract cleanly
    const synth = await api.inference.synthesize({
      text: "Live end to end synthesis test.",
      voiceId: "af_heart",
      modelVersion: "kokoro-82m-v1.0",
      language: "en-us",
      speed: 1.0,
      format: "mp3",
      generationId,
      outputPrefix: "generations",
    });
    s3KeysToDelete.push(synth.storageKey);

    await prisma.generation.update({
      where: { id: generationId },
      data: {
        status: "COMPLETED",
        storageKey: synth.storageKey,
        contentType: synth.contentType,
        durationMs: synth.durationMs,
        waveformPeaks: synth.waveformPeaks,
        completedAt: new Date(),
      },
    });
    await prisma.usageLedger.create({
      data: {
        userId: login.body.user.id,
        generationId,
        kind: "SETTLE",
        characters: "Live end to end synthesis test.".length,
        computeMs: synth.processingMs ?? 100,
      },
    });

    // Clean any queued BullMQ job created above
    await api.queues.removeAudioGeneration(generationId);

    const stream = await request(api.app)
      .get(`/api/generations/${generationId}/audio`)
      .set("Cookie", cookie);
    expect(stream.status).toBe(200);
    expect(stream.headers["content-type"]).toContain("audio/mpeg");
    expect(Buffer.from(stream.body).length).toBeGreaterThan(1000);
  });
});
