import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SEED_VOICES } from "@vaani/contracts";
import { disconnectPrisma, prisma } from "../src/index.js";

test("database exports prisma client and expected seeded baseline", async (t) => {
  if (!process.env.DATABASE_URL) {
    t.skip("DATABASE_URL not configured");
    return;
  }

  const [voices, modelCount, userCount, projectCount, datasetCount] =
    await Promise.all([
      prisma.voice.findMany({ select: { slug: true } }),
      prisma.modelVersion.count(),
      prisma.user.count(),
      prisma.project.count(),
      prisma.dataset.count(),
    ]);

  const voiceSlugs = new Set(voices.map((v) => v.slug));
  assert.ok(voices.length >= ALL_SEED_VOICES.length);
  for (const seedVoice of ALL_SEED_VOICES) {
    assert.ok(
      voiceSlugs.has(seedVoice.slug),
      `Missing seeded voice slug: ${seedVoice.slug}`,
    );
  }
  assert.ok(modelCount >= 3);
  assert.ok(userCount >= 2);
  assert.ok(projectCount >= 2);
  assert.ok(datasetCount >= 1);

  await disconnectPrisma();
});
