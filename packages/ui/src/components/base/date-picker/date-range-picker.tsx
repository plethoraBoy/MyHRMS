"use client";

import { useMemo, useState } from "react";
import { RangeCalendar, useLocale } from "react-aria-components";
import {
  CalendarDate,
  endOfMonth,
  endOfYear,
  getLocalTimeZone,
  isSameDay,
  startOfMonth,
  startOfYear,
  today,
} from "@internationalized/date";
import { RiCalendarLine } from "@remixicon/react";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Popover, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import {
  DateChipInput,
  MonthPanel,
  formatTriggerDate,
  popoverClassName,
  triggerButtonClassName,
} from "@workspace/ui/components/base/date-picker/shared";
import { useTemplateCopy } from "@workspace/ui/components/foundations/template-copy/template-copy";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Range picker with a shortcut rail, two adjacent months and a footer that
 * summarizes the pending range. Nothing is committed until Apply; Cancel (or
 * dismissing the popover) drops the pending edits and returns to the value the
 * caller already has.
 */

export interface DateRangeValue {
  start: CalendarDate;
  end: CalendarDate;
}

export interface DateRangePickerProps {
  value?: DateRangeValue | null;
  defaultValue?: DateRangeValue | null;
  onChange?: (value: DateRangeValue | null) => void;
  isDisabled?: boolean;
  className?: string;
  /** Extra classes for the portalled calendar, such as a locale-specific font. */
  popoverClassName?: string;
  "aria-label"?: string;
  /** Trigger text shown when no range is committed yet. Default "Select date range". */
  placeholder?: string;
}

const DAY_MS = 86_400_000;

/** Inclusive day count, so a single-day range reads as 1. */
function countDays(value: DateRangeValue) {
  const zone = getLocalTimeZone();
  const span = value.end.toDate(zone).getTime() - value.start.toDate(zone).getTime();
  return Math.round(span / DAY_MS) + 1;
}

function useShortcutRanges() {
  return useMemo(() => {
    const now = today(getLocalTimeZone());
    const previousMonth = now.subtract({ months: 1 });
    const previousYear = now.subtract({ years: 1 });
    return [
      { label: "Today", range: { start: now, end: now } },
      { label: "Yesterday", range: { start: now.subtract({ days: 1 }), end: now.subtract({ days: 1 }) } },
      { label: "Last week", range: { start: now.subtract({ days: 7 }), end: now.subtract({ days: 1 }) } },
      { label: "This month", range: { start: startOfMonth(now), end: endOfMonth(now) } },
      { label: "Last month", range: { start: startOfMonth(previousMonth), end: endOfMonth(previousMonth) } },
      { label: "This year", range: { start: startOfYear(now), end: endOfYear(now) } },
      { label: "Last year", range: { start: startOfYear(previousYear), end: endOfYear(previousYear) } },
      { label: "All time", range: { start: now.subtract({ years: 10 }), end: now } },
    ];
  }, []);
}

function matchesRange(value: DateRangeValue | null, range: DateRangeValue) {
  return !!value && isSameDay(value.start, range.start) && isSameDay(value.end, range.end);
}

function ShortcutRail({
  value,
  onSelect,
}: {
  value: DateRangeValue | null;
  onSelect: (range: DateRangeValue) => void;
}) {
  const localize = useTemplateCopy();
  const shortcuts = useShortcutRanges();

  return localize(
    <div className="flex w-full shrink-0 flex-row flex-wrap gap-1.5 md:w-[118px] md:flex-col">
      {shortcuts.map((shortcut) => (
        <button
          key={shortcut.label}
          type="button"
          onClick={() => onSelect(shortcut.range)}
          className={cx(
            "w-full cursor-pointer rounded-2lg px-2 py-1.5 text-start text-body-medium text-text-primary transition-colors duration-150 ease",
            matchesRange(value, shortcut.range)
              ? "bg-background-tertiary-default"
              : "hover:bg-background-secondary-hover",
          )}
        >
          {shortcut.label}
        </button>
      ))}
    </div>,
  );
}

