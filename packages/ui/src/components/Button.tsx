import {
  forwardRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "../utils/cn.js";

export type ButtonVariant =
  | "primary-red"
  | "primary-ink"
  | "cobalt"
  | "ochre"
  | "outline"
  | "ghost";

export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "primary-ink",
      size = "md",
      loading = false,
      loadingLabel,
      leftIcon,
      rightIcon,
      fullWidth = false,
      disabled,
      type = "button",
      className,
      children,
      ...rest
    },
    ref,
  ) {
    const isDisabled = Boolean(disabled || loading);

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={cn(
          "vaani-btn",
          `vaani-btn--${variant}`,
          `vaani-btn--${size}`,
          fullWidth && "vaani-btn--full",
          className,
        )}
        {...rest}
      >
        {loading ? (
          <span className="vaani-btn__spinner" aria-hidden="true" />
        ) : (
          leftIcon
        )}
        <span>{loading && loadingLabel ? loadingLabel : children}</span>
        {!loading ? rightIcon : null}
      </button>
    );
  },
);

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  "aria-label": string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  pressed?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      icon,
      variant = "outline",
      size = "md",
      loading = false,
      pressed,
      disabled,
      type = "button",
      className,
      ...rest
    },
    ref,
  ) {
    const isDisabled = Boolean(disabled || loading);

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        aria-pressed={pressed}
        className={cn(
          "vaani-btn",
          `vaani-btn--${variant}`,
          `vaani-btn--icon-${size}`,
          className,
        )}
        {...rest}
      >
        {loading ? (
          <span className="vaani-btn__spinner" aria-hidden="true" />
        ) : (
          icon
        )}
      </button>
    );
  },
);
