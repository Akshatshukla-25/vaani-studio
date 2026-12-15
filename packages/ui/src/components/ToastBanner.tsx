import { useEffect, useState, type ReactNode } from "react";
import { cn } from "../utils/cn.js";
import { Button, IconButton } from "./Button.js";
import { CloseIcon } from "./Icons.js";

export type ToastBannerTone = "info" | "success" | "warning" | "error";

export interface ToastBannerAction {
  label: string;
  onClick: () => void;
}

export interface ToastBannerProps {
  title: ReactNode;
  message?: ReactNode;
  tone?: ToastBannerTone;
  mode?: "inline" | "toast";
  action?: ToastBannerAction;
  onDismiss?: () => void;
  durationMs?: number;
  className?: string;
}

export function ToastBanner({
  title,
  message,
  tone = "info",
  mode = "inline",
  action,
  onDismiss,
  durationMs,
  className,
}: ToastBannerProps) {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!onDismiss || !durationMs || durationMs <= 0 || paused) return;
    const timer = window.setTimeout(onDismiss, durationMs);
    return () => window.clearTimeout(timer);
  }, [onDismiss, durationMs, paused]);

  const role = tone === "error" || tone === "warning" ? "alert" : "status";

  return (
    <div
      role={role}
      aria-live={role === "alert" ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        "vaani-toast",
        `vaani-toast--${tone}`,
        mode === "toast" && "vaani-toast--floating",
        className,
      )}
    >
      <div className="vaani-toast__lead">
        <span className="vaani-toast__marker" aria-hidden="true" />
        <div>
          <p className="vaani-toast__title">{title}</p>
          {message ? <p className="vaani-toast__message">{message}</p> : null}
        </div>
      </div>

      {action || onDismiss ? (
        <div className="vaani-toast__controls">
          {action ? (
            <Button variant="outline" size="sm" onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
          {onDismiss ? (
            <IconButton
              aria-label="Dismiss notification"
              variant="ghost"
              size="sm"
              icon={<CloseIcon size={14} />}
              onClick={onDismiss}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