function RangeFooter({
  value,
  onChange,
  onCancel,
  onApply,
}: {
  value: DateRangeValue | null;
  onChange: (value: DateRangeValue) => void;
  onCancel: () => void;
  onApply: () => void;
}) {
  const localize = useTemplateCopy();
  const dayCount = value ? countDays(value) : 0;

  return localize(
    <div className="flex items-center justify-between pt-3 pe-4">
      <div className="flex items-center gap-2.5">
        <AnimatePresence>
          {value && (
            <motion.div
              key="range-summary"
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.25, ease: [0.34, 1.2, 0.64, 1] }}
              className="flex items-center gap-2.5"
            >
              <div className="flex items-center gap-[5px]">
                <DateChipInput
                  date={value.start}
                  label="Start date"
                  onCommit={(start) =>
                    onChange({ start, end: start.compare(value.end) > 0 ? start : value.end })
                  }
                />
                <span className="text-body-medium text-text-secondary">-</span>
                <DateChipInput
                  date={value.end}
                  label="End date"
                  onCommit={(end) =>
                    onChange({ start: end.compare(value.start) < 0 ? end : value.start, end })
                  }
                />
              </div>
              <span className="rounded-xl bg-background-tertiary-default px-2 py-2 text-body-medium text-text-secondary">
                {`${dayCount} day${dayCount === 1 ? "" : "s"} selected`}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="flex items-center gap-2.5">
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button onClick={onApply} disabled={!value}>
          Apply
        </Button>
      </div>
    </div>,
  );
}

export function DateRangePicker({
  value,
  defaultValue = null,
  onChange,
  isDisabled,
  className,
  popoverClassName: calendarClassName,
  "aria-label": ariaLabel = "Date range",
  placeholder = "Select date range",
}: DateRangePickerProps) {
  const localize = useTemplateCopy();
  const { locale } = useLocale();
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<DateRangeValue | null>(defaultValue);
  const committedValue = isControlled ? (value ?? null) : internalValue;
  const [pendingValue, setPendingValue] = useState<DateRangeValue | null>(committedValue);

  const commit = (next: DateRangeValue | null) => {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
  };

  return localize(
    <PopoverTrigger
      onOpenChange={(open) => {
        // Start every session from the committed range, never a stale draft.
        if (open) setPendingValue(committedValue);
      }}
    >
      <button type="button" disabled={isDisabled} className={cx(triggerButtonClassName, className)}>
        <RiCalendarLine className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
        <span className="whitespace-nowrap px-1 text-body-medium text-text-primary">
          {committedValue
            ? `${formatTriggerDate(committedValue.start, locale)} - ${formatTriggerDate(committedValue.end, locale)}`
            : placeholder}
        </span>
      </button>
      <Popover
        aria-label={ariaLabel}
        placement="bottom end"
        offset={4}
        className={cx(popoverClassName, "w-auto", calendarClassName)}
        dialogClassName="overflow-x-auto p-0"
      >
        {({ close }) => (
          <RangeCalendar
            aria-label={ariaLabel}
            visibleDuration={{ months: 2 }}
            value={pendingValue}
            onChange={setPendingValue}
          >
            <div className="flex max-w-[calc(100vw-2rem)] flex-col gap-3 md:flex-row">
              <div className="px-4 pt-4 md:ps-4 md:pe-0">
                <ShortcutRail value={pendingValue} onSelect={setPendingValue} />
              </div>
              <div className="flex flex-col px-4 pb-3 md:ps-0 md:pt-2 md:pe-2">
                <div className="flex flex-col gap-2 overflow-x-auto md:flex-row">
                  <MonthPanel offset={0} showPrev />
                  <MonthPanel offset={1} showNext />
                </div>
                <RangeFooter
                  value={pendingValue}
                  onChange={setPendingValue}
                  onCancel={() => {
                    setPendingValue(committedValue);
                    close();
                  }}
                  onApply={() => {
                    commit(pendingValue);
                    close();
                  }}
                />
              </div>
            </div>
          </RangeCalendar>
        )}
      </Popover>
    </PopoverTrigger>,
  );
}
