import { useId, useState, type ChangeEvent, type ReactNode } from "react";
import { cn } from "../utils/cn.js";

export interface RangeSliderProps {
  id?: string;
  label?: ReactNode;
  value?: number;
  defaultValue?: number;
  min?: number;
  max?: number;
  step?: number;
  onChange?: (value: number) => void;
  formatValue?: (value: number) => string;
  ticks?: readonly number[];
  tone?: "red" | "ink" | "blue";
  disabled?: boolean;
  hint?: ReactNode;
  className?: string;
  ariaLabel?: string;
}

export function RangeSlider({
  id,
  label,
  value,
  defaultValue = 1.0,
  min = 0.5,
  max = 2.0,
  step = 0.05,
  onChange,
  formatValue = (v) => `${v.toFixed(2)}x`,
  ticks,
  tone = "red",
  disabled = false,
  hint,
  className,
  ariaLabel,
}: RangeSliderProps) {
  const generatedId = useId();
  const sliderId = id ?? generatedId;
  const [internalValue, setInternalValue] = useState<number>(defaultValue);

  const current = value ?? internalValue;
  const clamped = Math.min(max, Math.max(min, current));
  const span = max - min;
  const pct = span > 0 ? ((clamped - min) / span) * 100 : 0;

  const commit = (next: number) => {
    const safe = Math.min(max, Math.max(min, next));
    if (value === undefined) {
      setInternalValue(safe);
    }
    onChange?.(safe);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const parsed = Number.parseFloat(event.target.value);
    if (!Number.isNaN(parsed)) {
      commit(parsed);
    }
  };

  return (
    <div className={cn("vaani-fader", className)}>
      {label || formatValue ? (
        <div className="vaani-fader__header">
          {label ? (
            <label htmlFor={sliderId} className="vaani-field__label">
              {label}
            </label>
          ) : (
            <span />
          )}
          <output htmlFor={sliderId} className="vaani-fader__readout">
            {formatValue(clamped)}
          </output>
        </div>
      ) : null}

      <div className="vaani-fader__track-box">
        <div className="vaani-fader__rail" aria-hidden="true">
          <div
            className={cn(
              "vaani-fader__fill",
              tone !== "red" && `vaani-fader__fill--${tone}`,
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
        <input
          id={sliderId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          disabled={disabled}
          onChange={handleChange}
          aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={clamped}
          className="vaani-fader__input"
        />
      </div>

      {ticks && ticks.length > 0 ? (
        <div className="vaani-fader__ticks">
          {ticks.map((tick) => (
            <button
              key={tick}
              type="button"
              disabled={disabled}
              className="vaani-fader__tick"
              onClick={() => commit(tick)}
            >
              {formatValue(tick)}
            </button>
          ))}
        </div>
      ) : null}

      {hint ? <p className="vaani-field__hint">{hint}</p> : null}
    </div>
  );
}
