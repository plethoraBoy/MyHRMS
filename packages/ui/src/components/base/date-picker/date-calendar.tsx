"use client";

import { Calendar as AriaCalendar, RangeCalendar as AriaRangeCalendar } from "react-aria-components";
import type {
  CalendarProps as AriaCalendarProps,
  DateValue,
  RangeCalendarProps as AriaRangeCalendarProps,
} from "react-aria-components";
import { MonthPanel } from "@workspace/ui/components/base/date-picker/shared";
import { cx } from "@workspace/ui/utils/cx";

/**
 * An inline calendar for a page rather than a popover - a booking day, a
 * deadline, a span of nights.
 *
 *   <DateCalendar aria-label="Delivery date" value={date} onChange={setDate} />
 *   <DateRangeCalendar aria-label="Stay" value={range} onChange={setRange} />
 *
 * The month grid is the same one the pickers use, including the selection
 * pill, the bridging range band, today's dot and struck-through unavailable
 * days. React Aria supplies the keyboard model: arrows move by day, Page
 * Up/Down by month (Shift for a year), Home/End jump to the month's edges and
 * Enter selects. Values are `@internationalized/date` dates.
 */

export interface DateCalendarProps<T extends DateValue>
  extends Omit<AriaCalendarProps<T>, "className" | "children" | "visibleDuration"> {
  /** Mark today with a dot. Default true. */
  showToday?: boolean;
  className?: string;
}

export function DateCalendar<T extends DateValue>({ showToday = true, className, ...props }: DateCalendarProps<T>) {
  return (
    <AriaCalendar {...props} className={cx("inline-flex outline-none", className)}>
      <MonthPanel offset={0} showPrev showNext showToday={showToday} />
    </AriaCalendar>
  );
}

export interface DateRangeCalendarProps<T extends DateValue>
  extends Omit<AriaRangeCalendarProps<T>, "className" | "children" | "visibleDuration"> {
  /** One month, or two side by side (default). They stack when the space is narrow. */
  visibleMonths?: 1 | 2;
  /** Mark today with a dot. Default true. */
  showToday?: boolean;
  className?: string;
}

export function DateRangeCalendar<T extends DateValue>({
  visibleMonths = 2,
  showToday = true,
  className,
  ...props
}: DateRangeCalendarProps<T>) {
  return (
    <AriaRangeCalendar
      {...props}
      visibleDuration={{ months: visibleMonths }}
      className={cx("inline-flex outline-none", className)}
    >
      <div className="flex flex-wrap justify-center gap-2">
        <MonthPanel offset={0} showPrev showToday={showToday} showNext={visibleMonths === 1} />
        {visibleMonths === 2 && <MonthPanel offset={1} showNext showToday={showToday} />}
      </div>
    </AriaRangeCalendar>
  );
}
