import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils/cn.js";
import { IconButton } from "./Button.js";
import { CloseIcon } from "./Icons.js";

export type ModalDrawerVariant = "modal" | "drawer-right" | "drawer-bottom";
export type ModalDrawerSize = "sm" | "md" | "lg";

export interface ModalDrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  indexTag?: string;
  variant?: ModalDrawerVariant;
  size?: ModalDrawerSize;
  footer?: ReactNode;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  usePortal?: boolean;
  className?: string;
  children: ReactNode;
}

export function ModalDrawer({
  open,
  onClose,
  title,
  subtitle,
  indexTag,
  variant = "modal",
  size = "md",
  footer,
  closeOnBackdrop = true,
  closeOnEscape = true,
  usePortal = true,
  className,
  children,
}: ModalDrawerProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const previousActive = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    dialogRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousActive?.focus?.();
    };
  }, [open, closeOnEscape, onClose]);

  if (!open) return null;

  const content = (
    <div
      className={cn("vaani-overlay", `vaani-overlay--${variant}`)}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "vaani-dialog",
          `vaani-dialog--${variant}`,
          `vaani-dialog--${size}`,
          className,
        )}
      >
        <div className="vaani-dialog__header">
          <div>
            {indexTag ? (
              <span className="vaani-dialog__index">{indexTag}</span>
            ) : null}
            <h2 id={titleId} className="vaani-dialog__title">
              {title}
            </h2>
            {subtitle ? (
              <p className="vaani-dialog__subtitle">{subtitle}</p>
            ) : null}
          </div>
          <IconButton
            aria-label="Close panel"
            variant="outline"
            size="sm"
            icon={<CloseIcon size={15} />}
            onClick={onClose}
          />
        </div>
        <div className="vaani-dialog__body vaani-scroll">{children}</div>
        {footer ? <div className="vaani-dialog__footer">{footer}</div> : null}
      </div>
    </div>
  );

  if (usePortal && typeof document !== "undefined" && document.body) {
    return createPortal(content, document.body);
  }

  return content;
}
