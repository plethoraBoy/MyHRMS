"use client";

import type { ReactNode, Ref } from "react";
import { RiInformationFill } from "@remixicon/react";
import { Label as AriaLabel } from "react-aria-components";
import type { LabelProps as AriaLabelProps } from "react-aria-components";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Field label. Wraps React Aria's Label so the enclosing TextField wires
 * `htmlFor` / `aria-labelledby` automatically.
 *
 * The required marker is decorative (`aria-hidden`): the field itself already
 * exposes `aria-required`. The info glyph is a static affordance today; pass
 * `tooltip` with a string once a tooltip is wired to it.
 */
export interface LabelProps extends AriaLabelProps {
  children: ReactNode;
  isRequired?: boolean;
  isInvalid?: boolean;
  tooltip?: boolean | string;
  ref?: Ref<HTMLLabelElement>;
}

export function Label({
  isRequired = false,
  isInvalid: _isInvalid,
  tooltip,
  className,
  children,
  ...props
}: LabelProps) {
  void _isInvalid;
  return (
    <AriaLabel
      data-label="true"
      {...props}
      className={cx(
        "flex cursor-default items-center gap-0.5 text-body-medium text-text-primary",
        className,
      )}
    >
      {children}
      {isRequired && (
        <span aria-hidden="true" className="text-body-medium text-text-error-primary">
          *
        </span>
      )}
      {tooltip && (
        <RiInformationFill
          className="size-4 shrink-0 text-foreground-icon-quaternary"
          aria-hidden
        />
      )}
    </AriaLabel>
  );
}
