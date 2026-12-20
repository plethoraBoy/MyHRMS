"use client";

import type { ComponentType, ReactNode } from "react";
import { Button as AriaButton, NumberField as AriaNumberField } from "react-aria-components";
import type { NumberFieldProps as AriaNumberFieldProps } from "react-aria-components";
import { RiAddLine, RiSubtractLine } from "@remixicon/react";
import { HintText } from "@workspace/ui/components/base/input/hint-text";
import { InputBase } from "@workspace/ui/components/base/input/input";
import type { InputSize } from "@workspace/ui/components/base/input/input";
import { Label } from "@workspace/ui/components/base/input/label";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A number typed or stepped: seats, a price, a percentage, a weight.
 *
 *   <NumberField label="Seats" defaultValue={5} minValue={1} maxValue={50} />
 *   <NumberField label="Price" defaultValue={49} formatOptions={{ style: "currency", currency: "USD" }} />
 *
 * Input's field with minus/plus steppers at its end. React Aria formats and
 * parses the value for the locale, clamps it to min/max on blur, disables the
 * steppers at either limit, and supports arrows, Home/End, wheel-while-focused
 * and press-and-hold repeat.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export interface NumberFieldProps extends Omit<AriaNumberFieldProps, "className" | "children"> {
  label?: ReactNode;
  hint?: ReactNode;
  tooltip?: boolean | string;
  placeholder?: string;
  /** 36px (default) or 32px. */
  size?: InputSize;
  leadingIcon?: IconComponent;
  /** Hide the steppers; the keys still step the value. */
  hideSteppers?: boolean;
  className?: string;
  fieldClassName?: string;
}

const stepperClass = [
  "flex shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary outline-none",
  "transition-colors duration-150 ease-out hover:bg-background-tertiary-hover hover:text-text-primary",
  "data-[pressed]:bg-background-tertiary-hover data-[focus-visible]:ring-2 data-[focus-visible]:ring-border-focus-ring",
  "data-[disabled]:cursor-not-allowed data-[disabled]:text-input-disabled-text data-[disabled]:hover:bg-transparent",
].join(" ");

export function NumberField({
  label,
  hint,
  tooltip,
  placeholder,
  size = "medium",
  leadingIcon,
  hideSteppers = false,
  "aria-label": ariaLabel,
  className,
  fieldClassName,
  ...props
}: NumberFieldProps) {
  const stepper = cx(stepperClass, size === "small" ? "size-5" : "size-6");

  return (
    <AriaNumberField
      {...props}
      aria-label={ariaLabel ?? (!label ? placeholder : undefined)}
      className={cx("group flex w-full flex-col items-start gap-1", className)}
    >
      {({ isInvalid }) => (
        <>
          {label ? (
            <Label isRequired={props.isRequired} isInvalid={isInvalid} tooltip={tooltip}>
              {label}
            </Label>
          ) : null}
          <InputBase
            size={size}
            placeholder={placeholder}
            leadingIcon={leadingIcon}
            fieldClassName={fieldClassName}
            className="tabular-nums"
            trailingAddon={
              hideSteppers ? undefined : (
                <span className="-my-1 -me-1 flex shrink-0 items-center gap-0.5">
                  <AriaButton slot="decrement" className={stepper}>
                    <RiSubtractLine aria-hidden className="size-4" />
                  </AriaButton>
                  <AriaButton slot="increment" className={stepper}>
                    <RiAddLine aria-hidden className="size-4" />
                  </AriaButton>
                </span>
              )
            }
          />
          {hint ? <HintText isInvalid={isInvalid}>{hint}</HintText> : null}
        </>
      )}
    </AriaNumberField>
  );
}
