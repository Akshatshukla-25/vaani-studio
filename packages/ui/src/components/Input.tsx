import {
  forwardRef,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "../utils/cn.js";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  prefix?: ReactNode;
  suffix?: ReactNode;
  mono?: boolean;
  inputClassName?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    id,
    label,
    hint,
    error,
    prefix,
    suffix,
    mono = false,
    disabled = false,
    className,
    inputClassName,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cn("vaani-field", className)}>
      {label ? (
        <div className="vaani-field__label-row">
          <label htmlFor={inputId} className="vaani-field__label">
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
        {prefix ? <span className="vaani-field__affix">{prefix}</span> : null}
        <input
          ref={ref}
          id={inputId}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn("vaani-input", mono && "vaani-input--mono", inputClassName)}
          {...rest}
        />
        {suffix ? <span className="vaani-field__affix">{suffix}</span> : null}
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
