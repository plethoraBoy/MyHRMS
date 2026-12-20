import type { HTMLAttributes, Ref } from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Keyboard shortcut hint: caption 1 semibold on a fully-rounded neutral pill.
 * It uses semantic neutral tokens so it stays legible in both themes.
 */
export interface KbdProps extends HTMLAttributes<HTMLElement> {
  ref?: Ref<HTMLElement>;
}

export function Kbd({ className, ref, ...props }: KbdProps) {
  return (
    <kbd
      ref={ref}
      className={cx(
        "inline-flex items-center justify-center rounded-full bg-kbd-background px-1 py-0.5 font-sans text-caption-1-semibold tracking-normal whitespace-nowrap text-kbd-foreground",
        className,
      )}
      {...props}
    />
  );
}
