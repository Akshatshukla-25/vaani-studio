import crypto from "node:crypto";
import type { ApiConfig } from "../config.js";
import { HttpError } from "../errors.js";

export type OAuthProviderName = "google" | "github";

export interface OAuthTransaction {
  provider: OAuthProviderName;
  state: string;
  codeVerifier: string;
  nonce?: string;
  returnTo: string;
  exp: number;
}

export interface OAuthUserIdentity {
  provider: OAuthProviderName;
  providerAccountId: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  imageUrl: string | null;
}

export interface OAuthHttpClient {
  exchangeCodeForIdentity(
    provider: OAuthProviderName,
    params: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
      expectedNonce?: string;
    },
  ): Promise<OAuthUserIdentity>;
}

export function generateRandomToken(byteLen = 32): string {
  return crypto.randomBytes(byteLen).toString("base64url");
}

export function createPkceChallenge(codeVerifier: string): string {
  return crypto.createHash("sha256").update(codeVerifier).digest("base64url");
}

export function sanitizeReturnTo(raw: unknown): string {
  if (typeof raw !== "string") return "/studio";
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.includes("\r") ||
    trimmed.includes("\n")
  ) {
    return "/studio";
  }
  return trimmed;
}

function signPayload(encoded: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url");
}

export function sealOAuthTransaction(
  tx: OAuthTransaction,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify(tx), "utf8").toString(
    "base64url",
  );
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function unsealOAuthTransaction(
  rawCookie: string | undefined,
  secret: string,
): OAuthTransaction {
  if (!rawCookie) {
    throw new HttpError(
      400,
      "OAUTH_STATE_MISSING",
      "Missing OAuth transaction state cookie",
    );
  }
  const dotIdx = rawCookie.indexOf(".");
  if (dotIdx <= 0) {
    throw new HttpError(
      400,
      "OAUTH_STATE_INVALID",
      "Invalid OAuth transaction state",
    );
  }
  const encoded = rawCookie.slice(0, dotIdx);
  const sig = rawCookie.slice(dotIdx + 1);
  const expectedSig = signPayload(encoded, secret);

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    sigBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedBuf)
  ) {
    throw new HttpError(
      400,
      "OAUTH_STATE_TAMPERED",
      "OAuth transaction signature verification failed",
    );
  }

  let parsed: OAuthTransaction;
  try {
    parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8"),
    ) as OAuthTransaction;
  } catch {
    throw new HttpError(
      400,
      "OAUTH_STATE_INVALID",
      "Malformed OAuth transaction payload",
    );
  }

  if (!parsed || typeof parsed.exp !== "number" || parsed.exp < Date.now()) {
    throw new HttpError(
      400,
      "OAUTH_STATE_EXPIRED",
      "OAuth login session expired; please try again",
    );
  }

  return parsed;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function decodeJwtPayload(jwtToken: string): Record<string, unknown> {
  const parts = jwtToken.split(".");
  if (parts.length !== 3 || !parts[1]) {
    throw new HttpError(400, "INVALID_OIDC_TOKEN", "Malformed OIDC id_token");
  }
  try {
    return JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    ) as Record<string, unknown>;
  } catch {
    throw new HttpError(
      400,
      "INVALID_OIDC_TOKEN",
      "Failed parsing OIDC id_token payload",
    );
  }
}

export class DefaultOAuthHttpClient implements OAuthHttpClient {
  constructor(private readonly config: ApiConfig) {}

