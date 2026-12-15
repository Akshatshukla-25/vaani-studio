import {
  forwardRef,
  useId,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { cn } from "../utils/cn.js";
import { ChevronDownIcon } from "./Icons.js";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  options?: readonly SelectOption[];
  placeholder?: string;
  mono?: boolean;
  selectClassName?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  {
    id,
    label,
    hint,
    error,
    options,
    placeholder,
    mono = false,
    disabled = false,
    className,
    selectClassName,
    children,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const hintId = hint ? `${selectId}-hint` : undefined;
  const errorId = error ? `${selectId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("vaani-field", className)}>
      {label ? (
        <div className="vaani-field__label-row">
          <label htmlFor={selectId} className="vaani-field__label">
            {label}
          </label>
        </div>
      ) : null}
      <div
        className={cn(
          "vaani-field__control-wrap",
          Boolean(error) && "vaani-field__control-wrap--error",
          disabled && "vaani-field__control-wrap--disabled",
        )}
      >
        <select
          ref={ref}
          id={selectId}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(
            "vaani-select",
            mono && "vaani-select--mono",
            selectClassName,
          )}
          {...rest}
        >
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options
            ? options.map((opt) => (
                <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                  {opt.label}
                </option>
              ))
            : children}
        </select>
        <span className="vaani-select__chevron" aria-hidden="true">
          <ChevronDownIcon size={15} />
        </span>
      </div>
      {error ? (
        <p id={errorId} className="vaani-field__error" role="alert">
          {error}
        </p>
      ) : null}
      {hint && !error ? (
        <p id={hintId} className="vaani-field__hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
