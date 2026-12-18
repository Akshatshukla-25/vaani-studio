import { Router } from "express";
import { DevLoginRequestSchema } from "@vaani/contracts";
import type { PrismaClient } from "@vaani/database";
import type { ApiConfig } from "../config.js";
import { HttpError, asyncHandler } from "../errors.js";
import { toSubscriptionDto, toUserDto } from "../lib/mappers.js";
import {
  createPkceChallenge,
  generateRandomToken,
  sanitizeReturnTo,
  sealOAuthTransaction,
  timingSafeEqualStrings,
  unsealOAuthTransaction,
  type OAuthHttpClient,
  type OAuthProviderName,
} from "../lib/oauth.js";
import { getUserUsageBalance } from "../lib/usage.js";
import {
  OAUTH_TX_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  clearSessionCookieOptions,
  hashSessionToken,
  issueSession,
  sessionCookieOptions,
} from "../middleware/auth.js";

const DEV_SANDBOX_ALLOWLIST = new Set([
  "creator@vaani.studio",
  "admin@vaani.studio",
]);

export function createAuthRouter(deps: {
  prisma: PrismaClient;
  config: ApiConfig;
  oauthClient: OAuthHttpClient;
}): Router {
  const router = Router();
  const { prisma, config, oauthClient } = deps;

  const isGoogleConfigured = () =>
    Boolean(config.googleClientId && config.googleClientSecret);
  const isGithubConfigured = () =>
    Boolean(config.githubClientId && config.githubClientSecret);
  const isDevSandboxEnabled = () =>
    !config.isProduction && config.devAuthBypass;

  router.get("/api/auth/providers", (req, res) => {
    const devEnabled = isDevSandboxEnabled();
    res.json({
      google: isGoogleConfigured(),
      github: isGithubConfigured(),
      devSandboxEnabled: devEnabled,
      devSandboxAccounts: devEnabled
        ? ["creator@vaani.studio", "admin@vaani.studio"]
        : [],
      authenticated: Boolean(req.auth),
    });
  });

  router.post(
    "/api/auth/dev-login",
    asyncHandler(async (req, res) => {
      if (!isDevSandboxEnabled()) {
        throw new HttpError(
          403,
          "DEV_AUTH_DISABLED",
          "Development sandbox login is disabled",
        );
      }

      const parsed = DevLoginRequestSchema.parse(req.body ?? {});
      const normalizedEmail = parsed.email.trim().toLowerCase();

      if (!DEV_SANDBOX_ALLOWLIST.has(normalizedEmail)) {
        throw new HttpError(
          403,
          "DEV_LOGIN_ALLOWLIST_ONLY",
          "Dev login only permits seeded sandbox accounts (creator@vaani.studio or admin@vaani.studio)",
        );
      }

      const user = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        include: { subscription: true },
      });

      if (!user || user.deletedAt !== null) {
        throw new HttpError(
          404,
          "SANDBOX_USER_NOT_FOUND",
          `Seeded sandbox user '${normalizedEmail}' was not found`,
        );
      }

      const { rawToken } = await issueSession(prisma, config, {
        userId: user.id,
        authMode: "dev_bypass",
        userAgent: req.get("user-agent"),
        ipAddress: req.ip,
      });

      await prisma.auditEvent.create({
        data: {
          actorId: user.id,
          action: "AUTH_DEV_LOGIN",
          targetType: "User",
          targetId: user.id,
          metadata: { email: user.email, role: user.role },
          ipAddress: req.ip ?? null,
        },
      });

      const usage = await getUserUsageBalance(prisma, user.id);

      res.cookie(
        SESSION_COOKIE_NAME,
        rawToken,
        sessionCookieOptions(config),
      );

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
        authMode: "dev_bypass",
      });
    }),
  );

  router.post(
    "/api/auth/logout",
    asyncHandler(async (req, res) => {
      const rawToken =
        typeof req.cookies?.[SESSION_COOKIE_NAME] === "string"
          ? req.cookies[SESSION_COOKIE_NAME]
          : undefined;

      if (rawToken) {
        const tokenHash = hashSessionToken(rawToken);
        await prisma.session.updateMany({
          where: { tokenHash, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      res.clearCookie(SESSION_COOKIE_NAME, clearSessionCookieOptions(config));
      res.json({ ok: true });
    }),
  );

  const startOAuth = (provider: OAuthProviderName) =>
    asyncHandler(async (req, res) => {
      if (provider === "google" && !isGoogleConfigured()) {
        throw new HttpError(
          503,
          "OAUTH_NOT_CONFIGURED",
          "Google OAuth credentials are not configured",
        );
      }
      if (provider === "github" && !isGithubConfigured()) {
        throw new HttpError(
          503,
          "OAUTH_NOT_CONFIGURED",
          "GitHub OAuth credentials are not configured",
        );
      }

      const state = generateRandomToken(32);
      const codeVerifier = generateRandomToken(32);
      const codeChallenge = createPkceChallenge(codeVerifier);
      const nonce = provider === "google" ? generateRandomToken(24) : undefined;
      const returnTo = sanitizeReturnTo(req.query.returnTo);
      const redirectUri = `${config.oauthRedirectBaseUrl}/api/auth/oauth/${provider}/callback`;

      const sealed = sealOAuthTransaction(
        {
          provider,
          state,
          codeVerifier,
          nonce,
          returnTo,
          exp: Date.now() + 10 * 60_000,
        },
        config.sessionSecret,
      );

      res.cookie(OAUTH_TX_COOKIE_NAME, sealed, {
        httpOnly: true,
        sameSite: "lax",
        secure: config.isProduction,
        path: "/",
        maxAge: 10 * 60_000,
      });

      if (provider === "google") {
        const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        url.searchParams.set("client_id", config.googleClientId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("scope", "openid email profile");
        url.searchParams.set("state", state);
        url.searchParams.set("code_challenge", codeChallenge);
        url.searchParams.set("code_challenge_method", "S256");
        if (nonce) url.searchParams.set("nonce", nonce);
        url.searchParams.set("access_type", "online");
        url.searchParams.set("prompt", "select_account");
        res.redirect(302, url.toString());
        return;
      }

      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", config.githubClientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "read:user user:email");
      url.searchParams.set("state", state);
      url.searchParams.set("code_challenge", codeChallenge);
      url.searchParams.set("code_challenge_method", "S256");
      res.redirect(302, url.toString());
    });

  const handleOAuthCallback = (provider: OAuthProviderName) =>
    asyncHandler(async (req, res) => {
      const txCookie =
        typeof req.cookies?.[OAUTH_TX_COOKIE_NAME] === "string"
          ? req.cookies[OAUTH_TX_COOKIE_NAME]
          : undefined;
      res.clearCookie(OAUTH_TX_COOKIE_NAME, clearSessionCookieOptions(config));

      if (typeof req.query.error === "string" && req.query.error.length > 0) {
        throw new HttpError(
          401,
          "OAUTH_PROVIDER_DENIED",
          `OAuth provider returned error: ${req.query.error}`,
        );
      }

      const code =
        typeof req.query.code === "string" ? req.query.code.trim() : "";
      const state =
        typeof req.query.state === "string" ? req.query.state.trim() : "";
      if (!code || !state) {
        throw new HttpError(
          400,
          "OAUTH_CALLBACK_INVALID",
          "Missing required OAuth code or state parameter",
        );
      }

      const tx = unsealOAuthTransaction(txCookie, config.sessionSecret);
      if (tx.provider !== provider) {
        throw new HttpError(
          400,
          "OAUTH_PROVIDER_MISMATCH",
          "OAuth callback provider does not match state transaction",
        );
      }
      if (!timingSafeEqualStrings(tx.state, state)) {
        throw new HttpError(
          400,
          "OAUTH_STATE_MISMATCH",
          "OAuth state mismatch",
        );
      }

      const redirectUri = `${config.oauthRedirectBaseUrl}/api/auth/oauth/${provider}/callback`;
      const identity = await oauthClient.exchangeCodeForIdentity(provider, {
        code,
        codeVerifier: tx.codeVerifier,
        redirectUri,
        expectedNonce: tx.nonce,
      });

      if (!identity.emailVerified) {
        throw new HttpError(
          403,
          "EMAIL_NOT_VERIFIED",
          "OAuth provider account must have a verified email address",
        );
      }

      const existingOAuth = await prisma.oAuthAccount.findUnique({
        where: {
          provider_providerAccountId: {
            provider: identity.provider,
            providerAccountId: identity.providerAccountId,
          },
        },
        include: {
          user: { include: { subscription: true } },
        },
      });

      let user;
      if (existingOAuth) {
        if (existingOAuth.user.deletedAt !== null) {
          throw new HttpError(
            403,
            "ACCOUNT_DELETED",
            "This account has been deleted",
          );
        }
        // Never store or forward provider tokens to browser
        await prisma.oAuthAccount.update({
          where: { id: existingOAuth.id },
          data: {
            accessToken: null,
            refreshToken: null,
            expiresAt: null,
          },
        });
        user = existingOAuth.user;
      } else {
        // OWASP security invariant: NEVER auto-link accounts solely by email across providers!
        const existingEmailUser = await prisma.user.findUnique({
          where: { email: identity.email },
        });
        if (existingEmailUser) {
          throw new HttpError(
            409,
            "OAUTH_ACCOUNT_LINK_REQUIRED",
            "An account with this email already exists under another sign-in provider. Automatic cross-provider email linking is disabled.",
          );
        }

        user = await prisma.$transaction(async (trx) => {
          const createdUser = await trx.user.create({
            data: {
              email: identity.email,
              name: identity.name,
              imageUrl: identity.imageUrl,
              role: "USER",
            },
          });

          await trx.subscription.create({
            data: {
              userId: createdUser.id,
              plan: "FREE",
              status: "ACTIVE",
              monthlyCharQuota: 50_000,
            },
          });

          await trx.usageLedger.create({
            data: {
              userId: createdUser.id,
              kind: "GRANT",
              characters: 50_000,
              note: "Initial Free plan monthly character grant",
            },
          });

          await trx.oAuthAccount.create({
            data: {
              userId: createdUser.id,
              provider: identity.provider,
              providerAccountId: identity.providerAccountId,
              accessToken: null,
              refreshToken: null,
            },
          });

          await trx.auditEvent.create({
            data: {
              actorId: createdUser.id,
              action: "OAUTH_USER_REGISTERED",
              targetType: "User",
              targetId: createdUser.id,
              metadata: {
                provider: identity.provider,
                email: createdUser.email,
              },
              ipAddress: req.ip ?? null,
            },
          });

          return trx.user.findUniqueOrThrow({
            where: { id: createdUser.id },
            include: { subscription: true },
          });
        });
      }

      const { rawToken } = await issueSession(prisma, config, {
        userId: user.id,
        authMode: "oauth",
        userAgent: req.get("user-agent"),
        ipAddress: req.ip,
      });

      await prisma.auditEvent.create({
        data: {
          actorId: user.id,
          action: "AUTH_OAUTH_LOGIN",
          targetType: "User",
          targetId: user.id,
          metadata: { provider: identity.provider },
          ipAddress: req.ip ?? null,
        },
      });

      res.cookie(
        SESSION_COOKIE_NAME,
        rawToken,
        sessionCookieOptions(config),
      );

      const accept = (req.get("accept") ?? "").toLowerCase();
      if (accept.includes("application/json")) {
        const usage = await getUserUsageBalance(prisma, user.id);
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
          authMode: "oauth",
        });
        return;
      }

      const dest = `${config.webUrl.replace(/\/+$/, "")}${tx.returnTo}`;
      res.redirect(302, dest);
    });

  router.get("/api/auth/oauth/google", startOAuth("google"));
  router.get("/api/auth/google", startOAuth("google"));
  router.get("/api/auth/oauth/google/callback", handleOAuthCallback("google"));
  router.get("/api/auth/google/callback", handleOAuthCallback("google"));

  router.get("/api/auth/oauth/github", startOAuth("github"));
  router.get("/api/auth/github", startOAuth("github"));
  router.get("/api/auth/oauth/github/callback", handleOAuthCallback("github"));
  router.get("/api/auth/github/callback", handleOAuthCallback("github"));

  return router;
}
