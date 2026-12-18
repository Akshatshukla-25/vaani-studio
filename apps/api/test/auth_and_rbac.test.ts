import assert from "node:assert/strict";
import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { disconnectPrisma, prisma } from "@vaani/database";
import { createApp, type VaaniApiInstance } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import type { OAuthHttpClient, OAuthUserIdentity } from "../src/lib/oauth.js";
import type { QueueManager } from "../src/lib/queues.js";
import type { InferenceClient } from "../src/lib/inference.js";
import type { ObjectStorageClient } from "../src/lib/s3.js";
import { Readable } from "node:stream";

function extractCookie(setCookieHeader: string[] | undefined, name: string): string | undefined {
  if (!setCookieHeader) return undefined;
  for (const raw of setCookieHeader) {
    const first = raw.split(";")[0] ?? "";
    const eq = first.indexOf("=");
    if (eq > 0 && first.slice(0, eq) === name) {
      return decodeURIComponent(first.slice(eq + 1));
    }
  }
  return undefined;
}

function makeStubQueues(): QueueManager {
  return {
    async enqueueAudioGeneration(p) {
      return p.generationId;
    },
    async removeAudioGeneration() {},
    async enqueueTrainingRun(p) {
      return p.trainingRunId;
    },
    async checkHealth() {
      return true;
    },
    async close() {},
  };
}

function makeStubInference(): InferenceClient {
  return {
    async health() {
      return { status: "ok", service: "vaani-inference", kokoro_loaded: true };
    },
    async synthesize() {
      return {
        storageKey: "public-auditions/test.mp3",
        contentType: "audio/mpeg",
        durationMs: 1200,
        waveformPeaks: new Array(64).fill(0.5),
        modelVersion: "kokoro-82m-v1.0",
        processingMs: 100,
      };
    },
    async registerModel(input) {
      return {
        registered: true,
        slug: input.slug,
        engineType: "ENGINE_B",
      };
    },
  };
}

function makeStubStorage(): ObjectStorageClient {
  return {
    async checkHealth() {
      return true;
    },
    async getObjectRange() {
      const buf = Buffer.from("ID3-TEST-AUDIO");
      return {
        stream: Readable.from(buf),
        contentType: "audio/mpeg",
        contentLength: buf.length,
        statusCode: 200,
      };
    },
    async deleteObject() {},
  };
}

