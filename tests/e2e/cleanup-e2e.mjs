import { disconnectPrisma, prisma } from "../../packages/database/dist/index.js";

const SEED_IDS = [
  "seed-grant-creator-initial",
  "seed-grant-admin-initial",
  "seed-training-run-vaani-acoustic-v1",
  "seed-training-run-vaani-acoustic-v2-rc",
  "seed-project-manhwa-recap",
  "seed-project-hindi-editorial",
  "seed-cast-manhwa-recap",
  "seed-cast-hindi-editorial",
  "seed-audit-initial-baseline",
];

async function main() {
  const s3Keys = [];

  const gens = await prisma.generation.findMany({
    select: { id: true, storageKey: true },
  });
  for (const g of gens) {
    if (g.storageKey) s3Keys.push(g.storageKey);
  }

  const nonSeedRuns = await prisma.trainingRun.findMany({
    where: { id: { notIn: SEED_IDS } },
    select: { id: true, outputStorageKey: true, sampleAudioKeys: true },
  });
  for (const run of nonSeedRuns) {
    if (run.outputStorageKey) s3Keys.push(run.outputStorageKey);
    if (Array.isArray(run.sampleAudioKeys)) {
      for (const k of run.sampleAudioKeys) s3Keys.push(String(k));
    }
  }

  await prisma.usageLedger.deleteMany({
    where: { id: { notIn: SEED_IDS } },
  });
  await prisma.generation.deleteMany({});
  await prisma.cast.deleteMany({
    where: { id: { notIn: SEED_IDS } },
  });
  await prisma.project.deleteMany({
    where: { id: { notIn: SEED_IDS } },
  });
  await prisma.modelVersion.deleteMany({
    where: {
      slug: {
        notIn: ["kokoro-82m-v1.0", "vaani-acoustic-v1", "vaani-acoustic-v2-rc"],
      },
    },
  });
  await prisma.voice.deleteMany({
    where: {
      AND: [
        { engine: "ENGINE_B" },
        { slug: { notIn: ["vaani_editorial_v1", "vaani_hindi_warm_v1"] } },
      ],
    },
  });
  await prisma.trainingRun.deleteMany({
    where: { id: { notIn: SEED_IDS } },
  });
  await prisma.session.deleteMany({});
  await prisma.auditEvent.deleteMany({
    where: { id: { notIn: SEED_IDS } },
  });

  const counts = {
    voices: await prisma.voice.count(),
    models: await prisma.modelVersion.count(),
    users: await prisma.user.count(),
    projects: await prisma.project.count(),
    trainingRuns: await prisma.trainingRun.count(),
    generations: await prisma.generation.count(),
    ledger: await prisma.usageLedger.count(),
    s3KeysToDelete: s3Keys,
  };
  console.log(JSON.stringify(counts));
}

main()
  .catch((err) => {
    console.error("CLEANUP_ERROR:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
