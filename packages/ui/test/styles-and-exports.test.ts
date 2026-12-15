import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  VAANI_COLORS,
  VAANI_MOTION,
  resolveToneCssVar,
} from "../src/index.js";

const STYLES_DIR = path.resolve(import.meta.dirname, "../src/styles");
const tokensCss = fs.readFileSync(path.join(STYLES_DIR, "tokens.css"), "utf8");
const bauhausCss = fs.readFileSync(path.join(STYLES_DIR, "bauhaus.css"), "utf8");

describe("Bauhaus Stylesheets & Tokens", () => {
  it("defines exact light and dark palette CSS variables in tokens.css", () => {
    expect(tokensCss).toContain("--vaani-paper: #F4EBD9;");
    expect(tokensCss).toContain("--vaani-surface: #FAF5EB;");
    expect(tokensCss).toContain("--vaani-surface-muted: #EAE0CC;");
    expect(tokensCss).toContain("--vaani-ink: #191919;");
    expect(tokensCss).toContain("--vaani-ink-muted: #524E46;");
    expect(tokensCss).toContain("--vaani-red: #D13C32;");
    expect(tokensCss).toContain("--vaani-yellow: #E5B82D;");
    expect(tokensCss).toContain("--vaani-blue: #3158A6;");
    expect(tokensCss).toContain("--vaani-green: #266A4A;");
    expect(tokensCss).toContain("--vaani-ease-out: cubic-bezier(0.16, 1, 0.3, 1);");

    // Warm charcoal dark theme tokens
    expect(tokensCss).toContain('[data-theme="dark"]');
    expect(tokensCss).toContain("--vaani-paper: #181714;");
    expect(tokensCss).toContain("--vaani-surface: #22201c;");
    expect(tokensCss).toContain("--vaani-surface-muted: #2d2a24;");
    expect(tokensCss).toContain("--vaani-ink: #F4EBD9;");
    expect(tokensCss).toContain("--vaani-ink-muted: #bdb5a5;");
    expect(tokensCss).toContain("--vaani-border: #F4EBD9;");
    expect(tokensCss).toContain("--vaani-rule: rgba(244, 235, 217, 0.16);");
    expect(tokensCss).toContain("--vaani-rule-strong: rgba(244, 235, 217, 0.34);");
    expect(tokensCss).toContain("--vaani-on-ink: #181714;");
    expect(tokensCss).toContain("--vaani-red-text: #F48F87;");
    expect(tokensCss).toContain("--vaani-blue-text: #8CB4FF;");
    expect(tokensCss).toContain("--vaani-green-text: #6FCF9E;");

    expect(VAANI_COLORS.paper).toBe("#F4EBD9");
    expect(VAANI_COLORS.red).toBe("#D13C32");
    expect(VAANI_MOTION.easeOut).toBe("cubic-bezier(0.16, 1, 0.3, 1)");
    expect(resolveToneCssVar("ink")).toBe("var(--vaani-ink)");
  });

  it("enforces Swiss grid, reduced-motion, hover gating, theme-reactive CSS, and avoids anti-patterns", () => {
    expect(bauhausCss).toContain(".vaani-grid-12");
    expect(bauhausCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(bauhausCss).toContain("@media (hover: hover) and (pointer: fine)");
    expect(bauhausCss).toContain("::selection");
    expect(bauhausCss).toContain("caret-color:");
    expect(bauhausCss).toContain("tabular-nums");
    expect(bauhausCss).not.toContain("transition: all");
    expect(bauhausCss).not.toContain("scale(0)");

    // Ensure light-only hardcoded hexes were replaced by theme variables
    expect(bauhausCss).not.toContain("#8E2119");
    expect(bauhausCss).not.toContain("#1F3F80");
    expect(bauhausCss).not.toContain("#1B4E36");
    expect(bauhausCss).not.toContain("#9A231B");
    expect(bauhausCss).not.toContain("#FDF3F2");
    expect(bauhausCss).not.toContain("#F2F8F5");
    expect(bauhausCss).not.toContain("#FCF7E8");
    expect(bauhausCss).not.toContain("#2C2A26");
  });
});