describe("Authentication, OAuth 2.0 PKCE, Sessions, RBAC, and Account Deletion", () => {
  let api: VaaniApiInstance;
  let oauthBehavior: (
    provider: "google" | "github",
    code: string,
  ) => Promise<OAuthUserIdentity>;
  const createdUserIds: string[] = [];

  beforeAll(() => {
    const config = loadConfig({
      nodeEnv: "development",
      devAuthBypass: true,
      googleClientId: "test-google-client-id",
      googleClientSecret: "test-google-client-secret",
      githubClientId: "test-github-client-id",
      githubClientSecret: "test-github-client-secret",
    });

    const oauthClient: OAuthHttpClient = {
      async exchangeCodeForIdentity(provider, params) {
        return oauthBehavior(provider, params.code);
      },
    };

    api = createApp({
      config,
      prisma,
      queues: makeStubQueues(),
      storage: makeStubStorage(),
      inference: makeStubInference(),
      oauthClient,
    });
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.auditEvent.deleteMany({
        where: { actorId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await api.close();
    await disconnectPrisma();
  });

  it("GET /api/auth/providers reports google, github, and devSandboxEnabled", async () => {
    const res = await request(api.app).get("/api/auth/providers");
    expect(res.status).toBe(200);
    expect(res.body.google).toBe(true);
    expect(res.body.github).toBe(true);
    expect(res.body.devSandboxEnabled).toBe(true);
    expect(res.body.devSandboxAccounts).toEqual([
      "creator@vaani.studio",
      "admin@vaani.studio",
    ]);
    expect(res.body.authenticated).toBe(false);
  });

  it("strictly disables /api/auth/dev-login in production or when DEV_AUTH_BYPASS=false", async () => {
    const prodApi = createApp({
      config: loadConfig({ nodeEnv: "production", devAuthBypass: true }),
      prisma,
      queues: makeStubQueues(),
      storage: makeStubStorage(),
      inference: makeStubInference(),
    });

    const provRes = await request(prodApi.app).get("/api/auth/providers");
    expect(provRes.body.devSandboxEnabled).toBe(false);

    const loginRes = await request(prodApi.app)
      .post("/api/auth/dev-login")
      .send({ email: "admin@vaani.studio" });
    expect(loginRes.status).toBe(403);
    expect(loginRes.body.error.code).toBe("DEV_AUTH_DISABLED");

    await prodApi.close();
  });

  it("dev-login issues hashed DB session + HttpOnly cookie, ignores client role override, and logout revokes it", async () => {
    const badRes = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "random@evil.example" });
    expect(badRes.status).toBe(403);

    const loginRes = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio", role: "ADMIN" });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe("creator@vaani.studio");
    expect(loginRes.body.user.role).toBe("USER");
    expect(loginRes.body.authMode).toBe("dev_bypass");

    const setCookies = loginRes.headers["set-cookie"] as unknown as string[];
    const sid = extractCookie(setCookies, "vaani_sid");
    assert.ok(sid && sid.length > 20);
    expect(setCookies.some((c) => c.includes("HttpOnly"))).toBe(true);
    expect(setCookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);

    // Verify DB stores sha256(token), never raw token
    const expectedHash = crypto.createHash("sha256").update(sid).digest("hex");
    const dbSession = await prisma.session.findUnique({
      where: { tokenHash: expectedHash },
    });
    assert.ok(dbSession);
    expect(dbSession.revokedAt).toBeNull();

    const meRes = await request(api.app)
      .get("/api/me")
      .set("Cookie", `vaani_sid=${sid}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe("creator@vaani.studio");
    expect(meRes.body.usage.remainingChars).toBeGreaterThan(0);

    const authProvRes = await request(api.app)
      .get("/api/auth/providers")
      .set("Cookie", `vaani_sid=${sid}`);
    expect(authProvRes.status).toBe(200);
    expect(authProvRes.body.authenticated).toBe(true);

    // Logout revokes session
    const logoutRes = await request(api.app)
      .post("/api/auth/logout")
      .set("Cookie", `vaani_sid=${sid}`);
    expect(logoutRes.status).toBe(200);

    const revokedSession = await prisma.session.findUnique({
      where: { tokenHash: expectedHash },
    });
    expect(revokedSession?.revokedAt).not.toBeNull();

    const afterLogout = await request(api.app)
      .get("/api/me")
      .set("Cookie", `vaani_sid=${sid}`);
    expect(afterLogout.status).toBe(401);
  });

  it("enforces RBAC 401 (unauth) and 403 (USER) on all /api/admin/* endpoints", async () => {
    const unauthRes = await request(api.app).get("/api/admin/datasets");
    expect(unauthRes.status).toBe(401);

    const creatorLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "creator@vaani.studio" });
    const creatorCookie = creatorLogin.headers["set-cookie"] as unknown as string[];

    const adminRoutes = [
      { method: "get" as const, path: "/api/admin/datasets" },
      { method: "get" as const, path: "/api/admin/training-runs" },
      { method: "post" as const, path: "/api/admin/training-runs" },
      { method: "get" as const, path: "/api/admin/training-runs/some-id" },
      { method: "get" as const, path: "/api/admin/training-runs/some-id/samples/a.wav" },
      { method: "post" as const, path: "/api/admin/training-runs/some-id/approve" },
      { method: "get" as const, path: "/api/admin/models" },
      { method: "post" as const, path: "/api/admin/models/some-id/deploy" },
      { method: "get" as const, path: "/api/admin/audit-events" },
    ];

    for (const r of adminRoutes) {
      const res = await request(api.app)
        [r.method](r.path)
        .set("Cookie", creatorCookie);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }

    const adminLogin = await request(api.app)
      .post("/api/auth/dev-login")
      .send({ email: "admin@vaani.studio" });
    const adminCookie = adminLogin.headers["set-cookie"] as unknown as string[];

    const datasetsRes = await request(api.app)
      .get("/api/admin/datasets")
      .set("Cookie", adminCookie);
    expect(datasetsRes.status).toBe(200);
    expect(datasetsRes.body.datasets.length).toBeGreaterThanOrEqual(1);
  });

  it("executes OAuth PKCE flow, blocks tampered state, and NEVER auto-links accounts across providers by email", async () => {
    const email = `oauth-alice-${Date.now()}@example.com`;

    // 1. Start Google OAuth
    const startGoogle = await request(api.app).get("/api/auth/oauth/google");
    expect(startGoogle.status).toBe(302);
    const location = new URL(startGoogle.headers.location!);
    const state = location.searchParams.get("state")!;
    const codeChallenge = location.searchParams.get("code_challenge")!;
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(state.length).toBeGreaterThan(20);
    expect(codeChallenge.length).toBeGreaterThan(20);

    const txCookie = extractCookie(
      startGoogle.headers["set-cookie"] as unknown as string[],
      "vaani_oauth_tx",
    );
    assert.ok(txCookie);

    // 2. Reject mismatched state
    const badState = await request(api.app)
      .get(`/api/auth/oauth/google/callback?code=c1&state=wrong-state`)
      .set("Cookie", `vaani_oauth_tx=${txCookie}`);
    expect(badState.status).toBe(400);

    // 3. Reject unverified email
    oauthBehavior = async () => ({
      provider: "google",
      providerAccountId: "google-sub-alice-1",
      email,
      emailVerified: false,
      name: "Alice Unverified",
      imageUrl: null,
    });
    const unverifiedRes = await request(api.app)
      .get(`/api/auth/oauth/google/callback?code=c1&state=${encodeURIComponent(state)}`)
      .set("Cookie", `vaani_oauth_tx=${txCookie}`);
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error.code).toBe("EMAIL_NOT_VERIFIED");

    // 4. Verified Google login registers user & issues oauth session without exposing provider tokens
    const startGoogle2 = await request(api.app).get("/api/auth/oauth/google");
    const state2 = new URL(startGoogle2.headers.location!).searchParams.get("state")!;
    const txCookie2 = extractCookie(
      startGoogle2.headers["set-cookie"] as unknown as string[],
      "vaani_oauth_tx",
    )!;

    oauthBehavior = async () => ({
      provider: "google",
      providerAccountId: "google-sub-alice-1",
      email,
      emailVerified: true,
      name: "Alice Google",
      imageUrl: "https://example.com/alice.png",
    });

    const cbGoogle = await request(api.app)
      .get(`/api/auth/oauth/google/callback?code=ok&state=${encodeURIComponent(state2)}`)
      .set("Accept", "application/json")
      .set("Cookie", `vaani_oauth_tx=${txCookie2}`);

    expect(cbGoogle.status).toBe(200);
    expect(cbGoogle.body.user.email).toBe(email);
    expect(cbGoogle.body.authMode).toBe("oauth");
    expect(JSON.stringify(cbGoogle.body)).not.toContain("accessToken");
    createdUserIds.push(cbGoogle.body.user.id);

    const aliceCookie = cbGoogle.headers["set-cookie"] as unknown as string[];

    // 5. GitHub OAuth returning the SAME email must NOT auto-link across providers!
    const startGithub = await request(api.app).get("/api/auth/oauth/github");
    expect(startGithub.status).toBe(302);
    const ghState = new URL(startGithub.headers.location!).searchParams.get("state")!;
    const ghTxCookie = extractCookie(
      startGithub.headers["set-cookie"] as unknown as string[],
      "vaani_oauth_tx",
    )!;

    oauthBehavior = async () => ({
      provider: "github",
      providerAccountId: "github-999111",
      email,
      emailVerified: true,
      name: "Alice GitHub",
      imageUrl: null,
    });

    const cbGithub = await request(api.app)
      .get(`/api/auth/oauth/github/callback?code=ghok&state=${encodeURIComponent(ghState)}`)
      .set("Cookie", `vaani_oauth_tx=${ghTxCookie}`);

    expect(cbGithub.status).toBe(409);
    expect(cbGithub.body.error.code).toBe("OAUTH_ACCOUNT_LINK_REQUIRED");

    const linkedGithub = await prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider: "github",
          providerAccountId: "github-999111",
        },
      },
    });
    expect(linkedGithub).toBeNull();

    // 6. Privacy deletion revokes sessions & anonymizes user
    const delRes = await request(api.app)
      .delete("/api/account")
      .set("Cookie", aliceCookie);
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDel = await request(api.app)
      .get("/api/me")
      .set("Cookie", aliceCookie);
    expect(afterDel.status).toBe(401);

    const deletedUser = await prisma.user.findUniqueOrThrow({
      where: { id: cbGoogle.body.user.id },
    });
    expect(deletedUser.deletedAt).not.toBeNull();
    expect(deletedUser.email).toContain("deleted.vaani.invalid");
  });
});
