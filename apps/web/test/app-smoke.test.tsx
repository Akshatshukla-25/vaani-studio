import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { MotionConfig } from "framer-motion";
import { AudioTransportProvider, useAudioTransport } from "@vaani/ui";
import { App } from "../src/App";
import { AuthProvider } from "../src/context/AuthContext";
import { ThemeProvider } from "../src/context/ThemeContext";
import { RequireAuth } from "../src/features/auth";
import { AppShell } from "../src/features/shell";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_PEAKS = Array.from({ length: 32 }, (_, i) =>
  Number((0.25 + 0.65 * Math.abs(Math.sin(i * 0.4))).toFixed(3)),
);

const CREATOR_ME = {
  user: {
    id: "user_creator_1",
    email: "creator@vaani.studio",
    name: "Vaani Studio Creator",
    imageUrl: null,
    role: "USER",
    createdAt: "2026-12-25T10:00:00.000Z",
  },
  subscription: {
    id: "sub_1",
    plan: "CREATOR",
    status: "ACTIVE",
    monthlyCharQuota: 250000,
  },
  usage: {
    monthlyCharQuota: 250000,
    grantedChars: 250000,
    usedChars: 1200,
    reservedChars: 0,
    remainingChars: 248800,
  },
  authMode: "dev_bypass",
};

const ADMIN_ME = {
  user: {
    id: "user_admin_1",
    email: "admin@vaani.studio",
    name: "Vaani Platform Admin",
    imageUrl: null,
    role: "ADMIN",
    createdAt: "2026-12-25T10:00:00.000Z",
  },
  subscription: {
    id: "sub_2",
    plan: "ENTERPRISE",
    status: "ACTIVE",
    monthlyCharQuota: 2000000,
  },
  usage: {
    monthlyCharQuota: 2000000,
    grantedChars: 2000000,
    usedChars: 0,
    reservedChars: 0,
    remainingChars: 2000000,
  },
  authMode: "dev_bypass",
};

const PROVIDERS = {
  google: false,
  github: false,
  devSandboxEnabled: true,
  devSandboxAccounts: ["creator@vaani.studio", "admin@vaani.studio"],
};

const HEALTH = {
  status: "ok",
  service: "vaani-api",
  version: "0.1.0",
  checks: {
    postgres: true,
    redis: true,
    s3: true,
    inference: "ok",
    kokoroLoaded: true,
  },
  timestamp: "2026-12-25T12:00:00.000Z",
};

