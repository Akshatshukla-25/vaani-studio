import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { prisma as defaultPrisma, type PrismaClient } from "@vaani/database";
import { loadConfig, type ApiConfig } from "./config.js";
import {
  errorHandler,
  notFoundHandler,
  requestIdMiddleware,
} from "./errors.js";
import { HttpInferenceClient, type InferenceClient } from "./lib/inference.js";
import { DefaultOAuthHttpClient, type OAuthHttpClient } from "./lib/oauth.js";
import { BullMqManager, type QueueManager } from "./lib/queues.js";
import { SlidingWindowRateLimiter } from "./lib/rateLimit.js";
import { S3ObjectStorage, type ObjectStorageClient } from "./lib/s3.js";
import { createAuthMiddleware } from "./middleware/auth.js";
import { createAccountRouter } from "./routes/account.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAuthRouter } from "./routes/auth.js";
import { createCatalogRouter } from "./routes/catalog.js";
import { createGenerationsRouter } from "./routes/generations.js";
import { createHealthRouter } from "./routes/health.js";
import { createProjectsRouter } from "./routes/projects.js";
import { createPublicRouter } from "./routes/public.js";

export interface AppDependencies {
  config?: ApiConfig;
  prisma?: PrismaClient;
  queues?: QueueManager;
  storage?: ObjectStorageClient;
  inference?: InferenceClient;
  oauthClient?: OAuthHttpClient;
  auditionRateLimiter?: SlidingWindowRateLimiter;
}

export interface VaaniApiInstance {
  app: Express;
  config: ApiConfig;
  prisma: PrismaClient;
  queues: QueueManager;
  storage: ObjectStorageClient;
  inference: InferenceClient;
  close(): Promise<void>;
}

export function createApp(deps: AppDependencies = {}): VaaniApiInstance {
  const config = deps.config ?? loadConfig();
  const prisma = deps.prisma ?? defaultPrisma;
  const ownsQueues = !deps.queues;
  const queues = deps.queues ?? new BullMqManager(config);
  const storage = deps.storage ?? new S3ObjectStorage(config);
  const inference = deps.inference ?? new HttpInferenceClient(config);
  const oauthClient = deps.oauthClient ?? new DefaultOAuthHttpClient(config);
  const auditionRateLimiter =
    deps.auditionRateLimiter ??
    new SlidingWindowRateLimiter(
      config.auditionRateLimitMax,
      config.auditionRateLimitWindowMs,
    );

  const app = express();
  app.disable("x-powered-by");
  if (config.trustProxy) {
    app.set("trust proxy", 1);
  }

  app.use(requestIdMiddleware);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        if (config.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());

  const { attachSession, requireAuth, requireAdmin } =
    createAuthMiddleware(prisma);
  app.use(attachSession);

  // Public & auth routes
  app.use(createHealthRouter({ prisma, queues, storage, inference }));
  app.use(createAuthRouter({ prisma, config, oauthClient }));
  app.use(
    createPublicRouter({
      prisma,
      config,
      inference,
      storage,
      rateLimiter: auditionRateLimiter,
    }),
  );

  // Authenticated product routes
  app.use("/api/me", requireAuth);
  app.use("/api/account", requireAuth);
  app.use("/api/usage", requireAuth);
  app.use("/api/models", requireAuth);
  app.use("/api/voices", requireAuth);
  app.use("/api/projects", requireAuth);
  app.use("/api/casts", requireAuth);
  app.use("/api/generations", requireAuth);

  app.use(createAccountRouter({ prisma, config }));
  app.use(createCatalogRouter({ prisma }));
  app.use(createProjectsRouter({ prisma }));
  app.use(createGenerationsRouter({ prisma, queues, storage }));

  // Strictly ADMIN-gated routes (401 unauthenticated, 403 non-ADMIN)
  app.use("/api/admin", requireAdmin);
  app.use(createAdminRouter({ prisma, queues, storage, inference }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return {
    app,
    config,
    prisma,
    queues,
    storage,
    inference,
    async close() {
      if (ownsQueues) {
        await queues.close();
      }
    },
  };
}
