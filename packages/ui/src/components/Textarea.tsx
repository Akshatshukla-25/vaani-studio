import {
  forwardRef,
  useId,
  useState,
  type ChangeEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";
import { cn } from "../utils/cn.js";

export interface TextareaProps
  extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  mono?: boolean;
  showCount?: boolean;
  textareaClassName?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  function Textarea(
    {
      id,
      label,
      hint,
      error,
      mono = false,
      showCount,
      maxLength,
      value,
      defaultValue,
      disabled = false,
      onChange,
      className,
      textareaClassName,
      ...rest
    },
    ref,
  ) {
    const generatedId = useId();
    const textareaId = id ?? generatedId;
    const hintId = hint ? `${textareaId}-hint` : undefined;
    const errorId = error ? `${textareaId}-error` : undefined;
    const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

    const [uncontrolledLength, setUncontrolledLength] = useState<number>(() =>
      typeof defaultValue === "string" ? defaultValue.length : 0,
    );

    const charCount =
      typeof value === "string"
        ? value.length
        : typeof value === "number"
          ? String(value).length
          : uncontrolledLength;
    const displayCount = showCount ?? typeof maxLength === "number";

    const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
      if (value === undefined) {
        setUncontrolledLength(event.target.value.length);
      }
      onChange?.(event);
    };

    return (
      <div className={cn("vaani-field", className)}>
        {label || displayCount ? (
          <div className="vaani-field__label-row">
            {label ? (
              <label htmlFor={textareaId} className="vaani-field__label">
                {label}
              </label>
            ) : (
              <span />
            )}
            {displayCount ? (
              <span className="vaani-field__counter">
                {typeof maxLength === "number"
                  ? `${charCount} / ${maxLength}`
                  : `${charCount} chars`}
              </span>
            ) : null}
          </div>
        ) : null}
        <div
          className={cn(
            "vaani-field__control-wrap",
            Boolean(error) && "vaani-field__control-wrap--error",
            disabled && "vaani-field__control-wrap--disabled",
          )}
        >
          <textarea
            ref={ref}
            id={textareaId}
            value={value}
            defaultValue={defaultValue}
            maxLength={maxLength}
            disabled={disabled}
            onChange={handleChange}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            className={cn(
              "vaani-textarea",
              mono && "vaani-textarea--mono",
              textareaClassName,
            )}
            {...rest}
          />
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
  },
);
