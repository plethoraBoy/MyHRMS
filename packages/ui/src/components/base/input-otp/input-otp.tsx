"use client";

import {
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { cx } from "@workspace/ui/utils/cx";

/**
 * One-time-code input: one box per digit.
 *
 * It looks like N inputs but behaves like one value, and both views stay in
 * step in every direction:
 *
 *   type      fills a box and advances
 *   Backspace clears the box, or steps back when it is already empty
 *   arrows    move between boxes without changing anything
 *   paste     distributes from the caret
 *   autofill  the OS hands the whole code to the focused box at once
 *
 * That last one is why every box carries autoComplete="one-time-code" and why
 * the change handler accepts more than one character: iOS and Chrome deliver
 * the full code into whichever box has focus, and a one-character field would
 * silently drop the rest.
 *
 * The row is forced LTR (codes are read left to right even in RTL pages), and
 * digits use the mono face so fixed-width boxes stay optically even.
 */

export interface InputOtpProps {
  /** Number of digit boxes. */
  length?: number;
  /** Controlled value; longer strings are truncated to `length`. */
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /** Fires once the last box is filled. */
  onComplete?: (value: string) => void;
  isDisabled?: boolean;
  isInvalid?: boolean;
  /** Renders a gap between groups, e.g. `3` gives 000 000. */
  groupEvery?: number;
  "aria-label"?: string;
  className?: string;
  ref?: Ref<HTMLDivElement>;
}

const DIGITS_ONLY = /\D/g;

export function InputOtp({
  length = 6,
  value,
  defaultValue = "",
  onChange,
  onComplete,
  isDisabled = false,
  isInvalid = false,
  groupEvery,
  "aria-label": ariaLabel = "One-time code",
  className,
  ref,
}: InputOtpProps) {
  const groupId = useId();
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const [internal, setInternal] = useState(defaultValue.replace(DIGITS_ONLY, "").slice(0, length));

  const controlled = value !== undefined;
  const code = (controlled ? value : internal).replace(DIGITS_ONLY, "").slice(0, length);

  const commit = (next: string) => {
    const clean = next.replace(DIGITS_ONLY, "").slice(0, length);
    if (!controlled) setInternal(clean);
    onChange?.(clean);
    if (clean.length === length) onComplete?.(clean);
  };

  const focusBox = (index: number) => {
    const target = inputsRef.current[Math.max(0, Math.min(index, length - 1))];
    target?.focus();
    target?.select();
  };

  /** Writes digits starting at `index`; covers typing and autofill. */
  const writeFrom = (index: number, digits: string) => {
    const clean = digits.replace(DIGITS_ONLY, "");
    if (clean === "") return;
    const chars = code.padEnd(length, " ").split("");
    for (let offset = 0; offset < clean.length && index + offset < length; offset += 1) {
      chars[index + offset] = clean[offset];
    }
    commit(chars.join("").trimEnd());
    focusBox(index + clean.length);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>, index: number) => {
    if (event.key === "Backspace") {
      event.preventDefault();
      const chars = code.padEnd(length, " ").split("");
      if (code[index]) {
        // Clear in place; the caret only steps back from an empty box, which
        // is what makes holding Backspace feel right.
        chars[index] = " ";
        commit(chars.join("").trimEnd());
        return;
      }
      chars[Math.max(0, index - 1)] = " ";
      commit(chars.join("").trimEnd());
      focusBox(index - 1);
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      focusBox(index - 1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      focusBox(index + 1);
    }
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>, index: number) => {
    event.preventDefault();
    writeFrom(index, event.clipboardData.getData("text"));
  };

  return (
    <div
      ref={ref}
      role="group"
      dir="ltr"
      aria-label={ariaLabel}
      // No aria-invalid on the group: `group` does not support it. Each box
      // carries its own, which is where a screen reader looks.
      className={cx("flex items-center gap-2", className)}
    >
      {Array.from({ length }, (_, index) => {
        const filled = code[index] ?? "";
        const gapBefore = groupEvery !== undefined && index > 0 && index % groupEvery === 0;

        return (
          // min-w-0 on box and wrapper: in a column narrower than the boxes
          // (a phone, a padded card) they narrow together instead of
          // overflowing.
          <div key={index} className={cx("flex min-w-0 items-center", gapBefore && "ms-3")}>
            <input
              ref={(node) => {
                inputsRef.current[index] = node;
              }}
              id={`${groupId}-${index}`}
              // `text` with a numeric mode, not `number`: a number input brings
              // spinners, accepts e/- and empties its value on malformed input.
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              // Long enough to accept a full autofilled code in one box.
              maxLength={length}
              disabled={isDisabled}
              aria-label={`Digit ${index + 1} of ${length}`}
              aria-invalid={isInvalid || undefined}
              value={filled}
              onChange={(event) => writeFrom(index, event.target.value)}
              onKeyDown={(event) => onKeyDown(event, index)}
              onPaste={(event) => onPaste(event, index)}
              onFocus={(event) => event.target.select()}
              className={cx(
                "size-12 min-w-0 max-w-full rounded-2lg text-center font-mono text-title-3-medium tabular-nums",
                "bg-background-primary-default text-text-primary",
                "border border-border-button-default shadow-xs",
                "outline-none transition-[background-color,border-color,box-shadow] duration-150 ease",
                "hover:border-border-button-hover",
                "focus-visible:border-border-focus-ring focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                isInvalid &&
                  "border-border-error-default bg-background-tertiary-error text-foreground-icon-error hover:border-border-error-default",
                isDisabled &&
                  "cursor-not-allowed bg-background-primary-disabled text-text-tertiary shadow-none",
              )}
            />
          </div>
        );
      })}
    </div>
  );
}
