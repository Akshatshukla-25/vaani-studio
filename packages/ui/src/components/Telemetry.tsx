import { useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../utils/cn.js";
import { CheckIcon, CopyIcon } from "./Icons.js";
import type { PanelTopBarTone } from "./Panel.js";

export type MetricDeltaTone = "green" | "red" | "blue" | "muted";

export interface MetricBlockProps {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  delta?: ReactNode;
  deltaTone?: MetricDeltaTone;
  note?: ReactNode;
  topBarTone?: PanelTopBarTone;
  className?: string;
  style?: CSSProperties;
}

export function MetricBlock({
  label,
  value,
  unit,
  delta,
  deltaTone = "muted",
  note,
  topBarTone = "none",
  className,
  style,
}: MetricBlockProps) {
  return (
    <div className={cn("vaani-metric", className)} style={style}>
      {topBarTone !== "none" ? (
        <div
          className={cn("vaani-panel__topbar", `vaani-panel__topbar--${topBarTone}`)}
          style={{ margin: "-0.875rem -1rem 0.5rem", width: "calc(100% + 2rem)" }}
          aria-hidden="true"
        />
      ) : null}
      <span className="vaani-metric__label">{label}</span>
      <div className="vaani-metric__value-row">
        <span className="vaani-metric__value">{value}</span>
        {unit ? <span className="vaani-metric__unit">{unit}</span> : null}
      </div>
      {delta || note ? (
        <div className="vaani-metric__footer">
          <span>{note ?? ""}</span>
          {delta ? (
            <span className={cn("vaani-metric__delta", `vaani-metric__delta--${deltaTone}`)}>
              {delta}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export interface SpecTableRow {
  key: string;
  label: ReactNode;
  value: ReactNode;
  copyValue?: string;
  mono?: boolean;
}

export interface SpecTableProps {
  title?: ReactNode;
  indexTag?: string;
  rows: readonly SpecTableRow[];
  dense?: boolean;
  className?: string;
  style?: CSSProperties;
}

export function SpecTable({
  title,
  indexTag,
  rows,
  dense = false,
  className,
  style,
}: SpecTableProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const handleCopy = async (rowKey: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(rowKey);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === rowKey ? null : prev));
      }, 1500);
    } catch {
      // Clipboard unavailable in restricted context; fail quietly without breaking UI
    }
  };

  return (
    <div className={cn("vaani-spec-table-wrap", className)} style={style}>
      {title || indexTag ? (
        <div className="vaani-spec-table__head">
          {title ? <h3 className="vaani-spec-table__title">{title}</h3> : <span />}
          {indexTag ? (
            <span className="vaani-section-header__index">{indexTag}</span>
          ) : null}
        </div>
      ) : null}
      <table
        className={cn(
          "vaani-spec-table",
          dense && "vaani-spec-table--dense",
        )}
      >
        <tbody>
          {rows.map((row) => {
            const isCopied = copiedKey === row.key;
            return (
              <tr key={row.key}>
                <th scope="row">{row.label}</th>
                <td>
                  <div className="vaani-spec-table__val">
                    <span
                      className={cn(
                        row.mono !== false && "vaani-font-mono vaani-tabular",
                      )}
                    >
                      {row.value}
                    </span>
                    {row.copyValue ? (
                      <button
                        type="button"
                        className="vaani-copy-btn"
                        aria-label={`Copy ${typeof row.label === "string" ? row.label : row.key}`}
                        onClick={() => void handleCopy(row.key, row.copyValue!)}
                      >
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                          }}
                        >
                          {isCopied ? (
                            <CheckIcon size={11} />
                          ) : (
                            <CopyIcon size={11} />
                          )}
                          {isCopied ? "COPIED" : "COPY"}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
