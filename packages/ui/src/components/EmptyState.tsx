import type { CSSProperties, ReactNode } from "react";
import type { BauhausTone } from "../tokens.js";
import { cn } from "../utils/cn.js";
import { BauhausMark, type BauhausMarkVariant } from "./BauhausMark.js";

export interface EmptyStateProps {
  title: ReactNode;
  description?: ReactNode;
  mark?: BauhausMarkVariant;
  markTone?: BauhausTone;
  actions?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export function EmptyState({
  title,
  description,
  mark = "acoustic-aperture",
  markTone = "red",
  actions,
  className,
  style,
}: EmptyStateProps) {
  return (
    <div className={cn("vaani-empty", className)} style={style}>
      <BauhausMark variant={mark} size="lg" tone={markTone} />
      <h3 className="vaani-empty__title">{title}</h3>
      {description ? (
        <p className="vaani-empty__description">{description}</p>
      ) : null}
      {actions ? <div className="vaani-empty__actions">{actions}</div> : null}
    </div>
  );
}
