"use client";

import { useMemo, useState } from "react";
import { RiAddLine, RiArrowLeftSLine, RiArrowRightSLine } from "@remixicon/react";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { IconButton } from "@workspace/ui/components/base/buttons/icon-button";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { cx } from "@workspace/ui/utils/cx";

/**
 * BoardUI calendar template (https://www.boardui.com/templates/calendar):
 * a full-bleed month grid of white day cards on a tinted panel, tinted event
 * chips pinned to the bottom of each day, "+N more" overflow, and a header
 * with the month title, a prev/next pill, and a primary "New event" button.
 *
 * Data-agnostic: pass `events` from anywhere (API, ICS feed, local state).
 * `start`/`end` accept ISO strings or Dates; `end` is the inclusive last
 * day (a missing `end` means the event is on `start` only). Multi-day and
 * multi-week events are expanded onto every day they cover. Chips and days
 * are real buttons, so the grid is keyboard navigable out of the box.
 *
 *   <Calendar events={events} onEventClick={open} onDayClick={pickDay} onNewEvent={create} />
 */

export type CalendarEventTone = "blue" | "pink" | "purple" | "lime" | "emerald";

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO date/datetime or Date. */
  start: string | Date;
  /** Inclusive last day; defaults to `start`. */
  end?: string | Date;
  allDay?: boolean;
  tone?: CalendarEventTone;
  description?: string;
  /** Where the event came from, e.g. "Leave", "Google Calendar". */
  source?: string;
  href?: string;
}

const TONE_CLASSES: Record<CalendarEventTone, { chip: string; time: string }> = {
  blue: { chip: "bg-calendar-event-blue-background text-calendar-event-blue-title", time: "text-calendar-event-blue-time" },
  pink: { chip: "bg-calendar-event-pink-background text-calendar-event-pink-title", time: "text-calendar-event-pink-time" },
  purple: { chip: "bg-calendar-event-purple-background text-calendar-event-purple-title", time: "text-calendar-event-purple-time" },
  lime: { chip: "bg-calendar-event-lime-background text-calendar-event-lime-title", time: "text-calendar-event-lime-time" },
  emerald: { chip: "bg-calendar-event-emerald-background text-calendar-event-emerald-title", time: "text-calendar-event-emerald-time" },
};

export interface CalendarProps {
  events: CalendarEvent[];
  /** Controlled month. Uncontrolled when omitted (see `defaultMonth`). */
  month?: Date;
  defaultMonth?: Date;
  onMonthChange?: (month: Date) => void;
  onEventClick?: (event: CalendarEvent) => void;
  onDayClick?: (day: Date) => void;
  /** Renders the primary "+ New event" header button when provided. */
  onNewEvent?: () => void;
  newEventLabel?: string;
  /** BCP 47 locale for month/weekday/time names. Defaults to the UI locale. */
  locale?: string;
  /** 0 = Sunday (default, matches the template), 1 = Monday. */
  weekStartsOn?: 0 | 1;
  /** Chips per day before the "+N more" overflow line. Default 3. */
  maxEventsPerDay?: number;
  className?: string;
  "aria-label"?: string;
}

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function addDays(value: Date, days: number): Date {
  const next = new Date(value);
  next.setDate(next.getDate() + days);
  return next;
}

