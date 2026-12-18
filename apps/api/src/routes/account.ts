import { Router } from "express";
import { UpdateAccountRequestSchema } from "@vaani/contracts";
import type { PrismaClient } from "@vaani/database";
import type { ApiConfig } from "../config.js";
import { HttpError, asyncHandler } from "../errors.js";
import {
  toGenerationDto,
  toProjectDto,
  toSubscriptionDto,
  toUsageLedgerDto,
  toUserDto,
} from "../lib/mappers.js";
import { getUserUsageBalance } from "../lib/usage.js";
import {
  SESSION_COOKIE_NAME,
  clearSessionCookieOptions,
} from "../middleware/auth.js";

function assertSafeHttpUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new HttpError(400, "INVALID_IMAGE_URL", "Invalid imageUrl");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new HttpError(
      400,
      "INVALID_IMAGE_URL",
      "imageUrl must use http or https protocol",
    );
  }
  return parsed.toString();
}

export function createAccountRouter(deps: {
  prisma: PrismaClient;
  config: ApiConfig;
}): Router {
  const router = Router();
  const { prisma, config } = deps;

  router.get(
    "/api/me",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const [user, usage] = await Promise.all([
        prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          include: { subscription: true },
        }),
        getUserUsageBalance(prisma, auth.user.id),
      ]);

      res.json({
        user: toUserDto(user),
        subscription: toSubscriptionDto(user.subscription),
        usage: {
          monthlyCharQuota: usage.monthlyCharQuota,
          grantedChars: usage.grantedChars,
          usedChars: usage.usedChars,
          reservedChars: usage.reservedChars,
          remainingChars: usage.remainingChars,
        },
        authMode: auth.authMode,
      });
    }),
  );

  router.patch(
    "/api/me",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const parsed = UpdateAccountRequestSchema.parse(req.body ?? {});

      const data: { name?: string; imageUrl?: string | null } = {};
      if (parsed.name !== undefined) {
        data.name = parsed.name;
      }
      if (parsed.imageUrl !== undefined) {
        data.imageUrl =
          parsed.imageUrl === null ? null : assertSafeHttpUrl(parsed.imageUrl);
      }

      const [updated, usage] = await Promise.all([
        prisma.user.update({
          where: { id: auth.user.id },
          data,
          include: { subscription: true },
        }),
        getUserUsageBalance(prisma, auth.user.id),
      ]);

      res.json({
        user: toUserDto(updated),
        subscription: toSubscriptionDto(updated.subscription),
        usage: {
          monthlyCharQuota: usage.monthlyCharQuota,
          grantedChars: usage.grantedChars,
          usedChars: usage.usedChars,
          reservedChars: usage.reservedChars,
          remainingChars: usage.remainingChars,
        },
        authMode: auth.authMode,
      });
    }),
  );

  router.get(
    "/api/account/export",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const [user, projects, generations, usageLedger] = await Promise.all([
        prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          include: { subscription: true },
        }),
        prisma.project.findMany({
          where: { ownerId: auth.user.id },
          orderBy: { createdAt: "desc" },
        }),
        prisma.generation.findMany({
          where: { userId: auth.user.id },
          orderBy: { createdAt: "desc" },
        }),
        prisma.usageLedger.findMany({
          where: { userId: auth.user.id },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      res.json({
        exportedAt: new Date().toISOString(),
        user: toUserDto(user),
        subscription: toSubscriptionDto(user.subscription),
        projects: projects.map(toProjectDto),
        generations: generations.map(toGenerationDto),
        usageLedger: usageLedger.map(toUsageLedgerDto),
      });
    }),
  );

  router.delete(
    "/api/account",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const deletedAt = new Date();

      await prisma.$transaction(async (trx) => {
        await trx.session.updateMany({
          where: { userId: auth.user.id, revokedAt: null },
          data: { revokedAt: deletedAt },
        });

        await trx.oAuthAccount.deleteMany({
          where: { userId: auth.user.id },
        });

        await trx.user.update({
          where: { id: auth.user.id },
          data: {
            deletedAt,
            email: `deleted+${auth.user.id}@deleted.vaani.invalid`,
            name: "Deleted User",
            imageUrl: null,
          },
        });

        await trx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "ACCOUNT_DELETED",
            targetType: "User",
            targetId: auth.user.id,
            metadata: {
              deletedAt: deletedAt.toISOString(),
              revokedSessions: true,
            },
            ipAddress: req.ip ?? null,
          },
        });
      });

      res.clearCookie(SESSION_COOKIE_NAME, clearSessionCookieOptions(config));
      res.json({
        deleted: true,
        deletedAt: deletedAt.toISOString(),
      });
    }),
  );

  router.get(
    "/api/usage",
    asyncHandler(async (req, res) => {
      const auth = req.auth!;
      const [balance, subscription, entries] = await Promise.all([
        getUserUsageBalance(prisma, auth.user.id),
        prisma.subscription.findUnique({ where: { userId: auth.user.id } }),
        prisma.usageLedger.findMany({
          where: { userId: auth.user.id },
          orderBy: { createdAt: "desc" },
          take: 100,
        }),
      ]);

      res.json({
        balance: {
          monthlyCharQuota: balance.monthlyCharQuota,
          grantedChars: balance.grantedChars,
          usedChars: balance.usedChars,
          reservedChars: balance.reservedChars,
          remainingChars: balance.remainingChars,
        },
        computeMs: balance.totalComputeMs,
        subscription: toSubscriptionDto(subscription),
        entries: entries.map(toUsageLedgerDto),
      });
    }),
  );

  return router;
}
