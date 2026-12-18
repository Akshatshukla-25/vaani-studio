import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { PrismaClient, User } from "@vaani/database";
import type { ApiConfig } from "../config.js";
import { HttpError } from "../errors.js";

export const SESSION_COOKIE_NAME = "vaani_sid";
export const OAUTH_TX_COOKIE_NAME = "vaani_oauth_tx";

export type AuthMode = "oauth" | "dev_bypass";

export interface AuthenticatedContext {
  user: User;
  sessionId: string;
  authMode: AuthMode;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedContext;
    }
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function inferAuthModeFromToken(token: string): AuthMode {
  return token.startsWith("vdb_") ? "dev_bypass" : "oauth";
}

export function sessionCookieOptions(config: ApiConfig) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.isProduction,
    path: "/",
    maxAge: config.sessionTtlMs,
  };
}

export function clearSessionCookieOptions(config: ApiConfig) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: config.isProduction,
    path: "/",
  };
}

export async function issueSession(
  prisma: PrismaClient,
  config: ApiConfig,
  params: {
    userId: string;
    authMode: AuthMode;
    userAgent?: string;
    ipAddress?: string;
  },
): Promise<{ rawToken: string; expiresAt: Date; sessionId: string }> {
  const prefix = params.authMode === "dev_bypass" ? "vdb_" : "voa_";
  const rawToken = `${prefix}${crypto.randomBytes(32).toString("base64url")}`;
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + config.sessionTtlMs);

  const session = await prisma.session.create({
    data: {
      userId: params.userId,
      tokenHash,
      expiresAt,
      userAgent: params.userAgent?.slice(0, 500) ?? null,
      ipAddress: params.ipAddress?.slice(0, 128) ?? null,
    },
  });

  return { rawToken, expiresAt, sessionId: session.id };
}

export function createAuthMiddleware(prisma: PrismaClient) {
  async function attachSession(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const rawToken =
        typeof req.cookies?.[SESSION_COOKIE_NAME] === "string"
          ? req.cookies[SESSION_COOKIE_NAME]
          : undefined;
      if (!rawToken) {
        next();
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const session = await prisma.session.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (
        !session ||
        session.revokedAt !== null ||
        session.expiresAt.getTime() <= Date.now() ||
        session.user.deletedAt !== null
      ) {
        next();
        return;
      }

      req.auth = {
        user: session.user,
        sessionId: session.id,
        authMode: inferAuthModeFromToken(rawToken),
      };
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireAuth(req: Request, _res: Response, next: NextFunction): void {
    if (!req.auth) {
      next(
        new HttpError(
          401,
          "UNAUTHORIZED",
          "Authentication required for this resource",
        ),
      );
      return;
    }
    next();
  }

  function requireAdmin(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    if (!req.auth) {
      next(
        new HttpError(
          401,
          "UNAUTHORIZED",
          "Authentication required for this resource",
        ),
      );
      return;
    }
    if (req.auth.user.role !== "ADMIN") {
      next(
        new HttpError(
          403,
          "FORBIDDEN",
          "Administrator privileges are required for this endpoint",
        ),
      );
      return;
    }
    next();
  }

  return { attachSession, requireAuth, requireAdmin };
}
