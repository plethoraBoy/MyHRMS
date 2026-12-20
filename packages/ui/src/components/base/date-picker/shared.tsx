"use client";

import { useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Button as AriaButton,
  CalendarCell,
  CalendarGrid,
  CalendarGridBody,
  CalendarGridHeader,
  CalendarHeaderCell,
  CalendarStateContext,
  RangeCalendarStateContext,
  useLocale,
} from "react-aria-components";
import type { CalendarCellRenderProps } from "react-aria-components";
import { CalendarDate, endOfWeek, getLocalTimeZone, isSameDay, startOfWeek } from "@internationalized/date";
import { InputBase } from "@workspace/ui/components/base/input/input";
import { cx } from "@workspace/ui/utils/cx";

/**
 * The pieces the date-picker family has in common: the month grid, the day
 * cell, the editable date chip, and the trigger/popover surfaces. `DatePicker`,
 * `DateRangePicker`, `DateCalendar`, `DateRangeCalendar` and `MeetingScheduler`
 * all compose these, so a change to the grid or the chip lands everywhere at
 * once.
 */

/** Direction-aware chevron used by the month header. */
function Chevron({ direction, className }: { direction: "start" | "end"; className?: string }) {
  const path = direction === "start" ? "M9.5 3.5 5 8l4.5 4.5" : "M6.5 3.5 11 8l-4.5 4.5";
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className={cx("rtl:rotate-180", className)}
      aria-hidden
    >
      <path d={path} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ChevronLeft16({ className }: { className?: string }) {
  return <Chevron direction="start" className={className} />;
}

export function ChevronRight16({ className }: { className?: string }) {
  return <Chevron direction="end" className={className} />;
}

/** Short, locale-aware label for a committed date on a trigger button. */
export function formatTriggerDate(date: CalendarDate, locale?: string) {
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric" }).format(
    date.toDate(getLocalTimeZone()),
  );
}

/** The chip's fixed, unambiguous day/month/year form. */
export function formatChipDate(date: CalendarDate) {
  const day = String(date.day).padStart(2, "0");
  const month = String(date.month).padStart(2, "0");
  return `${day}/${month}/${date.year}`;
}

/**
 * Reads the chip's "DD/MM/YYYY" text back into a date. Out-of-range day and
 * month numbers are rejected outright; impossible combinations inside a valid
 * month (31 February) are clamped by CalendarDate itself.
 */
export function parseChipDate(text: string): CalendarDate | null {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new CalendarDate(year, month, day);
}

/**
 * One day in the month grid. Range calendars paint a connecting band behind
 * the row and pill-shaped edges at its ends; a single-date calendar only ever
 * paints the pill. The band bridges the 12px gutter between cells so a range
 * reads as one continuous strip, and stops at the first/last column of a week
 * where there is no neighbour to bridge to.
 */
