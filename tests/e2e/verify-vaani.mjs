import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const CHROME_PATH =
  process.env.CHROME_EXECUTABLE_PATH ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR ??
  "/Users/akshatshukla/.gemini/antigravity/brain/18aad87e-1172-4029-86e3-dc2544976de5";

function assert(cond, msg) {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

function parseRgb(rgbString) {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgbString || "");
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function relativeLuminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(bgRgb, fgRgb) {
  const l1 = relativeLuminance(bgRgb);
  const l2 = relativeLuminance(fgRgb);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

async function checkNoHorizontalOverflow(page, label, overflowErrors) {
  const info = await page.evaluate(() => {
    const scrollWidth = document.documentElement.scrollWidth;
    const innerWidth = window.innerWidth;
    const offenders = [];
    if (scrollWidth > innerWidth + 1) {
      for (const el of document.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.right > innerWidth + 1 || r.left < -1) {
          offenders.push({
            tag: el.tagName,
            cls: typeof el.className === "string" ? el.className : "",
            text: (el.textContent || "").slice(0, 50).trim(),
            left: Math.round(r.left),
            right: Math.round(r.right),
            width: Math.round(r.width),
          });
        }
      }
    }
    return { scrollWidth, innerWidth, offenders: offenders.slice(0, 8) };
  });
  if (info.scrollWidth > info.innerWidth + 1) {
    overflowErrors.push({ label, ...info });
  }
}

async function checkVisibleSvgsAndImages(page, label, mediaErrors) {
  const broken = await page.evaluate(() => {
    const issues = [];
    for (const img of document.querySelectorAll("img")) {
      const style = window.getComputedStyle(img);
      if (style.display !== "none" && (!img.complete || img.naturalWidth === 0)) {
        issues.push(`Broken img: ${img.src}`);
      }
    }
    for (const svg of document.querySelectorAll("svg")) {
      const rect = svg.getBoundingClientRect();
      const style = window.getComputedStyle(svg);
      if (style.display !== "none" && (rect.width === 0 || rect.height === 0)) {
        issues.push(`Zero-size svg: ${svg.getAttribute("aria-label") || svg.className.baseVal}`);
      }
    }
    return issues;
  });
  if (broken.length > 0) {
    mediaErrors.push({ label, broken });
  }
}

async function verifyAudioLoadable(audioLocator) {
  const src = await audioLocator.getAttribute("src");
  assert(src && src.length > 0, "Expected <audio> to have non-empty src");
  const info = await audioLocator.evaluate(async (el) => {
    if (el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0) {
      return { readyState: el.readyState, duration: el.duration, error: null };
    }
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        resolve({
          readyState: el.readyState,
          duration: el.duration,
          error: el.error ? el.error.message || String(el.error.code) : "timeout",
        });
      }, 10000);
      const onLoaded = () => {
        clearTimeout(timer);
        resolve({
          readyState: el.readyState,
          duration: el.duration,
          error: null,
        });
      };
      const onErr = () => {
        clearTimeout(timer);
        resolve({
          readyState: el.readyState,
          duration: el.duration,
          error: el.error ? el.error.message || String(el.error.code) : "media error",
        });
      };
      el.addEventListener("loadedmetadata", onLoaded, { once: true });
      el.addEventListener("error", onErr, { once: true });
      el.load();
    });
  });
  return { src, ...info };
}

async function waitForHealthReady(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="engine-health-badge"]');
      return el && el.textContent && el.textContent.includes("ENGINES READY");
    },
    null,
    { timeout: 15000 },
  );
}