function setupFetchMock(options: {
  initialMe?: unknown;
  devLoginMe?: unknown;
  providers?: Record<string, unknown>;
  onAudition?: (body: Record<string, unknown>) => void;
}) {
  let activeMe = options.initialMe ?? null;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();

    if (url === "/health") {
      return jsonResponse(HEALTH);
    }
    if (url === "/api/auth/providers") {
      return jsonResponse(options.providers ?? PROVIDERS);
    }
    if (url === "/api/me") {
      if (!activeMe) {
        return jsonResponse(
          { error: { code: "UNAUTHORIZED", message: "Authentication required" } },
          401,
        );
      }
      return jsonResponse(activeMe);
    }
    if (url === "/api/auth/dev-login" && method === "POST") {
      activeMe = options.devLoginMe ?? CREATOR_ME;
      return jsonResponse(activeMe);
    }
    if (url === "/api/auth/logout" && method === "POST") {
      activeMe = null;
      return jsonResponse({ ok: true });
    }
    if (url === "/api/public/voices") {
      return jsonResponse({
        voices: [
          {
            id: "v_heart",
            slug: "af_heart",
            name: "Heart",
            displayName: "American Female - Heart",
            engine: "ENGINE_A",
            language: "en-us",
            gender: "FEMALE",
            style: "Intimate & Natural",
            blendSpec: null,
            license: "Apache-2.0",
            isFeatured: true,
            isActive: true,
          },
          {
            id: "v_manhwa",
            slug: "am_adam_michael",
            name: "YouTube Storyteller (Adam + Michael)",
            displayName: "YouTube Storyteller (60% Adam + 40% Michael)",
            engine: "ENGINE_A",
            language: "en-us",
            gender: "MALE",
            style: "Balanced Storytelling",
            blendSpec: [
              { voiceId: "am_adam", weight: 0.6 },
              { voiceId: "am_michael", weight: 0.4 },
            ],
            license: "Apache-2.0",
            isFeatured: true,
            isActive: true,
          },
          {
            id: "v_editorial",
            slug: "vaani_editorial_v1",
            name: "Vaani Editorial v1",
            displayName: "Vaani Editorial v1 (Fine-Tuned English)",
            engine: "ENGINE_B",
            language: "en-us",
            gender: "MALE",
            style: "Warm Studio Documentary",
            blendSpec: null,
            license: "Vaani-Consent-Verified-1.0",
            isFeatured: true,
            isActive: true,
          },
        ],
        total: 3,
      });
    }
    if (url.startsWith("/api/models")) {
      return jsonResponse({ models: [], supportedLanguages: ["en-us", "hi"] });
    }
    if (url.startsWith("/api/voices")) {
      return jsonResponse({ voices: [], total: 0 });
    }
    if (url.startsWith("/api/projects")) {
      return jsonResponse({ projects: [], total: 0 });
    }
    if (url.startsWith("/api/generations")) {
      return jsonResponse({ generations: [], total: 0 });
    }
    if (url.startsWith("/api/admin/datasets")) {
      return jsonResponse({ datasets: [] });
    }
    if (url.startsWith("/api/admin/training-runs")) {
      return jsonResponse({ trainingRuns: [] });
    }
    if (url.startsWith("/api/admin/models")) {
      return jsonResponse({ models: [] });
    }
    if (url.startsWith("/api/admin/audit-events")) {
      return jsonResponse({ events: [], total: 0 });
    }
    if (url === "/api/public/audition" && method === "POST") {
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      options.onAudition?.(parsedBody);
      return jsonResponse(
        {
          key: "aud_1234567890abcdef1234567890abcdef",
          audioUrl: "/api/public/audition/aud_1234567890abcdef1234567890abcdef",
          contentType: "audio/mpeg",
          durationMs: 3600,
          waveformPeaks: SAMPLE_PEAKS,
          voiceId: String(parsedBody.voiceId ?? "af_heart"),
          modelVersion: "kokoro-82m-v1.0",
          expiresInSec: 900,
        },
        201,
      );
    }
    return jsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  window.localStorage.removeItem("vaani-theme");
  document.documentElement.removeAttribute("data-theme");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Vaani Web Phase 3a Smoke Tests", () => {
  it("skips GET /api/me on landing when /api/auth/providers reports authenticated: false", async () => {
    const fetchMock = setupFetchMock({
      initialMe: null,
      providers: { ...PROVIDERS, authenticated: false },
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Words into sound." }),
      ).toBeInTheDocument();
    });

    const calledUrls = fetchMock.mock.calls.map(([arg]) =>
      typeof arg === "string" ? arg : arg.toString(),
    );
    expect(calledUrls).toContain("/api/auth/providers");
    expect(calledUrls).not.toContain("/api/me");
  });

  it("renders the flagship Bauhaus landing page and completes live public audition", async () => {
    let capturedVoiceId = "";
    setupFetchMock({
      onAudition: (body) => {
        capturedVoiceId = String(body.voiceId ?? "");
      },
    });

    render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole("heading", { name: "Words into sound." }),
    ).toBeInTheDocument();
    expect(screen.getByText("SPEECH SYSTEM 01")).toBeInTheDocument();
    expect(screen.getByText("59")).toBeInTheDocument();
    expect(screen.getByText("Kokoro model")).toBeInTheDocument();
    expect(screen.getByText("24 kHz")).toBeInTheDocument();
    expect(screen.getByTestId("audition-word-readout")).toBeInTheDocument();
    expect(screen.getByText("Form. Function. Sound.")).toBeInTheDocument();

    const manhwaPreset = screen.getByRole("button", {
      name: "Manhwa Storyteller",
    });
    fireEvent.click(manhwaPreset);

    const synthBtn = screen.getByRole("button", { name: /Synthesize Live/i });
    fireEvent.click(synthBtn);

    await waitFor(() => {
      expect(capturedVoiceId).toBe("am_adam_michael");
    });

    await waitFor(() => {
      expect(
        screen.getByText(/YouTube Storyteller \(Adam \+ Michael\) · Live Render/i),
      ).toBeInTheDocument();
    });

    // Verify 9-language matrix filtering works cleanly
    fireEvent.click(screen.getByRole("button", { name: "ES" }));
    expect(screen.getByText(/ef_dora/)).toBeInTheDocument();
  });

  it("toggles light and dark theme with localStorage persistence on landing and shell", async () => {
    setupFetchMock({
      initialMe: CREATOR_ME,
      providers: { ...PROVIDERS, authenticated: true },
    });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/"]}>
        <App />
      </MemoryRouter>,
    );

    const themeBtn = screen.getByTestId("theme-toggle");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(themeBtn).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(themeBtn);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("vaani-theme")).toBe("dark");
    expect(themeBtn).toHaveAttribute("aria-pressed", "true");

    unmount();

    render(
      <MemoryRouter initialEntries={["/studio"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("shell-theme-toggle")).toBeInTheDocument();
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    fireEvent.click(screen.getByTestId("shell-theme-toggle"));
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(window.localStorage.getItem("vaani-theme")).toBe("light");
  });

  it("redirects unauthenticated /studio visit to /login and signs in via dev sandbox", async () => {
    setupFetchMock({
      initialMe: null,
      devLoginMe: CREATOR_ME,
    });

    render(
      <MemoryRouter initialEntries={["/studio"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Studio access, verified by design/i }),
      ).toBeInTheDocument();
    });

    const creatorBtn = screen.getByRole("button", {
      name: /Creator — creator@vaani\.studio/i,
    });
    fireEvent.click(creatorBtn);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: "Speech Synthesis & Cast Workspace",
        }),
      ).toBeInTheDocument();
    });

    expect(screen.getByTestId("quota-badge")).toHaveTextContent("248,800");
    await waitFor(() => {
      expect(screen.getByTestId("engine-health-badge")).toHaveTextContent(
        "ENGINES READY",
      );
    });
  });

  it("shows 403 guard when non-admin USER visits /model-lab, and grants access to ADMIN", async () => {
    setupFetchMock({ initialMe: CREATOR_ME });

    const { unmount } = render(
      <MemoryRouter initialEntries={["/model-lab"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText("403 FORBIDDEN")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", {
          name: /ML Operator Admin role required for Model Lab/i,
        }),
      ).toBeInTheDocument();
    });

    unmount();

    setupFetchMock({ initialMe: ADMIN_ME });

    render(
      <MemoryRouter initialEntries={["/model-lab"]}>
        <App />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: "Engine B Fine-Tuning & Governance",
        }),
      ).toBeInTheDocument();
    });
  });

  it("persists CompactAudioTransport dock inside AppShell across route navigation", async () => {
    setupFetchMock({ initialMe: CREATOR_ME });

    function StudioProbe() {
      const transport = useAudioTransport();
      const navigate = useNavigate();
      return (
        <div>
          <button
            type="button"
            onClick={() =>
              transport.playTrack({
                id: "gen_1",
                title: "Chapter 01 Narration",
                src: "/api/generations/gen_1/audio",
                peaks: SAMPLE_PEAKS,
                durationMs: 3600,
                engine: "ENGINE_A",
                language: "en-us",
              })
            }
          >
            Play Sample Track
          </button>
          <button type="button" onClick={() => navigate("/voices")}>
            Go Voices
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={["/studio"]}>
        <MotionConfig reducedMotion="user">
          <ThemeProvider>
            <AuthProvider>
              <AudioTransportProvider>
                <Routes>
                  <Route
                    element={
                      <RequireAuth>
                        <AppShell />
                      </RequireAuth>
                    }
                  >
                    <Route path="/studio" element={<StudioProbe />} />
                    <Route path="/voices" element={<div>Voices Probe Ready</div>} />
                  </Route>
                </Routes>
              </AudioTransportProvider>
            </AuthProvider>
          </ThemeProvider>
        </MotionConfig>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Play Sample Track" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Play Sample Track" }));
    expect(
      screen.getByRole("complementary", { name: "Global audio transport" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Chapter 01 Narration")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Go Voices" }));
    await waitFor(() => {
      expect(screen.getByText("Voices Probe Ready")).toBeInTheDocument();
    });
    expect(
      screen.getByRole("complementary", { name: "Global audio transport" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Chapter 01 Narration")).toBeInTheDocument();
  });
});
