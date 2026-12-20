"use client";

import type { ComponentType, HTMLAttributes, ReactNode, Ref } from "react";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RiShieldStarFill } from "@remixicon/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { CloseButton } from "@workspace/ui/components/base/buttons/close-button";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Compact announcement / onboarding card sized for a sidebar or banner slot
 * (it fills its container). Title, optional description, optional full-width
 * action and an optional dismiss button.
 *
 * Dismissal is self-managed: the close button plays a soft blur + scale-down
 * exit, then fires `onClose`. `introDelay` (seconds) opts into a matching
 * entrance after the surrounding UI has settled; omit it to appear instantly.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface AnnouncementProps
  extends Omit<
    HTMLAttributes<HTMLDivElement>,
    "title" | "onDrag" | "onDragStart" | "onDragEnd" | "onAnimationStart" | "onAnimationEnd"
  > {
  title: ReactNode;
  description?: ReactNode;
  /** Leading icon. Defaults to the shield-star. */
  icon?: IconComponent;
  /** CTA label. When set, a full-width secondary button renders. */
  actionLabel?: ReactNode;
  onAction?: () => void;
  /** Show the dismiss button in the top-right corner. */
  dismissible?: boolean;
  /** Called once the dismiss exit finishes. */
  onClose?: () => void;
  closeLabel?: string;
  /** Seconds to wait before the entrance. Omit to skip it. */
  introDelay?: number;
  ref?: Ref<HTMLDivElement>;
}

export function Announcement({
  title,
  description,
  icon: Icon = RiShieldStarFill,
  actionLabel,
  onAction,
  dismissible = false,
  onClose,
  closeLabel = "Dismiss",
  introDelay,
  className,
  ref,
  ...props
}: AnnouncementProps) {
  const [dismissed, setDismissed] = useState(false);
  const hasIntro = introDelay !== undefined;

  return (
    <AnimatePresence onExitComplete={onClose}>
      {!dismissed && (
        <motion.div
          ref={ref}
          initial={hasIntro ? { opacity: 0, y: 15, scale: 0.85 } : false}
          animate={
            hasIntro
              ? {
                  opacity: 1,
                  y: 0,
                  scale: 1,
                  transition: { duration: 0.25, ease: "easeOut", delay: introDelay },
                }
              : undefined
          }
          exit={{ opacity: 0, scale: 0.85, transition: { duration: 0.25, ease: "easeInOut" } }}
          className={cx(
            "relative flex w-full flex-col items-start gap-3 rounded-xl border border-border-button-default bg-background-primary-default p-3",
            className,
          )}
          {...props}
        >
          <div className="flex w-full flex-col items-start gap-1">
            <Icon className="size-5 shrink-0 text-foreground-icon-secondary" aria-hidden />

            {dismissible ? (
              <CloseButton
                size="xs"
                aria-label={closeLabel}
                onClick={() => setDismissed(true)}
                className="absolute end-3 top-3"
              />
            ) : null}

            <div className="flex w-full flex-col items-start gap-0.5">
              <p className="w-full text-body-medium text-text-primary">{title}</p>
              {description ? <p className="w-full text-body-2-medium text-text-secondary">{description}</p> : null}
            </div>
          </div>

          {actionLabel ? (
            <Button variant="secondary" size="small" onClick={onAction} className="w-full">
              {actionLabel}
            </Button>
          ) : null}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