  async exchangeCodeForIdentity(
    provider: OAuthProviderName,
    params: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
      expectedNonce?: string;
    },
  ): Promise<OAuthUserIdentity> {
    if (provider === "google") {
      return this.exchangeGoogle(params);
    }
    return this.exchangeGithub(params);
  }

  private async exchangeGoogle(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    expectedNonce?: string;
  }): Promise<OAuthUserIdentity> {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        client_id: this.config.googleClientId,
        client_secret: this.config.googleClientSecret,
        code: params.code,
        code_verifier: params.codeVerifier,
        grant_type: "authorization_code",
        redirect_uri: params.redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      throw new HttpError(
        401,
        "OAUTH_EXCHANGE_FAILED",
        "Google token exchange failed",
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
    };
    if (!tokenJson.access_token) {
      throw new HttpError(
        401,
        "OAUTH_EXCHANGE_FAILED",
        "Google response missing access token",
      );
    }

    if (tokenJson.id_token) {
      const claims = decodeJwtPayload(tokenJson.id_token);
      if (claims.aud !== this.config.googleClientId) {
        throw new HttpError(
          401,
          "INVALID_OIDC_AUDIENCE",
          "OIDC id_token audience mismatch",
        );
      }
      if (
        claims.iss !== "https://accounts.google.com" &&
        claims.iss !== "accounts.google.com"
      ) {
        throw new HttpError(
          401,
          "INVALID_OIDC_ISSUER",
          "OIDC id_token issuer mismatch",
        );
      }
      if (
        typeof claims.exp === "number" &&
        claims.exp * 1000 < Date.now() - 30_000
      ) {
        throw new HttpError(401, "EXPIRED_OIDC_TOKEN", "OIDC id_token expired");
      }
      if (
        params.expectedNonce &&
        (typeof claims.nonce !== "string" ||
          !timingSafeEqualStrings(claims.nonce, params.expectedNonce))
      ) {
        throw new HttpError(
          401,
          "INVALID_OIDC_NONCE",
          "OIDC nonce mismatch",
        );
      }
    }

    const userInfoRes = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!userInfoRes.ok) {
      throw new HttpError(
        401,
        "OAUTH_USERINFO_FAILED",
        "Failed fetching Google user profile",
      );
    }

    const info = (await userInfoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!info.sub || !info.email) {
      throw new HttpError(
        400,
        "OAUTH_PROFILE_INCOMPLETE",
        "Google profile did not include sub or email",
      );
    }

    return {
      provider: "google",
      providerAccountId: info.sub,
      email: info.email.trim().toLowerCase(),
      emailVerified: Boolean(info.email_verified),
      name: info.name ?? null,
      imageUrl: info.picture ?? null,
    };
  }

  private async exchangeGithub(params: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<OAuthUserIdentity> {
    const tokenRes = await fetch(
      "https://github.com/login/oauth/access_token",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          client_id: this.config.githubClientId,
          client_secret: this.config.githubClientSecret,
          code: params.code,
          code_verifier: params.codeVerifier,
          redirect_uri: params.redirectUri,
        }),
      },
    );

    if (!tokenRes.ok) {
      throw new HttpError(
        401,
        "OAUTH_EXCHANGE_FAILED",
        "GitHub token exchange failed",
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      error?: string;
    };
    if (!tokenJson.access_token || tokenJson.error) {
      throw new HttpError(
        401,
        "OAUTH_EXCHANGE_FAILED",
        tokenJson.error ?? "GitHub did not issue an access token",
      );
    }

    const ghHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "Vaani-Studio-API",
    };

    const [userRes, emailsRes] = await Promise.all([
      fetch("https://api.github.com/user", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(15_000),
      }),
      fetch("https://api.github.com/user/emails", {
        headers: ghHeaders,
        signal: AbortSignal.timeout(15_000),
      }),
    ]);

    if (!userRes.ok) {
      throw new HttpError(
        401,
        "OAUTH_USERINFO_FAILED",
        "Failed fetching GitHub user profile",
      );
    }

    const ghUser = (await userRes.json()) as {
      id?: number | string;
      login?: string;
      name?: string | null;
      avatar_url?: string | null;
      email?: string | null;
    };

    let verifiedEmail: string | null = null;
    if (emailsRes.ok) {
      const emails = (await emailsRes.json()) as Array<{
        email: string;
        primary: boolean;
        verified: boolean;
      }>;
      const primaryVerified = emails.find((e) => e.primary && e.verified);
      const anyVerified = emails.find((e) => e.verified);
      verifiedEmail =
        primaryVerified?.email ?? anyVerified?.email ?? null;
    }

    if (!ghUser.id) {
      throw new HttpError(
        400,
        "OAUTH_PROFILE_INCOMPLETE",
        "GitHub profile missing numeric id",
      );
    }

    const email = (verifiedEmail ?? ghUser.email ?? "").trim().toLowerCase();
    if (!email) {
      throw new HttpError(
        403,
        "EMAIL_NOT_VERIFIED",
        "GitHub account must have a verified email address",
      );
    }

    return {
      provider: "github",
      providerAccountId: String(ghUser.id),
      email,
      emailVerified: Boolean(verifiedEmail),
      name: ghUser.name ?? ghUser.login ?? null,
      imageUrl: ghUser.avatar_url ?? null,
    };
  }
}
