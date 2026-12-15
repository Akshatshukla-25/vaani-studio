import type { CSSProperties } from "react";
import { resolveToneCssVar, type BauhausTone } from "../tokens.js";
import { cn } from "../utils/cn.js";

export type BauhausMarkVariant =
  | "circle"
  | "quarter-circle"
  | "triangle"
  | "solid-bar"
  | "grid-cross"
  | "acoustic-aperture";

export type BauhausMarkSize = "sm" | "md" | "lg" | number;

export interface BauhausMarkProps {
  variant: BauhausMarkVariant;
  size?: BauhausMarkSize;
  tone?: BauhausTone;
  accentTone?: BauhausTone;
  label?: string;
  decorative?: boolean;
  className?: string;
  style?: CSSProperties;
}

const SIZE_MAP: Record<Exclude<BauhausMarkSize, number>, number> = {
  sm: 16,
  md: 24,
  lg: 36,
};

export function BauhausMark({
  variant,
  size = "md",
  tone = "red",
  accentTone = "ink",
  label,
  decorative,
  className,
  style,
}: BauhausMarkProps) {
  const px = typeof size === "number" ? size : SIZE_MAP[size];
  const primary = resolveToneCssVar(tone);
  const accent = resolveToneCssVar(accentTone);
  const isDecorative = decorative ?? !label;

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 32 32"
      fill="none"
      className={cn("vaani-mark", className)}
      style={style}
      role={isDecorative ? undefined : "img"}
      aria-label={isDecorative ? undefined : label}
      aria-hidden={isDecorative ? true : undefined}
    >
      {variant === "circle" && <circle cx="16" cy="16" r="13" fill={primary} />}

      {variant === "quarter-circle" && (
        <path d="M3 29V3C17.359 3 29 14.641 29 29H3Z" fill={primary} />
      )}

      {variant === "triangle" && (
        <polygon points="16,3 29,28 3,28" fill={primary} />
      )}

      {variant === "solid-bar" && (
        <>
          <rect x="2" y="10" width="28" height="7" fill={primary} />
          <rect x="2" y="20" width="16" height="3" fill={accent} />
        </>
      )}

      {variant === "grid-cross" && (
        <>
          <rect x="14" y="2" width="4" height="28" fill={primary} />
          <rect x="2" y="14" width="28" height="4" fill={primary} />
          <rect x="12" y="12" width="8" height="8" fill={accent} />
        </>
      )}

      {variant === "acoustic-aperture" && (
        <>
          <circle
            cx="16"
            cy="16"
            r="13.5"
            stroke={accent}
            strokeWidth="2.5"
          />
          <circle
            cx="16"
            cy="16"
            r="8.5"
            stroke={primary}
            strokeWidth="2.5"
          />
          <circle cx="16" cy="16" r="3.5" fill={primary} />
        </>
      )}
    </svg>
  );
}
