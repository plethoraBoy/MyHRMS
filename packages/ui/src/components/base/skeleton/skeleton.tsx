"use client";

import type { CSSProperties, ReactNode } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Placeholders shaped like the content that is on its way.
 *
 *   <Skeleton shape="circle" className="size-10" />
 *   <SkeletonText lines={3} />
 *   <Skeleton isLoaded={user != null}><Avatar … /></Skeleton>
 *
 * Blocks are tinted from the text colour at 8%, so they read on any surface in
 * either theme, and one soft band of light sweeps them in step (see
 * `.skeleton-sheen` in globals.css; reduced motion swaps it for a pulse).
 *
 * With children, the placeholder measures them: the real content lays out
 * invisibly, then cross-fades in from a small blur once `isLoaded`.
 *
 * Skeletons are hidden from assistive technology; mark the loading region
 * itself with `aria-busy`.
 */

export type SkeletonShape = "rect" | "text" | "circle";

const shapeClass: Record<SkeletonShape, string> = {
  rect: "rounded-xl",
  text: "rounded-md",
  circle: "rounded-full",
};

const FADE = "transition-[opacity,filter] duration-300 ease-out motion-reduce:transition-none";

export interface SkeletonProps {
  shape?: SkeletonShape;
  isLoaded?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

export function Skeleton({ shape = "rect", isLoaded = false, className, style, children }: SkeletonProps) {
  const block = cx("skeleton-sheen relative block overflow-hidden bg-text-primary/8", shapeClass[shape], className);

  if (children === undefined) {
    return <span aria-hidden className={block} style={style} />;
  }

  return (
    <span className={cx("relative block", className)} style={style}>
      <span
        aria-hidden={!isLoaded || undefined}
        inert={!isLoaded}
        className={cx("block", FADE, isLoaded ? "opacity-100 blur-[0px]" : "opacity-0 motion-safe:blur-[4px]")}
      >
        {children}
      </span>
      <span
        aria-hidden
        className={cx(
          "skeleton-sheen pointer-events-none absolute inset-0 overflow-hidden bg-text-primary/8",
          shapeClass[shape],
          FADE,
          isLoaded && "opacity-0",
        )}
      />
    </span>
  );
}

export interface SkeletonTextProps {
  /** Number of lines. The last one runs 60% wide. */
  lines?: number;
  /** Line height, matched to the text it stands in for. */
  lineClassName?: string;
  className?: string;
}

export function SkeletonText({ lines = 3, lineClassName = "h-3.5", className }: SkeletonTextProps) {
  return (
    <span aria-hidden className={cx("flex w-full flex-col gap-2.5", className)}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton
          key={index}
          shape="text"
          className={cx(lineClassName, index === lines - 1 && lines > 1 ? "w-3/5" : "w-full")}
        />
      ))}
    </span>
  );
}
