import { Router } from "express";
import type { PrismaClient } from "@vaani/database";
import { asyncHandler } from "../errors.js";
import type { InferenceClient } from "../lib/inference.js";
import type { QueueManager } from "../lib/queues.js";
import type { ObjectStorageClient } from "../lib/s3.js";

export function createHealthRouter(deps: {
  prisma: PrismaClient;
  queues: QueueManager;
  storage: ObjectStorageClient;
  inference: InferenceClient;
}): Router {
  const router = Router();

  router.get(
    "/health",
    asyncHandler(async (_req, res) => {
      const [dbOk, redisOk, s3Ok, infHealth] = await Promise.all([
        deps.prisma.$queryRaw`SELECT 1`
          .then(() => true)
          .catch(() => false),
        deps.queues.checkHealth(),
        deps.storage.checkHealth(),
        deps.inference.health(),
      ]);

      const coreHealthy = dbOk && redisOk;
      const status =
        coreHealthy && s3Ok && infHealth?.status === "ok" ? "ok" : "degraded";

      res.status(coreHealthy ? 200 : 503).json({
        status,
        service: "vaani-api",
        version: "0.1.0",
        checks: {
          postgres: dbOk,
          redis: redisOk,
          s3: s3Ok,
          inference: infHealth ? infHealth.status : "unreachable",
          kokoroLoaded:
            infHealth?.kokoroLoaded ?? infHealth?.kokoro_loaded ?? false,
        },
        timestamp: new Date().toISOString(),
      });
    }),
  );

  return router;
}