function dayKey(value: Date): string {
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${value.getFullYear()}-${month}-${day}`;
}

function toDate(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  // Date-only strings are wall-clock days; `new Date("YYYY-MM-DD")` is UTC
  // midnight and lands on the previous day west of UTC.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    const local = new Date(y, m - 1, d);
    return Number.isNaN(local.getTime()) ? null : local;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Expand every event onto the days it covers (inclusive), capped at a year. */
function eventsByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const byDay = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const start = toDate(event.start);
    if (!start) continue;
    const end = toDate(event.end ?? event.start) ?? start;
    let day = startOfDay(start);
    const last = startOfDay(end) < day ? day : startOfDay(end);
    for (let i = 0; i < 366 && day <= last; i += 1) {
      const key = dayKey(day);
      const list = byDay.get(key);
      if (list) list.push(event);
      else byDay.set(key, [event]);
      day = addDays(day, 1);
    }
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => {
      const byTime = (toDate(a.start)?.getTime() ?? 0) - (toDate(b.start)?.getTime() ?? 0);
      return byTime !== 0 ? byTime : a.title.localeCompare(b.title);
    });
  }
  return byDay;
}

export function Calendar({
  events,
  month: controlledMonth,
  defaultMonth,
  onMonthChange,
  onEventClick,
  onDayClick,
  onNewEvent,
  newEventLabel = "New event",
  locale,
  weekStartsOn = 0,
  maxEventsPerDay = 3,
  className,
  "aria-label": ariaLabel = "Calendar",
}: CalendarProps) {
  const direction = useDirection();
  const [uncontrolledMonth, setUncontrolledMonth] = useState(() => startOfDay(defaultMonth ?? new Date()));
  const month = controlledMonth ? startOfDay(controlledMonth) : uncontrolledMonth;

  const byDay = useMemo(() => eventsByDay(events), [events]);

  const monthTitle = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month),
    [locale, month],
  );
  const timeFormat = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hour12: false }),
    [locale],
  );
  const weekdayLabels = useMemo(() => {
    // 2024-01-07 is a Sunday; walk one week from the configured first day.
    const base = new Date(2024, 0, 7 + weekStartsOn);
    const format = new Intl.DateTimeFormat(locale, { weekday: "short" });
    return Array.from({ length: 7 }, (_, i) => format.format(addDays(base, i)));
  }, [locale, weekStartsOn]);

  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const leadDays = (firstOfMonth.getDay() - weekStartsOn + 7) % 7;
  const gridStart = addDays(firstOfMonth, -leadDays);
  const days = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const todayKey = dayKey(new Date());

  const goToMonth = (next: Date) => {
    if (!controlledMonth) setUncontrolledMonth(startOfDay(next));
    onMonthChange?.(startOfDay(next));
  };
  const stepMonth = (delta: number) => goToMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  const prevIcon = direction === "rtl" ? RiArrowRightSLine : RiArrowLeftSLine;
  const nextIcon = direction === "rtl" ? RiArrowLeftSLine : RiArrowRightSLine;

  return (
    <section aria-label={ariaLabel} className={cx("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-title-2-medium text-text-primary">{monthTitle}</h2>
        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-xl border border-border-button-default bg-background-primary-default p-0.5">
            <IconButton
              size="small"
              icon={prevIcon}
              aria-label={`Previous month (${monthTitle})`}
              onClick={() => stepMonth(-1)}
            />
            <span className="min-w-36 px-1 text-center text-body-2-medium text-text-primary" aria-live="polite">
              {monthTitle}
            </span>
            <IconButton
              size="small"
              icon={nextIcon}
              aria-label={`Next month (${monthTitle})`}
              onClick={() => stepMonth(1)}
            />
          </div>
          {onNewEvent && (
            <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={onNewEvent}>
              {newEventLabel}
            </Button>
          )}
        </div>
      </div>

      <div className="overflow-x-auto rounded-3xl border border-border-button-default bg-background-secondary-default p-2">
        <div className="min-w-[44rem]">
          <div className="grid grid-cols-7 gap-1.5 px-0.5 pb-1.5" aria-hidden="true">
            {weekdayLabels.map((label, i) => (
              <span key={`${label}-${i}`} className="text-center text-caption-1-medium text-text-tertiary">
                {label}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {days.map((day) => {
              const key = dayKey(day);
              const inMonth = day.getMonth() === month.getMonth();
              const isToday = key === todayKey;
              const dayEvents = byDay.get(key) ?? [];
              const visible = dayEvents.slice(0, maxEventsPerDay);
              const hiddenCount = dayEvents.length - visible.length;
              const dayLabel = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long" }).format(day);

              return (
                <div
                  key={key}
                  className={cx(
                    "flex min-h-24 flex-col gap-1 rounded-xl p-1.5 sm:min-h-28",
                    inMonth ? "bg-background-primary-default" : "bg-background-tertiary-default",
                    isToday && "ring-2 ring-accent-500",
                  )}
                  onClick={onDayClick ? () => onDayClick(new Date(day)) : undefined}
                >
                  <button
                    type="button"
                    aria-label={isToday ? `${dayLabel} (today)` : dayLabel}
                    disabled={!onDayClick}
                    onClick={(click) => {
                      click.stopPropagation();
                      onDayClick?.(new Date(day));
                    }}
                    className={cx(
                      "self-start rounded-md px-1 py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      onDayClick && "cursor-pointer",
                      inMonth ? "text-body-2-medium text-text-primary" : "text-body-2-regular text-text-tertiary",
                      isToday && "font-semibold text-accent-700",
                    )}
                  >
                    {day.getDate()}
                  </button>

                  <div className="mt-auto flex flex-col gap-1">
                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        aria-label={`${hiddenCount} more events on ${dayLabel}`}
                        onClick={(click) => {
                          click.stopPropagation();
                          onDayClick?.(new Date(day));
                        }}
                        className="self-start rounded-md px-1 text-caption-1-medium text-text-tertiary outline-none hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        +{hiddenCount} more
                      </button>
                    )}
                    {visible.map((event) => {
                      const tone = TONE_CLASSES[event.tone ?? "blue"];
                      const start = toDate(event.start);
                      const showTime = !event.allDay && start && startOfDay(start).getTime() === startOfDay(day).getTime();
                      return (
                        <button
                          key={event.id}
                          type="button"
                          title={event.title}
                          aria-label={`${event.title}${showTime ? ` at ${timeFormat.format(start)}` : ""}`}
                          onClick={(click) => {
                            click.stopPropagation();
                            onEventClick?.(event);
                          }}
                          className={cx(
                            "flex w-full items-center justify-between gap-1 rounded-md px-1.5 py-0.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                            tone.chip,
                          )}
                        >
                          <span className="min-w-0 truncate text-caption-1-semibold">{event.title}</span>
                          {showTime && (
                            <span className={cx("shrink-0 text-caption-2-regular", tone.time)} dir="ltr">
                              {timeFormat.format(start)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