async function run() {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--autoplay-policy=no-user-gesture-required"],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const http500s = [];
  const unexpectedHttp4xxs = [];
  const overflowErrors = [];
  const mediaErrors = [];
  const audioErrors = [];
  const results = {};

  function attachTelemetry(page, contextLabel, options = {}) {
    page.on("pageerror", (err) => {
      pageErrors.push(`[${contextLabel}] ${err.message}`);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`[${contextLabel}] ${msg.text()}`);
      }
    });
    page.on("response", (res) => {
      const status = res.status();
      const url = res.url();
      if (status >= 500) {
        http500s.push(`[${contextLabel}] ${status} ${url}`);
      } else if (status >= 400) {
        const allowed = (options.allowed4xx || []).some((fn) => fn(status, url));
        if (!allowed) {
          unexpectedHttp4xxs.push(`[${contextLabel}] ${status} ${url}`);
        }
      }
    });
  }

  const desktopCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  });
  const page = await desktopCtx.newPage();
  attachTelemetry(page, "desktop");

  try {
    // =========================================================================
    // A. Integrated Flagship Landing (/): Light/Dark, Lenis, Framer Motion, Audition
    // =========================================================================
    console.log("==> Step A: Integrated Flagship Landing (/) Light + Dark + Lenis + Audition");
    await page.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await page.getByText("INFERENCE LIVE").waitFor({ timeout: 15000 });
    await page.waitForTimeout(450); // allow hero Framer Motion entrance to settle
    await checkNoHorizontalOverflow(page, "desktop / light", overflowErrors);
    await checkVisibleSvgsAndImages(page, "desktop / light", mediaErrors);

    // Verify Bauhaus #art SVG concentric rings
    const ringCount = await page.locator("svg#art .vaani-hero-art__ring").count();
    assert(ringCount === 3, `Expected 3 concentric rings in svg#art, got ${ringCount}`);

    // Verify light theme colors & contrast
    const lightThemeInfo = await page.evaluate(() => {
      const htmlTheme = document.documentElement.getAttribute("data-theme");
      const bodyStyle = window.getComputedStyle(document.body);
      return {
        htmlTheme,
        bg: bodyStyle.backgroundColor,
        fg: bodyStyle.color,
      };
    });
    assert(lightThemeInfo.htmlTheme === "light", `Expected initial light theme, got ${lightThemeInfo.htmlTheme}`);
    const lightContrast = contrastRatio(parseRgb(lightThemeInfo.bg), parseRgb(lightThemeInfo.fg));
    assert(lightContrast >= 7.0, `Expected high light theme contrast, got ${lightContrast.toFixed(2)}`);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "08-integrated-flagship-light.png"),
      fullPage: false,
    });

    // Live audition with Manhwa blend (am_adam_michael) + synchronized #read word readout
    await page.getByRole("button", { name: "Manhwa Storyteller" }).click();
    const auditionRespPromise = page.waitForResponse(
      (res) => res.url().includes("/api/public/audition") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /Synthesize Live/i }).click();
    const auditionResp = await auditionRespPromise;
    assert(
      auditionResp.status() === 200 || auditionResp.status() === 201,
      `Expected /api/public/audition 200/201, got ${auditionResp.status()}`,
    );
    const auditionJson = await auditionResp.json();
    assert(
      Array.isArray(auditionJson.waveformPeaks) && auditionJson.waveformPeaks.length === 64,
      "Expected 64 waveform peaks from public audition",
    );

    const auditionConsole = page.locator("#live-audition");
    await auditionConsole.locator('rect[data-bar-index="63"]').waitFor({ timeout: 10000 });
    const barCount = await auditionConsole.locator("rect[data-bar-index]").count();
    assert(barCount === 64, `Expected 64 WaveformPlayer bars, got ${barCount}`);
    const auditionAudioInfo = await verifyAudioLoadable(auditionConsole.locator("audio").first());
    if (auditionAudioInfo.error) audioErrors.push({ label: "landing-audition", ...auditionAudioInfo });
    const directAudioRes = await page.request.get(`${BASE_URL}${auditionJson.audioUrl}`);
    assert(directAudioRes.status() === 200, `Expected ${auditionJson.audioUrl} 200, got ${directAudioRes.status()}`);
    const audioBytes = await directAudioRes.body();
    assert(audioBytes.length > 1000, "Expected playable audio bytes > 1000");

    // Verify #read word readout tokens & test live playback highlighting
    const wordReadout = page.locator('[data-testid="audition-word-readout"]');
    await wordReadout.waitFor();
    const tokenCount = await wordReadout.locator(".vaani-word-readout__token").count();
    assert(tokenCount > 5, `Expected word tokens in #read, got ${tokenCount}`);
    await auditionConsole.getByRole("button", { name: /Play audio/i }).click();
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-testid="audition-word-readout"] .vaani-word-readout__token.on')),
      null,
      { timeout: 6000 },
    );
    const artLiveDuringPlayback = await page.locator("svg#art.live").count();
    assert(artLiveDuringPlayback === 1, "Expected svg#art to gain .live class during audio playback");
    await auditionConsole.getByRole("button", { name: /Pause audio/i }).click();

    // Test Dark Theme toggle on Landing + capture 09-integrated-flagship-dark.png
    await page.locator('[data-testid="theme-toggle"]').click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-theme") === "dark",
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(200);
    const darkThemeInfo = await page.evaluate(() => {
      const htmlTheme = document.documentElement.getAttribute("data-theme");
      const stored = window.localStorage.getItem("vaani-theme");
      const bodyStyle = window.getComputedStyle(document.body);
      return {
        htmlTheme,
        stored,
        bg: bodyStyle.backgroundColor,
        fg: bodyStyle.color,
      };
    });
    assert(darkThemeInfo.htmlTheme === "dark", "Expected data-theme=dark");
    assert(darkThemeInfo.stored === "dark", "Expected localStorage vaani-theme=dark");
    assert(
      darkThemeInfo.bg === "rgb(24, 23, 20)",
      `Expected dark paper bg rgb(24, 23, 20), got ${darkThemeInfo.bg}`,
    );
    const darkContrast = contrastRatio(parseRgb(darkThemeInfo.bg), parseRgb(darkThemeInfo.fg));
    assert(darkContrast >= 7.0, `Expected high dark theme contrast (>=7:1), got ${darkContrast.toFixed(2)}`);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "09-integrated-flagship-dark.png"),
      fullPage: false,
    });

    // Test Lenis smooth scroll via header Voices anchor -> #voices
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.locator("header.vaani-nav-header nav").getByRole("link", { name: "Voices", exact: true }).click();
    await page.waitForFunction(
      (prevY) => window.scrollY > prevY + 300,
      scrollBefore,
      { timeout: 6000 },
    );
    await page.waitForTimeout(1300); // wait for Lenis smooth glide to settle
    const lenisClassPresent = await page.evaluate(() =>
      document.documentElement.classList.contains("lenis"),
    );

    // Switch back to Light mode for consistent catalog matrix & run checks
    await page.locator('[data-testid="theme-toggle"]').click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-theme") === "light",
      null,
      { timeout: 5000 },
    );

    // Matrix filter & screenshot
    const matrixSection = page.locator("#voices");
    await matrixSection.scrollIntoViewIfNeeded();
    await matrixSection.getByRole("button", { name: "HI", exact: true }).click();
    await matrixSection.getByText("hf_alpha").first().waitFor({ timeout: 5000 });
    await matrixSection.getByRole("button", { name: /Manhwa blends/i }).click();
    await matrixSection.getByText("am_adam_michael").first().waitFor({ timeout: 5000 });
    await matrixSection.getByRole("button", { name: "Featured" }).click();
    await page.waitForTimeout(250);

    results.flagship = {
      status: "PASS",
      lightContrast: Number(lightContrast.toFixed(2)),
      darkContrast: Number(darkContrast.toFixed(2)),
      lenisActive: lenisClassPresent,
      auditionVoice: "am_adam_michael",
      auditionAudioBytes: audioBytes.length,
      auditionDurationSec: Number((auditionAudioInfo.duration || 0).toFixed(2)),
      wordTokens: tokenCount,
      artLiveDuringPlayback: artLiveDuringPlayback === 1,
      bars: barCount,
    };

    // =======================================================================
    // B. OAuth & Dev Login (/login) + Session Persistence
    // =======================================================================
    console.log("==> Step B: OAuth & Dev Login (/login)");
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await checkNoHorizontalOverflow(page, "desktop /login", overflowErrors);
    await page.getByRole("button", { name: /Continue with Google/i }).waitFor();
    await page.getByRole("button", { name: /Continue with GitHub/i }).waitFor();
    await page.getByRole("button", { name: /creator@vaani\.studio/i }).click();
    await page.waitForURL("**/studio**", { timeout: 15000 });
    await waitForHealthReady(page);
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForURL("**/studio**", { timeout: 10000 });
    await waitForHealthReady(page);
    results.loginAndPersistence = { status: "PASS", account: "creator@vaani.studio" };

    // =======================================================================
    // C. Studio (/studio): Manhwa Blend + Hindi Synthesis & Dark Theme Shell Toggle
    // =======================================================================
    console.log("==> Step C: Studio (/studio) - Manhwa blend, Hindi generation & Dark theme");
    await checkNoHorizontalOverflow(page, "desktop /studio", overflowErrors);
    const runTag = Date.now().toString().slice(-5);
    const manhwaText =
      `E2E Manhwa ${runTag}: The crimson gate opens and the System speaks in 24kHz precision.`;
    await page.getByLabel("Speech Script").fill(manhwaText);
    const gen1Promise = page.waitForResponse(
      (res) => res.url().endsWith("/api/generations") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /GENERATE AUDIO/i }).click();
    const gen1Resp = await gen1Promise;
    assert(gen1Resp.status() === 201, `Expected POST /api/generations 201, got ${gen1Resp.status()}`);
    const gen1 = await gen1Resp.json();

    const studioWaveform = page.locator("section.vaani-waveform").first();
    await studioWaveform.waitFor({ timeout: 45000 });
    await studioWaveform.locator('rect[data-bar-index="63"]').waitFor({ timeout: 10000 });
    const studioBars1 = await studioWaveform.locator("rect[data-bar-index]").count();
    assert(studioBars1 === 64, `Expected 64 bars, got ${studioBars1}`);
    const gen1AudioRes = await page.request.get(`${BASE_URL}/api/generations/${gen1.id}/audio`);
    assert(gen1AudioRes.status() === 200, `Expected audio HTTP 200, got ${gen1AudioRes.status()}`);
    const gen1AudioInfo = await verifyAudioLoadable(studioWaveform.locator("audio").first());
    if (gen1AudioInfo.error) audioErrors.push({ label: "studio-manhwa", ...gen1AudioInfo });

    // Hindi (hf_alpha) in Studio
    await page.getByRole("group", { name: "Filter voices by language" }).getByRole("button", { name: "HI", exact: true }).click();
    await page.getByLabel("Speaker Voice").selectOption("hf_alpha");
    const hindiText = "ई2ई हिंदी परीक्षण: वाणी स्टूडियो में आपका स्वागत है।";
    await page.getByLabel("Speech Script").fill(hindiText);
    const gen2Promise = page.waitForResponse(
      (res) => res.url().endsWith("/api/generations") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /GENERATE AUDIO/i }).click();
    const gen2Resp = await gen2Promise;
    assert(gen2Resp.status() === 201, `Expected Hindi POST /api/generations 201, got ${gen2Resp.status()}`);
    const gen2 = await gen2Resp.json();

    await page.getByText(/Synthesis completed/i).waitFor({ timeout: 45000 });
    await studioWaveform.locator('rect[data-bar-index="63"]').waitFor({ timeout: 10000 });
    const gen2AudioRes = await page.request.get(`${BASE_URL}/api/generations/${gen2.id}/audio`);
    assert(gen2AudioRes.status() === 200, `Expected Hindi audio HTTP 200, got ${gen2AudioRes.status()}`);
    const gen2AudioInfo = await verifyAudioLoadable(studioWaveform.locator("audio").first());
    if (gen2AudioInfo.error) audioErrors.push({ label: "studio-hindi", ...gen2AudioInfo });

    // Verify shell-theme-toggle inside /studio and capture 10-integrated-studio-dark.png
    await page.locator('[data-testid="shell-theme-toggle"]').click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-theme") === "dark",
      null,
      { timeout: 5000 },
    );
    await studioWaveform.scrollIntoViewIfNeeded();
    await page.waitForTimeout(250);
    const studioDarkContrast = await page.evaluate(() => {
      const style = window.getComputedStyle(document.body);
      return { bg: style.backgroundColor, fg: style.color };
    });
    assert(
      studioDarkContrast.bg === "rgb(24, 23, 20)",
      `Expected Studio dark bg rgb(24, 23, 20), got ${studioDarkContrast.bg}`,
    );
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "10-integrated-studio-dark.png"),
      fullPage: false,
    });

    // Toggle back to light for remaining checks
    await page.locator('[data-testid="shell-theme-toggle"]').click();
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-theme") === "light",
      null,
      { timeout: 5000 },
    );

    results.studio = {
      status: "PASS",
      manhwaGenId: gen1.id,
      manhwaDurationSec: Number((gen1AudioInfo.duration || 0).toFixed(2)),
      hindiGenId: gen2.id,
      hindiDurationSec: Number((gen2AudioInfo.duration || 0).toFixed(2)),
      darkThemeContrast: Number(
        contrastRatio(parseRgb(studioDarkContrast.bg), parseRgb(studioDarkContrast.fg)).toFixed(2),
      ),
      bars: 64,
    };

    // =======================================================================
    // D. Voice Library (/voices)
    // =======================================================================
    console.log("==> Step D: Voice Library (/voices)");
    await page.getByRole("link", { name: "Voices", exact: true }).click();
    await page.waitForURL("**/voices", { timeout: 10000 });
    await page.getByText("59 / 59 VOICES", { exact: true }).waitFor({ timeout: 10000 });
    await checkNoHorizontalOverflow(page, "desktop /voices", overflowErrors);

    await page.getByRole("button", { name: "Manhwa Blends Only" }).click();
    await page.getByText("3 / 59 VOICES", { exact: true }).waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: "Manhwa Blends Only" }).click();
    await page.getByRole("group", { name: "Filter voices by language" }).getByRole("button", { name: "HI", exact: true }).click();
    const hiCountText = await page.getByText(/^\d+ \/ 59 VOICES$/).textContent();
    const hfCard = page.locator("article.vaani-voice-tile").filter({ hasText: "hf_alpha" }).first();
    await hfCard.getByRole("button", { name: /Audition/i }).click();
    await page.locator("section.vaani-waveform").first().waitFor({ timeout: 15000 });
    const voiceAudInfo = await verifyAudioLoadable(page.locator("section.vaani-waveform audio").first());
    if (voiceAudInfo.error) audioErrors.push({ label: "voices-audition", ...voiceAudInfo });

    await hfCard.getByRole("link", { name: /Use in Studio/i }).click();
    await page.waitForURL("**/studio?voice=hf_alpha**", { timeout: 10000 });
    await page.waitForFunction(
      () => {
        const selects = Array.from(document.querySelectorAll("select"));
        return selects.some((s) => s.value === "hf_alpha");
      },
      null,
      { timeout: 10000 },
    );
    const prefilledVoice = await page.getByLabel("Speaker Voice").inputValue();
    assert(prefilledVoice === "hf_alpha", `Expected prefilled voice hf_alpha, got ${prefilledVoice}`);
    results.voiceLibrary = {
      status: "PASS",
      totalVoices: 59,
      hindiFilteredLabel: hiCountText?.trim(),
      prefilledVoice,
    };

    // =======================================================================
    // E. Projects & Generation History (/projects & /history) + Milestone 1
    // =======================================================================
    console.log("==> Step E: Projects & Generation History (/projects & /history)");
    await page.getByRole("link", { name: "Projects", exact: true }).click();
    await page.waitForURL("**/projects", { timeout: 10000 });
    await checkNoHorizontalOverflow(page, "desktop /projects", overflowErrors);
    await page.getByRole("button", { name: "New Project +" }).click();
    const createDialog = page.getByRole("dialog", { name: /Create Speech Project/i });
    const projName = "E2E Verification Project";
    await createDialog.getByLabel("Project Name").fill(projName);
    await createDialog.getByLabel("Initial Script").fill("Project E2E persistence script check.");
    const createProjPromise = page.waitForResponse(
      (res) => res.url().endsWith("/api/projects") && res.request().method() === "POST",
    );
    await createDialog.getByRole("button", { name: "Create Project", exact: true }).click();
    const createProjResp = await createProjPromise;
    assert(createProjResp.status() === 201, `Expected POST /api/projects 201, got ${createProjResp.status()}`);
    const createdProject = await createProjResp.json();
    await page.getByRole("heading", { name: projName }).first().waitFor({ timeout: 10000 });

    await page.getByRole("link", { name: "History", exact: true }).click();
    await page.waitForURL("**/history", { timeout: 10000 });
    await checkNoHorizontalOverflow(page, "desktop /history", overflowErrors);
    await page.getByText(manhwaText).first().waitFor({ timeout: 10000 });
    const manhwaRow = page.locator("article.vaani-history-item").filter({ hasText: manhwaText }).first();
    await manhwaRow.getByRole("button", { name: /Play Waveform/i }).click();
    await manhwaRow.locator("section.vaani-waveform").waitFor({ timeout: 10000 });
    const histAudInfo = await verifyAudioLoadable(manhwaRow.locator("audio").first());
    if (histAudInfo.error) audioErrors.push({ label: "history-replay", ...histAudInfo });

    // Milestone 1: Sign out and sign back in, verify saved generation replays cleanly
    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForURL(`${BASE_URL}/`, { timeout: 10000 });
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /creator@vaani\.studio/i }).click();
    await page.waitForURL("**/studio**", { timeout: 10000 });
    await page.getByRole("link", { name: "History", exact: true }).click();
    await page.waitForURL("**/history", { timeout: 10000 });
    const persistedRow = page.locator("article.vaani-history-item").filter({ hasText: manhwaText }).first();
    await persistedRow.waitFor({ timeout: 10000 });
    await persistedRow.getByRole("button", { name: /Play Waveform/i }).click();
    const persistedAudio = await verifyAudioLoadable(persistedRow.locator("audio").first());
    if (persistedAudio.error) audioErrors.push({ label: "history-relogin", ...persistedAudio });
    results.projectsAndHistory = {
      status: "PASS",
      createdProjectId: createdProject.id,
      replayedAfterReLogin: !persistedAudio.error,
      replayedDurationSec: Number((persistedAudio.duration || 0).toFixed(2)),
    };

    // =======================================================================
    // G. Account & Usage (/account)
    // =======================================================================
    console.log("==> Step G: Account & Usage (/account)");
    await page.getByRole("link", { name: "Account", exact: true }).click();
    await page.waitForURL("**/account", { timeout: 10000 });
    await checkNoHorizontalOverflow(page, "desktop /account", overflowErrors);
    await page.getByRole("button", { name: "SETTLE", exact: true }).click();
    await page.locator("table.vaani-ledger-table tbody tr").first().waitFor({ timeout: 10000 });
    const settleCount = await page.locator("table.vaani-ledger-table tbody tr").count();
    assert(settleCount >= 2, `Expected >= 2 SETTLE ledger entries, got ${settleCount}`);
    results.accountAndUsage = { status: "PASS", settleEntries: settleCount };

    // =======================================================================
    // F. RBAC & Model Lab (/model-lab)
    // =======================================================================
    console.log("==> Step F: RBAC (403 for USER) & Admin Model Lab (/model-lab)");
    await page.goto(`${BASE_URL}/model-lab`, { waitUntil: "networkidle" });
    await page.getByText("ML Operator Admin role required for Model Lab.").waitFor({ timeout: 10000 });
    await page.getByText("403 FORBIDDEN").first().waitFor({ timeout: 5000 });
    const creatorAdminRes = await page.request.get(`${BASE_URL}/api/admin/datasets`);
    const creatorAdminStatus = creatorAdminRes.status();
    assert(creatorAdminStatus === 403, `Expected 403 from /api/admin/datasets as USER, got ${creatorAdminStatus}`);

    await page.getByRole("button", { name: "Log out" }).click();
    await page.waitForURL(`${BASE_URL}/`, { timeout: 10000 });
    await page.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /admin@vaani\.studio/i }).click();
    await page.waitForURL("**/studio**", { timeout: 10000 });
    await page.getByRole("link", { name: /Model Lab/i }).click();
    await page.waitForURL("**/model-lab", { timeout: 10000 });
    await page.getByText("vaani-multilingual-consent-v1").first().waitFor({ timeout: 10000 });
    await checkNoHorizontalOverflow(page, "desktop /model-lab", overflowErrors);

    // Check seeded run telemetry/samples
    const seededLossEmpty = await page.getByText("NO TRAINING LOSS TELEMETRY RECORDED").isVisible().catch(() => false);
    assert(!seededLossEmpty, "Expected seeded v2-rc run to have lossHistory telemetry");
    await page.locator('svg.vaani-loss-chart__svg polyline[data-series="train"]').waitFor({ timeout: 10000 });

    const seededV1Selector = page.locator("button.vaani-run-selector").filter({ hasText: "vaani-acoustic-v1" }).first();
    await seededV1Selector.click();
    await page.getByText("Loss Telemetry · vaani-acoustic-v1").waitFor({ timeout: 5000 });
    const seededAbAudios = page.locator(".vaani-ab-grid audio");
    await seededAbAudios.nth(1).waitFor({ state: "attached", timeout: 5000 });
    const seededAbCount = await seededAbAudios.count();
    assert(seededAbCount >= 2, `Expected >= 2 seeded A/B WAV players on vaani-acoustic-v1, got ${seededAbCount}`);
    const seededAbStatuses = [];
    for (let i = 0; i < seededAbCount; i++) {
      const info = await verifyAudioLoadable(seededAbAudios.nth(i));
      if (info.error) audioErrors.push({ label: `seeded-v1-ab-${i}`, ...info });
      seededAbStatuses.push(info);
    }

    // Trigger real 3-epoch training run
    const testModelSlug = `vaani-e2e-lab-${Date.now().toString().slice(-6)}`;
    await page.getByRole("button", { name: /vaani_hindi_warm_v1/i }).click();
    await page.getByLabel("Target Model Slug").fill(testModelSlug);
    await page.getByRole("spinbutton", { name: "Epochs" }).fill("3");
    await page.getByRole("spinbutton", { name: "Deterministic Seed" }).fill("42");

    const trainRespPromise = page.waitForResponse(
      (res) => res.url().endsWith("/api/admin/training-runs") && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: /LAUNCH TRAINING RUN/i }).click();
    const trainResp = await trainRespPromise;
    assert(trainResp.status() === 201, `Expected POST /api/admin/training-runs 201, got ${trainResp.status()}`);
    const createdRun = await trainResp.json();

    const runSelector = page.locator("button.vaani-run-selector").filter({ hasText: testModelSlug }).first();
    await runSelector.waitFor({ timeout: 10000 });
    await page.waitForFunction(
      (slug) => {
        const btns = Array.from(document.querySelectorAll("button.vaani-run-selector"));
        const target = btns.find((b) => b.textContent && b.textContent.includes(slug));
        return Boolean(target && target.textContent.includes("COMPLETED"));
      },
      testModelSlug,
      { timeout: 120000, polling: 1000 },
    );
    await runSelector.click();

    await page.getByText(`Loss Telemetry · ${testModelSlug}`).waitFor({ timeout: 5000 });
    await page.locator('svg.vaani-loss-chart__svg polyline[data-series="train"]').waitFor({ timeout: 10000 });
    await page.locator('svg.vaani-loss-chart__svg polyline[data-series="val"]').waitFor({ timeout: 10000 });
    await page.getByText("Spectral Distance").first().waitFor();
    await page.getByText("MCD Proxy").first().waitFor();

    const abAudios = page.locator(".vaani-ab-grid audio");
    await abAudios.nth(1).waitFor({ state: "attached", timeout: 5000 });
    const abCount = await abAudios.count();
    assert(abCount >= 2, `Expected >= 2 A/B audio players, got ${abCount}`);
    const ab0 = await verifyAudioLoadable(abAudios.nth(0));
    const ab1 = await verifyAudioLoadable(abAudios.nth(1));
    if (ab0.error) audioErrors.push({ label: "modellab-ab0", ...ab0 });
    if (ab1.error) audioErrors.push({ label: "modellab-ab1", ...ab1 });

    // Approve & Deploy
    const approvePromise = page.waitForResponse(
      (res) => res.url().includes(`/api/admin/training-runs/${createdRun.id}/approve`) && res.request().method() === "POST",
    );
    await page.getByRole("button", { name: "APPROVE CHECKPOINT" }).click();
    const approveResp = await approvePromise;
    assert(approveResp.status() === 200, `Expected approve 200, got ${approveResp.status()}`);

    const modelCard = page.locator("article.vaani-model-card").filter({ hasText: testModelSlug }).first();
    await modelCard.waitFor({ timeout: 10000 });
    const deployPromise = page.waitForResponse(
      (res) => res.url().includes("/deploy") && res.request().method() === "POST",
    );
    await modelCard.getByRole("button", { name: "DEPLOY TO INFERENCE" }).click();
    const deployResp = await deployPromise;
    assert(deployResp.status() === 200, `Expected deploy 200, got ${deployResp.status()}`);
    await modelCard.getByText("LIVE ON INFERENCE").waitFor({ timeout: 10000 });

    results.modelLab = {
      status: "PASS",
      creatorRbacStatus: creatorAdminStatus,
      seededLossEmpty,
      seededAbStatuses,
      createdRunId: createdRun.id,
      targetModelSlug: testModelSlug,
      abSampleCount: abCount,
      approvedAndDeployed: true,
    };

    // =======================================================================
    // Mobile 390x844 Check across ALL pages + 11-integrated-mobile.png
    // =======================================================================
    console.log("==> Step M: Mobile 390x844 check across routes");
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: "light",
    });
    const mPage = await mobileCtx.newPage();
    attachTelemetry(mPage, "mobile");

    await mPage.goto(`${BASE_URL}/`, { waitUntil: "networkidle" });
    await mPage.waitForTimeout(450);
    await checkNoHorizontalOverflow(mPage, "mobile /", overflowErrors);
    await checkVisibleSvgsAndImages(mPage, "mobile /", mediaErrors);
    await mPage.screenshot({
      path: path.join(SCREENSHOT_DIR, "11-integrated-mobile.png"),
      fullPage: false,
    });

    await mPage.goto(`${BASE_URL}/login`, { waitUntil: "networkidle" });
    await checkNoHorizontalOverflow(mPage, "mobile /login", overflowErrors);
    await mPage.getByRole("button", { name: /admin@vaani\.studio/i }).click();
    await mPage.waitForURL("**/studio**", { timeout: 10000 });
    await checkNoHorizontalOverflow(mPage, "mobile /studio", overflowErrors);

    for (const route of ["/voices", "/projects", "/history", "/account", "/model-lab"]) {
      await mPage.goto(`${BASE_URL}${route}`, { waitUntil: "networkidle" });
      await checkNoHorizontalOverflow(mPage, `mobile ${route}`, overflowErrors);
    }
    await mobileCtx.close();
  } finally {
    await desktopCtx.close();
    await browser.close();
  }

  const summary = {
    pageErrors,
    consoleErrors,
    http500s,
    unexpectedHttp4xxs,
    overflowErrors,
    mediaErrors,
    audioErrors,
    results,
  };
  console.log("E2E_TELEMETRY_SUMMARY:", JSON.stringify(summary, null, 2));

  if (
    pageErrors.length > 0 ||
    consoleErrors.length > 0 ||
    http500s.length > 0 ||
    unexpectedHttp4xxs.length > 0 ||
    overflowErrors.length > 0 ||
    mediaErrors.length > 0 ||
    audioErrors.length > 0
  ) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("E2E_FATAL:", err);
  process.exitCode = 1;
});
