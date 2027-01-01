"use client";

import type { ComponentType, ReactNode } from "react";
import {
  DateInput as AriaDateInput,
  DateSegment as AriaDateSegment,
  TimeField as AriaTimeField,
} from "react-aria-components";
import type { TimeFieldProps as AriaTimeFieldProps, TimeValue } from "react-aria-components";
import { RiTimeLine } from "@remixicon/react";
import { HintText } from "@workspace/ui/components/base/input/hint-text";
import { inputFieldClassName } from "@workspace/ui/components/base/input/input";
import type { InputSize } from "@workspace/ui/components/base/input/input";
import { Label } from "@workspace/ui/components/base/input/label";
import { cx } from "@workspace/ui/utils/cx";

/**
 * A time of day typed segment by segment: a meeting start, an opening hour,
 * a reminder.
 *
 *   <TimeField label="Starts at" defaultValue={new Time(9, 30)} />
 *   <TimeField label="Alarm" hourCycle={24} granularity="second" />
 *
 * Input's shell with a clock icon. React Aria follows the locale's segment
 * order and hour cycle, moves between segments as they fill, steps the focused
 * segment with Up/Down, and marks out-of-range values invalid. The focused
 * segment fills with the accent colour. Values are `Time` objects from
 * @internationalized/date.
 */

type IconComponent = ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export interface TimeFieldProps<T extends TimeValue> extends Omit<AriaTimeFieldProps<T>, "className" | "children"> {
  label?: ReactNode;
  hint?: ReactNode;
  tooltip?: boolean | string;
  /** 36px (default) or 32px. */
  size?: InputSize;
  /** The clock by default; `null` hides it. */
  icon?: IconComponent | null;
  className?: string;
  fieldClassName?: string;
}

const segmentClass = [
  "rounded-md px-0.5 text-body-regular text-text-primary tabular-nums caret-transparent outline-none",
  "transition-colors duration-100 ease-out",
  "data-[placeholder]:text-text-placeholder",
  "data-[type=literal]:px-0 data-[type=literal]:text-text-tertiary",
  "data-[focused]:bg-accent-500 data-[focused]:text-text-on-accent",
  "data-[disabled]:text-input-disabled-text",
].join(" ");

export function TimeField<T extends TimeValue>({
  label,
  hint,
  tooltip,
  size = "medium",
  icon: Icon = RiTimeLine,
  className,
  fieldClassName,
  ...props
}: TimeFieldProps<T>) {
  return (
    <AriaTimeField {...props} className={cx("group flex w-full flex-col items-start gap-1", className)}>
      {({ isInvalid }) => (
        <>
          {label ? (
            <Label isRequired={props.isRequired} isInvalid={isInvalid} tooltip={tooltip}>
              {label}
            </Label>
          ) : null}
          <div className="relative w-full">
            <AriaDateInput
              className={(state) =>
                cx(
                  inputFieldClassName(state, size),
                  // Inline, not flex: React Aria wraps digits in bidi isolates
                  // that only order inline content, so RTL times keep reading
                  // 9:00 rather than 00:9. The segments carry the text style
                  // so the shell keeps its 36px line box.
                  "peer block cursor-text whitespace-nowrap text-body-regular",
                  // Line the first segment up with Input's text.
                  Icon ? "ps-[34px]" : "ps-3",
                  fieldClassName,
                )
              }
            >
              {(segment) => <AriaDateSegment segment={segment} className={segmentClass} />}
            </AriaDateInput>
            {Icon ? (
              <Icon
                aria-hidden
                className={cx(
                  "pointer-events-none absolute start-2 top-1/2 size-5 -translate-y-1/2 text-foreground-icon-tertiary",
                  "peer-data-[invalid]:text-foreground-icon-error peer-data-[disabled]:text-input-disabled-foreground",
                )}
              />
            ) : null}
          </div>
          {hint ? <HintText isInvalid={isInvalid}>{hint}</HintText> : null}
        </>
      )}
    </AriaTimeField>
  );
}