export function DayCell(props: CalendarCellRenderProps & { isRange: boolean; showToday?: boolean }) {
  const { locale } = useLocale();
  const {
    date,
    formattedDate,
    isSelected,
    isSelectionStart,
    isSelectionEnd,
    isHovered,
    isFocusVisible,
    isDisabled,
    isUnavailable,
    isToday,
    isOutsideMonth,
    isRange,
    showToday = false,
  } = props;

  // Days from the neighbouring month only keep the grid's shape; the month
  // panel hides their content entirely.
  if (isOutsideMonth) {
    return <div className="size-8" aria-hidden />;
  }

  const startsWeek = isSameDay(date, startOfWeek(date, locale));
  const endsWeek = isSameDay(date, endOfWeek(date, locale));

  // A plain Calendar never reports selection start/end, so treat its single
  // selected day as both ends of a one-day range.
  const isSingleDay = isRange ? isSelectionStart && isSelectionEnd : isSelected;
  const isEdge = isRange ? isSelectionStart || isSelectionEnd : isSelected;

  const bridgeStart = isRange && isSelected && !isSelectionStart && !startsWeek;
  const bridgeEnd = isRange && isSelected && !isSelectionEnd && !endsWeek;

  return (
    <div className="relative size-8">
      {/* Connecting band: always mounted, only its opacity changes, so range
          updates animate instead of popping in and out. */}
      <span
        aria-hidden
        className={cx(
          "absolute inset-y-0 bg-date-range-background transition-[opacity,border-radius] duration-100 ease-out",
          isSelectionStart ? "start-1/2" : bridgeStart ? "-start-1.5" : "start-0",
          isSelectionEnd ? "end-1/2" : bridgeEnd ? "-end-1.5" : "end-0",
          !isSelectionStart && startsWeek && "rounded-s-lg",
          !isSelectionEnd && endsWeek && "rounded-e-lg",
          isSelected && !isSingleDay ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        className={cx(
          "relative flex size-8 items-center justify-center rounded-lg outline-none transition-colors duration-100 ease-out",
          !isSelected && isHovered && "bg-background-secondary-hover",
          isFocusVisible && "ring-2 ring-inset ring-border-focus-ring",
        )}
      >
        {/* Selection edge: a full pill on a lone day, half-rounded at the
            ends of a range. */}
        <span
          aria-hidden
          className={cx(
            "absolute inset-0 bg-date-range-edge-background transition-[opacity,border-radius] duration-100 ease-out",
            isSingleDay && "rounded-lg",
            isSelectionStart && !isSingleDay && "rounded-s-lg",
            isSelectionEnd && !isSingleDay && "rounded-e-lg",
            isEdge ? "opacity-100" : "opacity-0",
          )}
        />
        <span
          className={cx(
            "relative text-body-medium text-text-primary",
            (isDisabled || isUnavailable) && "text-text-tertiary",
            isUnavailable && "line-through",
          )}
        >
          {formattedDate}
        </span>
        {showToday && isToday ? (
          <span
            aria-hidden
            className={cx(
              "absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full",
              isEdge ? "bg-text-primary" : "bg-accent-500",
            )}
          />
        ) : null}
      </div>
    </div>
  );
}

function MonthNavButton({ slot, children }: { slot: "previous" | "next"; children: ReactNode }) {
  return (
    <AriaButton
      slot={slot}
      className="flex size-6 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary outline-none transition-colors duration-150 hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </AriaButton>
  );
}

/**
 * Two-letter weekday headings only work for Latin scripts; in other scripts
 * slicing the short name can leave just an article. Those locales get the
 * narrow names instead.
 */
function usesLatinWeekdays(locale: string) {
  const sample = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(new Date(2024, 0, 7));
  return /^\p{Script=Latin}/u.test(sample);
}

/**
 * A single month of the grid plus its title and navigation. Works inside a
 * Calendar or a RangeCalendar: `offset` selects which month of the visible
 * range this panel renders, and the surrounding context supplies the state.
 */
export function MonthPanel({
  offset,
  showPrev,
  showNext,
  bare = false,
  hideHeader = false,
  showToday = false,
}: {
  offset: number;
  showPrev?: boolean;
  showNext?: boolean;
  /** Drop the panel's card chrome so it can sit inside a caller-styled surface. */
  bare?: boolean;
  /** Drop the title/nav row when the caller renders its own month header. */
  hideHeader?: boolean;
  /** Mark today with a dot under the date. */
  showToday?: boolean;
}) {
  const { locale } = useLocale();
  const rangeState = useContext(RangeCalendarStateContext);
  const singleState = useContext(CalendarStateContext);
  const state = rangeState ?? singleState;
  const isRange = rangeState != null;

  const month = state ? state.visibleRange.start.add({ months: offset }) : null;
  const title = month
    ? new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month.toDate(getLocalTimeZone()))
    : "";
  const latinWeekdays = usesLatinWeekdays(locale);

  return (
    <div className={cx("shrink-0", !bare && "rounded-2xl bg-background-primary-default p-4 shadow-xs")}>
      <div className="flex flex-col gap-4">
        {!hideHeader && (
          <div className="flex items-center justify-between gap-2">
            {showPrev ? (
              <MonthNavButton slot="previous">
                <ChevronLeft16 />
              </MonthNavButton>
            ) : (
              <span aria-hidden className="size-6" />
            )}
            <span className="flex-1 text-center text-body-medium text-text-primary">{title}</span>
            {showNext ? (
              <MonthNavButton slot="next">
                <ChevronRight16 />
              </MonthNavButton>
            ) : (
              <span aria-hidden className="size-6" />
            )}
          </div>
        )}
        <CalendarGrid
          offset={{ months: offset }}
          weekdayStyle={latinWeekdays ? "short" : "narrow"}
          className="-m-3 self-start border-separate border-spacing-3 outline-none"
        >
          <CalendarGridHeader>
            {(day) => (
              <CalendarHeaderCell className="h-6 w-8 pb-0 text-center text-body-medium text-text-secondary">
                {latinWeekdays ? day.slice(0, 2) : day}
              </CalendarHeaderCell>
            )}
          </CalendarGridHeader>
          <CalendarGridBody>
            {(date) => (
              <CalendarCell date={date} className="p-0 outline-none">
                {(cellProps) => <DayCell {...cellProps} isRange={isRange} showToday={showToday} />}
              </CalendarCell>
            )}
          </CalendarGridBody>
        </CalendarGrid>
      </div>
    </div>
  );
}

/**
 * The editable "DD/MM/YYYY" chip. While typing it keeps a local draft so the
 * value doesn't reformat mid-keystroke; blur or Enter commits it, and text
 * that doesn't parse falls back to the last valid date. Escape restores it
 * without committing.
 */
export function DateChipInput({
  date,
  label,
  onCommit,
}: {
  date: CalendarDate;
  label: string;
  onCommit: (date: CalendarDate) => void;
}) {
  const formatted = formatChipDate(date);
  const [draft, setDraft] = useState(formatted);

  useEffect(() => {
    setDraft(formatted);
  }, [formatted]);

  const commitDraft = () => {
    const parsed = parseChipDate(draft);
    if (parsed) {
      onCommit(parsed);
    } else {
      setDraft(formatted);
    }
  };

  return (
    <InputBase
      dir="ltr"
      inputMode="numeric"
      aria-label={label}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commitDraft}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setDraft(formatted);
      }}
      className="text-left text-body-medium tabular-nums"
      fieldClassName="w-[104px] rounded-2lg px-2 py-2 shadow-xs"
    />
  );
}

/** Trigger chrome shared by every picker in the family. */
export const triggerButtonClassName = cx(
  "inline-flex shrink-0 cursor-pointer items-center gap-0.5 rounded-2lg border border-border-button-default bg-background-primary-default p-2 shadow-xs outline-none",
  "transition-[background-color,border-color,box-shadow] duration-150 ease",
  "hover:border-border-button-hover hover:bg-background-primary-hover",
  "focus-visible:ring-2 focus-visible:ring-border-focus-ring focus-visible:ring-offset-2",
  "disabled:cursor-not-allowed disabled:border-border-button-default disabled:bg-background-primary-disabled disabled:text-text-tertiary disabled:shadow-none",
);

/** Floating calendar surface shared by the pickers. */
export const popoverClassName = cx(
  "z-110 origin-top rounded-3xl bg-background-secondary-default shadow-dropdown outline-none",
  "transition duration-150 ease-out",
  "data-[entering]:scale-95 data-[entering]:opacity-0 data-[entering]:blur-[2px]",
  "data-[exiting]:scale-95 data-[exiting]:opacity-0 data-[exiting]:blur-[2px]",
);
