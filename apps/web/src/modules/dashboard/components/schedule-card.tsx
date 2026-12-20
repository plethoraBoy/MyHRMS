"use client";

import { useState } from "react";

import { RiArrowLeftLine, RiArrowRightLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { cx } from "@workspace/ui/utils/cx";
import type { Holiday, LeaveApplication } from "@workspace/shared/types";

const LEAVE_TONE: Record<string, StatusTone> = {
  approved: "success",
  rejected: "danger",
  pending: "warning",
  cancelled: "neutral",
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const pad = (value: number) => String(value).padStart(2, "0");
const isoDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Monday of the week `offset` weeks from today. */
function weekStart(offset: number): Date {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  const sinceMonday = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - sinceMonday + offset * 7);
  return date;
}

interface ScheduleEntry {
  id: string;
  title: string;
  subtitle: string;
  badge: string;
  tone: StatusTone;
  from: string;
  to: string;
}

/**
 * Week strip plus everything scheduled in it: leave planned by the team and
 * tenant holidays. Entries come from lists the page already loads.
 */
export function ScheduleCard({
  applications,
  holidays = [],
  employeeNameById,
}: {
  applications: LeaveApplication[];
  holidays?: Holiday[];
  employeeNameById: Map<string, string>;
}) {
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const start = weekStart(weekOffset);
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
  const weekFrom = isoDate(days[0]);
  const weekTo = isoDate(days[6]);
  const todayIso = isoDate(new Date());
  const monthLabel = start.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const entries: ScheduleEntry[] = [
    ...holidays.map((holiday) => ({
      id: `holiday-${holiday.id}`,
      title: holiday.name,
      subtitle: "Holiday · all day",
      badge: "holiday",
      tone: "info" as StatusTone,
      from: holiday.holiday_date,
      to: holiday.holiday_date,
    })),
    ...applications.map((item) => ({
      id: `leave-${item.id}`,
      title: employeeNameById.get(item.employee_id) ?? "Employee",
      subtitle: `${item.start_date} → ${item.end_date} · ${Number(item.days)} ${Number(item.days) === 1 ? "day" : "days"}`,
      badge: item.status,
      tone: LEAVE_TONE[item.status] ?? ("neutral" as StatusTone),
      from: item.start_date,
      to: item.end_date,
    })),
  ]
    .filter(
      (entry) =>
        entry.from <= weekTo &&
        entry.to >= weekFrom &&
        (!selectedDay || (entry.from <= selectedDay && entry.to >= selectedDay)),
    )
    .sort((a, b) => a.from.localeCompare(b.from));

  const shiftWeek = (delta: number) => {
    setWeekOffset((current) => current + delta);
    setSelectedDay(null);
  };

  return (
    <SectionCard title="Schedule" description="Leave and holidays this week.">
      <div className="flex flex-col gap-4 p-5">
        <div className="rounded-2xl bg-background-secondary-default p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-body-2-medium text-text-primary">{monthLabel}</p>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiArrowLeftLine}
                aria-label="Previous week"
                onClick={() => shiftWeek(-1)}
              />
              <Button
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={RiArrowRightLine}
                aria-label="Next week"
                onClick={() => shiftWeek(1)}
              />
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center">
            {days.map((day, index) => {
              const iso = isoDate(day);
              const isToday = iso === todayIso;
              const isSelected = iso === selectedDay;
              return (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
                  onClick={() => setSelectedDay(isSelected ? null : iso)}
                  className="flex flex-col items-center gap-1 rounded-lg py-1 outline-none hover:bg-background-tertiary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <span className="text-caption-2-regular text-text-tertiary">{WEEKDAYS[index]}</span>
                  <span
                    className={cx(
                      "flex size-7 items-center justify-center rounded-full text-caption-1-medium transition-colors",
                      isToday
                        ? "bg-text-primary text-background-primary-default"
                        : isSelected
                          ? "bg-background-tertiary-hover text-text-primary"
                          : "text-text-secondary",
                    )}
                  >
                    {day.getDate()}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {entries.length === 0 ? (
          <p className="text-caption-1-regular text-text-tertiary">
            Nothing scheduled this week. Use the arrows to check another week.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex items-start gap-2.5 rounded-xl border border-separator-border px-3 py-2"
              >
                <span
                  aria-hidden
                  className={cx(
                    "mt-1.5 size-2 shrink-0 rounded-full",
                    entry.badge === "holiday" ? "bg-foreground-icon-secondary" : "bg-accent-500",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body-2-medium text-text-primary">{entry.title}</p>
                  <p className="truncate text-caption-1-regular text-text-tertiary">{entry.subtitle}</p>
                </div>
                <StatusBadge tone={entry.tone}>
                  {entry.badge === "holiday"
                    ? "Holiday"
                    : entry.badge.replace(/^./, (char) => char.toUpperCase())}
                </StatusBadge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}
