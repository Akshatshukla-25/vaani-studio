import {
  forwardRef,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "../utils/cn.js";

export type PanelSurface = "surface" | "paper" | "muted" | "ink";
export type PanelBorder = "ink" | "rule" | "none";
export type PanelTopBarTone = "red" | "yellow" | "blue" | "green" | "ink" | "none";
export type PanelPadding = "none" | "sm" | "md" | "lg";

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  surface?: PanelSurface;
  border?: PanelBorder;
  topBarTone?: PanelTopBarTone;
  indexTag?: string;
  header?: ReactNode;
  footer?: ReactNode;
  padding?: PanelPadding;
  interactive?: boolean;
  children?: ReactNode;
}

export const Panel = forwardRef<HTMLDivElement, PanelProps>(function Panel(
  {
    surface = "surface",
    border = "ink",
    topBarTone = "none",
    indexTag,
    header,
    footer,
    padding = "md",
    interactive = false,
    className,
    children,
    ...rest
  },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cn(
        "vaani-panel",
        `vaani-panel--${surface}`,
        `vaani-panel--border-${border}`,
        interactive && "vaani-panel--interactive",
        className,
      )}
      {...rest}
    >
      {topBarTone !== "none" ? (
        <div
          className={cn("vaani-panel__topbar", `vaani-panel__topbar--${topBarTone}`)}
          aria-hidden="true"
        />
      ) : null}
      {indexTag ? (
        <span className="vaani-panel__index-tag">{indexTag}</span>
      ) : null}
      {header ? <div className="vaani-panel__header">{header}</div> : null}
      <div className={cn(`vaani-panel__body--${padding}`)}>{children}</div>
      {footer ? <div className="vaani-panel__footer">{footer}</div> : null}
    </div>
  );
});

export type CardProps = PanelProps;
export const Card = Panel;
