import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../utils/cn.js";

export type BadgeTone = "neutral" | "ink" | "red" | "yellow" | "blue" | "green";
export type BadgeVariant = "solid" | "outline" | "tinted";
export type BadgeSize = "sm" | "md";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  variant?: BadgeVariant;
  size?: BadgeSize;
  dot?: boolean;
  children: ReactNode;
}

export function Badge({
  tone = "neutral",
  variant = "tinted",
  size = "sm",
  dot = false,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={cn(
        "vaani-badge",
        `vaani-badge--${size}`,
        `vaani-tone--${tone}`,
        `vaani-variant--${variant}`,
        className,
      )}
      {...rest}
    >
      {dot ? <span className="vaani-badge__dot" aria-hidden="true" /> : null}
      <span>{children}</span>
    </span>
  );
}

export type StatusStampKind =
  | "ENGINE_A"
  | "ENGINE_B"
  | "ENGINE A"
  | "ENGINE B"
  | "QUEUED"
  | "PROCESSING"
  | "RUNNING"
  | "EVALUATING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "DRAFT"
  | "APPROVED"
  | "REJECTED"
  | "DEPLOYED"
  | "ARCHIVED"
  | "PENDING"
  | "VERIFIED"
  | "REVOKED"
  | "FREE"
  | "CREATOR"
  | "ENTERPRISE"
  | "USER"
  | "ADMIN"
  | (string & {});

interface StampMeta {
  label: string;
  tone: BadgeTone;
  variant: BadgeVariant;
  dot?: boolean;
  pulse?: boolean;
  title?: string;
}

const LANGUAGE_LABELS: Record<string, string> = {
  "en-us": "English (US)",
  "en-gb": "English (UK)",
  es: "Spanish",
  "fr-fr": "French",
  fr: "French",
  hi: "Hindi",
  it: "Italian",
  ja: "Japanese",
  "pt-br": "Portuguese (BR)",
  pt: "Portuguese",
  cmn: "Mandarin Chinese",
  zh: "Mandarin Chinese",
};

const STAMP_MAP: Record<string, StampMeta> = {
  ENGINE_A: { label: "ENGINE A", tone: "ink", variant: "solid" },
  "ENGINE A": { label: "ENGINE A", tone: "ink", variant: "solid" },
  ENGINE_B: { label: "ENGINE B", tone: "blue", variant: "solid" },
  "ENGINE B": { label: "ENGINE B", tone: "blue", variant: "solid" },
  QUEUED: { label: "QUEUED", tone: "yellow", variant: "tinted", dot: true },
  PENDING: { label: "PENDING", tone: "yellow", variant: "tinted", dot: true },
  PROCESSING: {
    label: "PROCESSING",
    tone: "blue",
    variant: "tinted",
    dot: true,
    pulse: true,
  },
  RUNNING: {
    label: "RUNNING",
    tone: "blue",
    variant: "tinted",
    dot: true,
    pulse: true,
  },
  EVALUATING: {
    label: "EVALUATING",
    tone: "yellow",
    variant: "solid",
    dot: true,
    pulse: true,
  },
  COMPLETED: { label: "COMPLETED", tone: "green", variant: "tinted", dot: true },
  APPROVED: { label: "APPROVED", tone: "green", variant: "tinted", dot: true },
  VERIFIED: { label: "VERIFIED", tone: "green", variant: "tinted", dot: true },
  DEPLOYED: { label: "DEPLOYED", tone: "green", variant: "solid", dot: true },
  FAILED: { label: "FAILED", tone: "red", variant: "solid", dot: true },
  REJECTED: { label: "REJECTED", tone: "red", variant: "tinted", dot: true },
  REVOKED: { label: "REVOKED", tone: "red", variant: "tinted", dot: true },
  CANCELLED: { label: "CANCELLED", tone: "neutral", variant: "outline" },
  ARCHIVED: { label: "ARCHIVED", tone: "neutral", variant: "outline" },
  DRAFT: { label: "DRAFT", tone: "neutral", variant: "tinted" },
  FREE: { label: "FREE", tone: "neutral", variant: "outline" },
  CREATOR: { label: "CREATOR", tone: "blue", variant: "tinted" },
  ENTERPRISE: { label: "ENTERPRISE", tone: "ink", variant: "solid" },
  USER: { label: "USER", tone: "neutral", variant: "outline" },
  ADMIN: { label: "ADMIN", tone: "red", variant: "tinted" },
};

function resolveStampMeta(status: string): StampMeta {
  const upper = status.trim().toUpperCase();
  const mapped = STAMP_MAP[upper];
  if (mapped) return mapped;

  const lower = status.trim().toLowerCase();
  const langName = LANGUAGE_LABELS[lower];
  if (langName) {
    return {
      label: lower.toUpperCase(),
      tone: "neutral",
      variant: "outline",
      title: langName,
    };
  }

  return {
    label: upper || "UNKNOWN",
    tone: "neutral",
    variant: "outline",
  };
}

export interface StatusStampProps extends HTMLAttributes<HTMLSpanElement> {
  status: StatusStampKind;
  label?: string;
  size?: BadgeSize;
  showFullLanguage?: boolean;
}

export function StatusStamp({
  status,
  label,
  size = "sm",
  showFullLanguage = false,
  className,
  title,
  ...rest
}: StatusStampProps) {
  const meta = resolveStampMeta(status);
  const displayLabel =
    label ??
    (showFullLanguage && meta.title ? `${meta.label} · ${meta.title}` : meta.label);

  return (
    <span
      title={title ?? meta.title}
      className={cn(
        "vaani-stamp",
        `vaani-stamp--${size}`,
        `vaani-tone--${meta.tone}`,
        `vaani-variant--${meta.variant}`,
        className,
      )}
      {...rest}
    >
      {meta.dot ? (
        <span
          className={cn(
            "vaani-stamp__dot",
            meta.pulse && "vaani-stamp__dot--pulse",
          )}
          aria-hidden="true"
        />
      ) : null}
      <span>{displayLabel}</span>
    </span>
  );
}
