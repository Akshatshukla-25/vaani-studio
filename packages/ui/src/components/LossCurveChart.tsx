import {
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { cn } from "../utils/cn.js";

export interface LossCurvePoint {
  epoch: number;
  trainLoss: number;
  valLoss: number;
}

export interface LossCurveChartProps {
  data: readonly LossCurvePoint[];
  title?: string;
  height?: number;
  className?: string;
  style?: CSSProperties;
}

export function LossCurveChart({
  data,
  title = "Training / Validation Loss",
  height = 240,
  className,
  style,
}: LossCurveChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const width = 640;
  const pad = { top: 20, right: 20, bottom: 34, left: 52 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const bounds = useMemo(() => {
    if (data.length === 0) {
      return { minLoss: 0, maxLoss: 1, minEpoch: 1, maxEpoch: 1 };
    }
    let minLoss = Infinity;
    let maxLoss = -Infinity;
    let minEpoch = Infinity;
    let maxEpoch = -Infinity;

    for (const point of data) {
      if (point.trainLoss < minLoss) minLoss = point.trainLoss;
      if (point.valLoss < minLoss) minLoss = point.valLoss;
      if (point.trainLoss > maxLoss) maxLoss = point.trainLoss;
      if (point.valLoss > maxLoss) maxLoss = point.valLoss;
      if (point.epoch < minEpoch) minEpoch = point.epoch;
      if (point.epoch > maxEpoch) maxEpoch = point.epoch;
    }

    if (minLoss === maxLoss) {
      minLoss = Math.max(0, minLoss - 0.1);
      maxLoss = maxLoss + 0.1;
    } else {
      const margin = (maxLoss - minLoss) * 0.1;
      minLoss = Math.max(0, minLoss - margin);
      maxLoss = maxLoss + margin;
    }

    return { minLoss, maxLoss, minEpoch, maxEpoch };
  }, [data]);

  const toX = (index: number): number => {
    if (data.length <= 1) return pad.left + plotW / 2;
    return pad.left + (index / (data.length - 1)) * plotW;
  };

  const toY = (loss: number): number => {
    const span = bounds.maxLoss - bounds.minLoss;
    if (span <= 0) return pad.top + plotH / 2;
    const norm = (loss - bounds.minLoss) / span;
    return pad.top + plotH - norm * plotH;
  };

  const trainPolyline = data
    .map((p, idx) => `${toX(idx).toFixed(2)},${toY(p.trainLoss).toFixed(2)}`)
    .join(" ");

  const valPolyline = data
    .map((p, idx) => `${toX(idx).toFixed(2)},${toY(p.valLoss).toFixed(2)}`)
    .join(" ");

  const activeIndex =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < data.length
      ? hoveredIndex
      : data.length - 1;
  const activePoint = data[activeIndex];

  const handlePointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (data.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * width;
    const clampedPlotX = Math.min(plotW, Math.max(0, svgX - pad.left));
    const idx =
      data.length === 1
        ? 0
        : Math.round((clampedPlotX / plotW) * (data.length - 1));
    setHoveredIndex(idx);
  };

  const handleKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (data.length === 0) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      setHoveredIndex((prev) =>
        Math.min(data.length - 1, (prev ?? data.length - 1) + 1),
      );
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      setHoveredIndex((prev) =>
        Math.max(0, (prev ?? data.length - 1) - 1),
      );
    }
  };

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = bounds.minLoss + t * (bounds.maxLoss - bounds.minLoss);
    return { val, y: toY(val) };
  });

  const xTickIndices =
    data.length <= 1
      ? [0]
      : Array.from(
          new Set([
            0,
            Math.floor((data.length - 1) * 0.25),
            Math.floor((data.length - 1) * 0.5),
            Math.floor((data.length - 1) * 0.75),
            data.length - 1,
          ]),
        );

  return (
    <section
      className={cn("vaani-loss-chart", className)}
      style={style}
      aria-label={title}
    >
      <div className="vaani-loss-chart__header">
        <span className="vaani-spec-table__title">{title}</span>
        <div className="vaani-loss-chart__legend">
          <span className="vaani-loss-chart__legend-item">
            <span
              style={{
                width: 10,
                height: 10,
                backgroundColor: "var(--vaani-red)",
                border: "1px solid var(--vaani-ink)",
                display: "inline-block",
              }}
              aria-hidden="true"
            />
            <span>TRAIN LOSS</span>
          </span>
          <span className="vaani-loss-chart__legend-item">
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: "9999px",
                backgroundColor: "var(--vaani-chart-val)",
                border: "1px solid var(--vaani-ink)",
                display: "inline-block",
              }}
              aria-hidden="true"
            />
            <span>VAL LOSS</span>
          </span>
        </div>
      </div>

      {activePoint ? (
        <div className="vaani-loss-chart__readout" data-testid="loss-chart-readout">
          <span>EPOCH {activePoint.epoch}</span>
          <span style={{ color: "var(--vaani-red-text)" }}>
            TRAIN {activePoint.trainLoss.toFixed(4)}
          </span>
          <span style={{ color: "var(--vaani-blue-text)" }}>
            VAL {activePoint.valLoss.toFixed(4)}
          </span>
          <span style={{ color: "var(--vaani-ink-muted)" }}>
            GAP {(activePoint.valLoss - activePoint.trainLoss >= 0 ? "+" : "")}
            {(activePoint.valLoss - activePoint.trainLoss).toFixed(4)}
          </span>
        </div>
      ) : null}

      {data.length === 0 ? (
        <div
          style={{
            height,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            border: "1px dashed var(--vaani-rule-strong)",
            backgroundColor: "var(--vaani-paper)",
            fontFamily: "var(--vaani-font-mono)",
            fontSize: "0.75rem",
            color: "var(--vaani-ink-muted)",
          }}
        >
          NO TRAINING LOSS TELEMETRY RECORDED
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="vaani-loss-chart__svg"
          role="img"
          tabIndex={0}
          aria-label={`${title} across ${data.length} epochs`}
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setHoveredIndex(null)}
          onKeyDown={handleKeyDown}
        >
          {/* Horizontal gridlines + Y labels */}
          {yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={pad.left}
                y1={tick.y}
                x2={width - pad.right}
                y2={tick.y}
                stroke="var(--vaani-rule)"
                strokeWidth={1}
              />
              <text
                x={pad.left - 8}
                y={tick.y + 4}
                textAnchor="end"
                fontSize={10}
                fontFamily="var(--vaani-font-mono)"
                fill="var(--vaani-ink-muted)"
              >
                {tick.val.toFixed(3)}
              </text>
            </g>
          ))}

          {/* X-axis epoch ticks */}
          {xTickIndices.map((idx) => {
            const pt = data[idx];
            if (!pt) return null;
            const x = toX(idx);
            return (
              <g key={idx}>
                <line
                  x1={x}
                  y1={pad.top}
                  x2={x}
                  y2={pad.top + plotH}
                  stroke="var(--vaani-rule)"
                  strokeDasharray="2 3"
                  strokeWidth={1}
                />
                <text
                  x={x}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize={10}
                  fontFamily="var(--vaani-font-mono)"
                  fill="var(--vaani-ink-muted)"
                >
                  E{pt.epoch}
                </text>
              </g>
            );
          })}

          {/* Axes border */}
          <line
            x1={pad.left}
            y1={pad.top}
            x2={pad.left}
            y2={pad.top + plotH}
            stroke="var(--vaani-ink)"
            strokeWidth={1.2}
          />
          <line
            x1={pad.left}
            y1={pad.top + plotH}
            x2={width - pad.right}
            y2={pad.top + plotH}
            stroke="var(--vaani-ink)"
            strokeWidth={1.2}
          />

          {/* Validation Loss Curve (Cobalt) */}
          <polyline
            fill="none"
            stroke="var(--vaani-chart-val)"
            strokeWidth={2.25}
            strokeLinejoin="miter"
            points={valPolyline}
            data-series="val"
          />

          {/* Training Loss Curve (Vermilion) */}
          <polyline
            fill="none"
            stroke="var(--vaani-red)"
            strokeWidth={2.25}
            strokeLinejoin="miter"
            points={trainPolyline}
            data-series="train"
          />

          {/* Interactive Crosshair & Marker */}
          {activePoint ? (
            <g>
              <line
                x1={toX(activeIndex)}
                y1={pad.top}
                x2={toX(activeIndex)}
                y2={pad.top + plotH}
                stroke="var(--vaani-ink)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <circle
                cx={toX(activeIndex)}
                cy={toY(activePoint.valLoss)}
                r={4.5}
                fill="var(--vaani-chart-val)"
                stroke="var(--vaani-ink)"
                strokeWidth={1.5}
              />
              <rect
                x={toX(activeIndex) - 4}
                y={toY(activePoint.trainLoss) - 4}
                width={8}
                height={8}
                fill="var(--vaani-red)"
                stroke="var(--vaani-ink)"
                strokeWidth={1.5}
              />
            </g>
          ) : null}
        </svg>
      )}
    </section>
  );
}
