"use client";

import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import type { ComponentType, HTMLAttributes, ReactNode, Ref } from "react";
import { Children, isValidElement, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  RiCheckboxCircleFill,
  RiErrorWarningFill,
  RiInformationFill,
  RiLoaderFill,
  RiNotification3Fill,
  RiTriangleFill,
} from "@remixicon/react";
import { AnimatePresence, motion } from "motion/react";
import { Avatar, type AvatarProps } from "@workspace/ui/components/base/avatar/avatar";
import { Button, type ButtonProps } from "@workspace/ui/components/base/buttons/button";
import { CloseButton } from "@workspace/ui/components/base/buttons/close-button";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Notification card + viewport.
 *
 * The card is a white panel with a status icon (or avatar), a title line with
 * an optional timestamp, a description, small actions and a close button. A
 * timed card drains a 3px accent bar along its bottom edge, and `paused` holds
 * both bar and timer in place while a pointer or focus rests in the stack.
 *
 * The viewport portals a fixed stack to the body, anchored to any corner or
 * horizontal centre, and lays children out with a spring so the remaining
 * cards close the gap as one enters or leaves.
 */

export type NotificationStatus = "neutral" | "information" | "success" | "error" | "warning" | "processing";

export type NotificationPosition =
  | "top-start"
  | "top-end"
  | "bottom-start"
  | "bottom-end"
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export type NotificationAvatar = Omit<AvatarProps, "size"> & {
  presence?: "online" | "busy" | "offline";
};

export type NotificationAction = {
  label: ReactNode;
  onClick?: () => void;
  variant?: ButtonProps["variant"];
};

export interface NotificationProps
  extends Omit<
    HTMLAttributes<HTMLDivElement>,
    "title" | "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart" | "onAnimationEnd"
  > {
  title: ReactNode;
  description?: ReactNode;
  timestamp?: ReactNode;
  status?: NotificationStatus;
  /** Custom leading icon; defaults to the status icon. */
  icon?: IconComponent;
  /** Avatar leading visual; takes precedence over `icon`. */
  avatar?: NotificationAvatar;
  /** Small actions under the message. */
  actions?: NotificationAction[];
  dismissible?: boolean;
  closeLabel?: string;
  /** Called after the dismiss animation completes. */
  onDismiss?: () => void;
  /** Auto-dismiss after this many ms, with a draining countdown bar. */
  autoDismissDuration?: number;
  /** Hold the countdown (pointer or focus inside the stack). Resumes where it stopped. */
  paused?: boolean;
  /** Dismiss from outside: plays the exit animation, then calls `onDismiss`. */
  dismissed?: boolean;
  /** Entrance delay in seconds. */
  introDelay?: number;
  ref?: Ref<HTMLDivElement>;
}

export interface NotificationViewportProps
  extends Omit<
    HTMLAttributes<HTMLDivElement>,
    "children" | "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart" | "onAnimationEnd"
  > {
  children?: ReactNode;
  position?: NotificationPosition;
  /** @deprecated Use `position`. */
  placement?: Extract<NotificationPosition, "bottom-left" | "bottom-right">;
}

const STATUS_ICON: Record<NotificationStatus, IconComponent> = {
  neutral: RiNotification3Fill,
  information: RiInformationFill,
  success: RiCheckboxCircleFill,
  error: RiErrorWarningFill,
  warning: RiTriangleFill,
  processing: RiLoaderFill,
};

const statusVisual: Record<NotificationStatus, string> = {
  neutral: "bg-background-tertiary-default text-text-secondary",
  information: "bg-notification-information-background text-notification-information-foreground",
  success: "bg-notification-success-background text-notification-success-foreground",
  error: "bg-notification-error-background text-notification-error-foreground",
  warning: "bg-notification-warning-background text-notification-warning-foreground",
  processing: "bg-notification-processing-background text-notification-processing-foreground",
};

const presenceClass = {
  online: "bg-lime-500",
  busy: "bg-rose-500",
  offline: "bg-background-quaternary-hover",
};

const viewportPosition: Record<NotificationPosition, string> = {
  "top-start": "top-3 start-3 items-start sm:top-6 sm:start-6",
  "top-end": "top-3 end-3 items-end sm:top-6 sm:end-6",
  "bottom-start": "bottom-3 start-3 items-start sm:bottom-6 sm:start-6",
  "bottom-end": "bottom-3 end-3 items-end sm:bottom-6 sm:end-6",
  "top-left": "top-3 left-3 items-start sm:top-6 sm:left-6",
  "top-center": "top-3 left-1/2 -translate-x-1/2 items-center sm:top-6",
  "top-right": "top-3 right-3 items-end sm:top-6 sm:right-6",
  "bottom-left": "bottom-3 left-3 items-start sm:bottom-6 sm:left-6",
  "bottom-center": "bottom-3 left-1/2 -translate-x-1/2 items-center sm:bottom-6",
  "bottom-right": "bottom-3 right-3 items-end sm:right-6 sm:bottom-6",
};

const subscribeToHydration = () => () => {};

