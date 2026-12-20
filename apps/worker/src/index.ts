import { disconnectPrisma } from "@vaani/database";
import { startWorkers } from "./worker.js";

const runtime = startWorkers();

console.log(
  `[vaani:worker] Started BullMQ workers (audio-generation concurrency=${runtime.config.audioConcurrency}, training-run concurrency=${runtime.config.trainingConcurrency}, redis=${runtime.config.redisUrl})`,
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[vaani:worker] Received ${signal}, draining queues...`);
  await runtime.close();
  await disconnectPrisma();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
