"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { Calendar, Dialog, Popover, useLocale } from "react-aria-components";
import type { CalendarDate } from "@internationalized/date";
import { RiCalendarLine } from "@remixicon/react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import {
  DateChipInput,
  MonthPanel,
  formatTriggerDate,
  popoverClassName,
  triggerButtonClassName,
} from "@workspace/ui/components/base/date-picker/shared";
import { useTemplateCopy } from "@workspace/ui/components/foundations/template-copy/template-copy";
import { cx } from "@workspace/ui/utils/cx";
import { useDismissOnOutsidePress } from "@workspace/ui/utils/use-dismiss-on-outside-press";

/**
 * Single-date picker: a trigger button opens a one-month popover with an
 * editable date chip and Cancel/Apply.
 *
 * The popover can also be anchored to someone else's element through
 * `triggerRef`, with `isOpen`/`onOpenChange` taking over the open state. In
 * that mode DatePicker renders no trigger of its own.
 */

export interface DatePickerProps {
  value?: CalendarDate | null;
  defaultValue?: CalendarDate | null;
  onChange?: (value: CalendarDate | null) => void;
  /** The earliest and latest day that can be picked. Days outside the
   *  range are disabled, and Apply stays off for one typed into the chip. */
  minValue?: CalendarDate;
  maxValue?: CalendarDate;
  isDisabled?: boolean;
  className?: string;
  "aria-label"?: string;
  /** Anchor the popover to an external element instead of DatePicker's own
   *  trigger button (which is hidden when this is provided). Pair with
   *  `isOpen`/`onOpenChange` for full external control. */
  triggerRef?: RefObject<HTMLElement | null>;
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
}

const noop = () => {};

export function DatePicker({
  value,
  defaultValue = null,
  onChange,
  minValue,
  maxValue,
  isDisabled,
  className,
  "aria-label": ariaLabel = "Date",
  triggerRef: externalTriggerRef,
  isOpen: controlledIsOpen,
  onOpenChange: controlledOnOpenChange,
}: DatePickerProps) {
  const localize = useTemplateCopy();
  const { locale } = useLocale();
  const ownTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = externalTriggerRef ?? ownTriggerRef;
  const hasExternalTrigger = externalTriggerRef !== undefined;
  const popoverRef = useRef<HTMLElement>(null);

  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = hasExternalTrigger ? (controlledIsOpen ?? false) : internalOpen;
  const setIsOpen = hasExternalTrigger ? (controlledOnOpenChange ?? noop) : setInternalOpen;

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<CalendarDate | null>(defaultValue);
  const committedValue = isControlled ? (value ?? null) : internalValue;

  const [pendingValue, setPendingValue] = useState<CalendarDate | null>(committedValue);

  // The Calendar's visible month lives in its own state for as long as it is
  // mounted, and the popover keeps its content mounted between opens for the
  // exit animation. Remounting on each open is what makes it show the month of
  // the current value again - important when an external trigger changes the
  // value while the popover is closed.
  const [calendarInstance, setCalendarInstance] = useState(0);

  useEffect(() => {
    if (!isOpen) return;
    setPendingValue(committedValue);
    setCalendarInstance((instance) => instance + 1);
    // Only the closed -> open transition should resync, not every value edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const isOutOfRange =
    pendingValue !== null &&
    ((minValue !== undefined && pendingValue.compare(minValue) < 0) ||
      (maxValue !== undefined && pendingValue.compare(maxValue) > 0));

  const apply = (next: CalendarDate | null) => {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
    setIsOpen(false);
  };

  useDismissOnOutsidePress(isOpen, () => setIsOpen(false), [triggerRef, popoverRef]);

  return localize(
    <>
      {!hasExternalTrigger && (
        <button
          ref={ownTriggerRef}
          type="button"
          disabled={isDisabled}
          aria-label={ariaLabel}
          onClick={() => setIsOpen(!isOpen)}
          className={cx(triggerButtonClassName, className)}
        >
          <RiCalendarLine className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
          <span className="whitespace-nowrap px-1 text-body-medium text-text-primary">
            {committedValue ? formatTriggerDate(committedValue, locale) : "Select date"}
          </span>
        </button>
      )}
      <Popover
        ref={popoverRef}
        triggerRef={triggerRef}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        offset={4}
        placement="bottom end"
        className={cx(popoverClassName, "w-auto")}
      >
        <Dialog aria-label={ariaLabel} className="outline-none">
          <Calendar
            key={calendarInstance}
            aria-label={ariaLabel}
            value={pendingValue}
            onChange={setPendingValue}
            minValue={minValue}
            maxValue={maxValue}
          >
            <div className="flex flex-col gap-3 p-2">
              <MonthPanel offset={0} showPrev showNext />
              <div className="flex items-center justify-between gap-3 px-2">
                <div>
                  <AnimatePresence>
                    {pendingValue && (
                      <motion.div
                        key="date-summary"
                        initial={{ opacity: 0, y: -12 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -12 }}
                        transition={{ duration: 0.25, ease: [0.34, 1.2, 0.64, 1] }}
                      >
                        <DateChipInput date={pendingValue} label="Date" onCommit={setPendingValue} />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <div className="flex items-center gap-2.5 sm:shrink-0">
                  <Button
                    variant="secondary"
                    className="flex-1 sm:flex-none"
                    onClick={() => {
                      setPendingValue(committedValue);
                      setIsOpen(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button className="flex-1 sm:flex-none" onClick={() => apply(pendingValue)} disabled={!pendingValue || isOutOfRange}>
                    Apply
                  </Button>
                </div>
              </div>
            </div>
          </Calendar>
        </Dialog>
      </Popover>
    </>,
  );
}
