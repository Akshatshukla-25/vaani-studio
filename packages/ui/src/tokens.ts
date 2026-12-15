export const VAANI_COLORS = {
  paper: "#F4EBD9",
  surface: "#FAF5EB",
  surfaceMuted: "#EAE0CC",
  ink: "#191919",
  inkMuted: "#524E46",
  red: "#D13C32",
  yellow: "#E5B82D",
  blue: "#3158A6",
  green: "#266A4A",
  rule: "rgba(25, 25, 25, 0.16)",
  ruleStrong: "rgba(25, 25, 25, 0.34)",
} as const;

export const VAANI_FONTS = {
  display: '"Space Grotesk", "Syne", system-ui, -apple-system, sans-serif',
  sans: '"Plus Jakarta Sans", "Inter", system-ui, -apple-system, sans-serif',
  mono: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
} as const;

export const VAANI_MOTION = {
  easeOut: "cubic-bezier(0.16, 1, 0.3, 1)",
  easeSnappy: "cubic-bezier(0.23, 1, 0.32, 1)",
  easeDrawer: "cubic-bezier(0.32, 0.72, 0, 1)",
  durationPressMs: 140,
  durationUiMs: 180,
  durationOverlayMs: 240,
  durationDrawerMs: 280,
} as const;

export type BauhausTone =
  | "ink"
  | "red"
  | "yellow"
  | "blue"
  | "green"
  | "muted"
  | "paper"
  | "surface";

export function resolveToneColor(tone: BauhausTone): string {
  switch (tone) {
    case "red":
      return VAANI_COLORS.red;
    case "yellow":
      return VAANI_COLORS.yellow;
    case "blue":
      return VAANI_COLORS.blue;
    case "green":
      return VAANI_COLORS.green;
    case "muted":
      return VAANI_COLORS.inkMuted;
    case "paper":
      return VAANI_COLORS.paper;
    case "surface":
      return VAANI_COLORS.surface;
    case "ink":
    default:
      return VAANI_COLORS.ink;
  }
}

export function resolveToneCssVar(tone: BauhausTone): string {
  switch (tone) {
    case "red":
      return "var(--vaani-red)";
    case "yellow":
      return "var(--vaani-yellow)";
    case "blue":
      return "var(--vaani-blue)";
    case "green":
      return "var(--vaani-green)";
    case "muted":
      return "var(--vaani-ink-muted)";
    case "paper":
      return "var(--vaani-paper)";
    case "surface":
      return "var(--vaani-surface)";
    case "ink":
    default:
      return "var(--vaani-ink)";
  }
}
