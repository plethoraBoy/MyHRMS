"use client";

import type { ReactNode, Ref } from "react";
import { Text as AriaText } from "react-aria-components";
import type { TextProps as AriaTextProps } from "react-aria-components";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Caption below a field. Wraps React Aria's Text so the parent TextField wires
 * `aria-describedby` (description slot) or `aria-errormessage` (error slot).
 * One class recipe serves both hint and error copy.
 */
export interface HintTextProps extends AriaTextProps {
  children: ReactNode;
  isInvalid?: boolean;
  ref?: Ref<HTMLElement>;
}

export function hintTextClassName(isInvalid: boolean, className?: string) {
  return cx(
    "pt-px text-caption-1-medium text-text-secondary",
    isInvalid && "text-text-error-primary",
    className,
  );
}

export function HintText({ isInvalid = false, className, ...props }: HintTextProps) {
  return (
    <AriaText
      slot={isInvalid ? "errorMessage" : "description"}
      {...props}
      className={hintTextClassName(isInvalid, className)}
    />
  );
}