function AvatarVisual({ presence, className, ...avatar }: NotificationAvatar) {
  return (
    <span className="relative shrink-0">
      <Avatar {...avatar} size="lg" className={cx("size-10", className)} />
      {presence ? (
        <span
          aria-hidden
          className={cx(
            "absolute end-0 bottom-0 size-3 rounded-full border-2 border-background-primary-default",
            presenceClass[presence],
          )}
        />
      ) : null}
    </span>
  );
}

export function Notification({
  title,
  description,
  timestamp,
  status = "neutral",
  icon,
  avatar,
  actions,
  dismissible = true,
  closeLabel = "Dismiss notification",
  onDismiss,
  autoDismissDuration,
  paused = false,
  dismissed: dismissedProp = false,
  introDelay,
  className,
  ref,
  role,
  ...props
}: NotificationProps) {
  const [dismissedState, setDismissedState] = useState(false);
  const dismissed = dismissedProp || dismissedState;
  const Icon = icon ?? STATUS_ICON[status];
  const titleOnly = !description && !actions?.length;
  const hasIntro = introDelay !== undefined;
  const introDelayMs = (introDelay ?? 0) * 1000;
  const timed = Boolean(autoDismissDuration && autoDismissDuration > 0);

  // The countdown bar is one native animation so `paused` can hold and resume
  // it in step with the timer below.
  const barRef = useRef<HTMLSpanElement>(null);
  const bar = useRef<Animation | null>(null);
  const remaining = useRef((autoDismissDuration ?? 0) + introDelayMs);

  useEffect(() => {
    const element = barRef.current;
    if (!timed || !element) return;
    bar.current = element.animate(
      [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
      { duration: autoDismissDuration, delay: introDelayMs, easing: "linear", fill: "forwards" },
    );
    return () => bar.current?.cancel();
  }, [timed, autoDismissDuration, introDelayMs]);

  useEffect(() => {
    if (!timed || dismissed) return;
    if (paused) {
      bar.current?.pause();
      return;
    }
    bar.current?.play();
    const startedAt = performance.now();
    const timer = window.setTimeout(() => setDismissedState(true), remaining.current);
    return () => {
      window.clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (performance.now() - startedAt));
    };
  }, [timed, paused, dismissed]);

  return (
    <AnimatePresence onExitComplete={onDismiss}>
      {!dismissed ? (
        <motion.div
          ref={ref}
          role={role ?? (status === "error" || status === "warning" ? "alert" : "status")}
          initial={hasIntro ? { opacity: 0, y: 12, scale: 0.97 } : false}
          animate={
            hasIntro
              ? { opacity: 1, y: 0, scale: 1, transition: { duration: 0.25, delay: introDelay, ease: "easeOut" } }
              : undefined
          }
          exit={{ opacity: 0, y: 8, scale: 0.96, transition: { duration: 0.18, ease: "easeOut" } }}
          className={cx(
            "relative flex w-full items-start gap-3 overflow-hidden rounded-2xl border border-border-button-default bg-background-primary-default p-4 pe-11 shadow-dropdown",
            className,
          )}
          {...props}
        >
          {avatar ? (
            <AvatarVisual {...avatar} />
          ) : (
            <span className={cx("flex size-10 shrink-0 items-center justify-center rounded-full", statusVisual[status])}>
              <Icon className="size-5" aria-hidden />
            </span>
          )}

          <div className={cx("flex min-w-0 flex-1 flex-col gap-1", titleOnly && "self-center")}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="text-body-medium text-text-primary">{title}</p>
              {timestamp ? <span className="text-body-regular text-text-tertiary">{timestamp}</span> : null}
            </div>
            {description ? <p className="text-body-regular text-text-secondary">{description}</p> : null}

            {actions?.length ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                {actions.map((action, index) => (
                  <Button
                    key={index}
                    size="small"
                    variant={action.variant ?? (index === 0 ? "secondary" : "primary")}
                    onClick={action.onClick}
                  >
                    {action.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>

          {dismissible ? (
            <CloseButton
              size="xs"
              aria-label={closeLabel}
              onClick={() => setDismissedState(true)}
              className={cx("absolute top-3 end-3", titleOnly && "top-1/2 -translate-y-1/2")}
            />
          ) : null}

          {timed ? (
            <span ref={barRef} aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] origin-left bg-accent-600 rtl:origin-right" />
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** Fixed stack of notifications, portalled to the body. */
export function NotificationViewport({
  children,
  position,
  placement,
  className,
  "aria-label": ariaLabel = "Notifications",
  ...props
}: NotificationViewportProps) {
  const direction = useDirection();
  const resolvedPosition = position ?? placement ?? "bottom-end";
  const mounted = useSyncExternalStore(subscribeToHydration, () => true, () => false);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      layoutRoot
      dir={direction}
      aria-label={ariaLabel}
      className={cx(
        "pointer-events-none fixed z-100 flex w-[min(400px,calc(100vw-24px))] flex-col gap-3",
        viewportPosition[resolvedPosition],
        className,
      )}
      {...props}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {Children.toArray(children).map((child, index) => (
          <motion.div
            layout
            key={isValidElement(child) && child.key !== null ? child.key : index}
            className="pointer-events-auto w-full"
            transition={{ layout: { type: "spring", stiffness: 520, damping: 42, mass: 0.7 } }}
          >
            {child}
          </motion.div>
        ))}
      </AnimatePresence>
    </motion.div>,
    document.body,
  );
}
