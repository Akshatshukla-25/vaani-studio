import type { CSSProperties, ReactNode } from "react";
import type { BauhausTone } from "../tokens.js";
import { cn } from "../utils/cn.js";
import { BauhausMark, type BauhausMarkVariant } from "./BauhausMark.js";

export interface SectionHeaderProps {
  index?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  as?: "h1" | "h2" | "h3" | "h4";
  mark?: BauhausMarkVariant;
  markTone?: BauhausTone;
  actions?: ReactNode;
  ruleStyle?: "solid" | "hairline" | "none";
  className?: string;
  style?: CSSProperties;
}

export function SectionHeader({
  index,
  title,
  subtitle,
  as: Heading = "h2",
  mark,
  markTone = "red",
  actions,
  ruleStyle = "solid",
  className,
  style,
}: SectionHeaderProps) {
  return (
    <header
      className={cn(
        "vaani-section-header",
        ruleStyle === "solid" && "vaani-section-header--solid",
        ruleStyle === "hairline" && "vaani-section-header--hairline",
        className,
      )}
      style={style}
    >
      <div className="vaani-section-header__lead">
        {index ? (
          <div className="vaani-section-header__meta">
            {mark ? (
              <BauhausMark variant={mark} size="sm" tone={markTone} />
            ) : null}
            <span className="vaani-section-header__index">{index}</span>
          </div>
        ) : null}
        <div className="vaani-section-header__title-row">
          {!index && mark ? (
            <BauhausMark variant={mark} size="md" tone={markTone} />
          ) : null}
          <Heading className="vaani-section-header__title">{title}</Heading>
        </div>
        {subtitle ? (
          <p className="vaani-section-header__subtitle">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="vaani-section-header__actions">{actions}</div>
      ) : null}
    </header>
  );
}
