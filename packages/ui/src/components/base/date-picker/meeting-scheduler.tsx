"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Image from "next/image";
import { Calendar } from "react-aria-components";
import { CalendarDate, getLocalTimeZone, today } from "@internationalized/date";
import { RiCalendarLine, RiFlagLine, RiGlobalLine } from "@remixicon/react";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Popover, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import { ChevronDownSmall } from "@workspace/ui/components/foundations/icons/chevrons";
import {
  MonthPanel,
  popoverClassName,
  triggerButtonClassName,
} from "@workspace/ui/components/base/date-picker/shared";
import {
  ScrollFade,
  useScrollFade,
} from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Booking panel for a meeting: host and meeting summary on the left, a
 * one-month calendar in the middle, and timezone, hour format and time slots
 * on the right.
 *
 * The trigger is a plain button, so the panel is a controlled React Aria
 * popover anchored to it rather than a DialogTrigger. The value is committed
 * only by "Send meeting"; closing the panel keeps the previous value.
 */

export interface MeetingSchedulerHost {
  name: string;
  email: string;
  avatarInitial: string;
}

export interface MeetingSchedulerDetails {
  title: string;
  description?: string;
  durationMinutes: number;
  language?: string;
  conferencing?: string;
}

export interface MeetingSchedulerValue {
  date: CalendarDate;
  /** 24h "HH:mm", or `null` when a date is picked but no time slot yet. */
  time: string | null;
}

export interface MeetingSchedulerProps {
  host?: MeetingSchedulerHost;
  meeting?: MeetingSchedulerDetails;
  timezone?: string;
  value?: MeetingSchedulerValue | null;
  defaultValue?: MeetingSchedulerValue | null;
  onChange?: (value: MeetingSchedulerValue | null) => void;
  /** Render the panel open on mount. Default `false`. */
  defaultOpen?: boolean;
  className?: string;
  "aria-label"?: string;
  /** Trigger button text. Default "Schedule a meeting". */
  triggerLabel?: string;
}

const DEFAULT_HOST: MeetingSchedulerHost = {
  name: "Mertcan Esmergul",
  email: "hi@mertcan.works",
  avatarInitial: "M",
};

const DEFAULT_MEETING: MeetingSchedulerDetails = {
  title: "30 min intro meeting",
  description: "Let's discuss your design needs and how we can collaborate 🥳",
  durationMinutes: 30,
  language: "English",
  conferencing: "Google meet",
};

/** Half-hour slots from 09:00 through 18:30. */
const TIME_SLOTS = Array.from({ length: 20 }, (_, index) => {
  const minutes = 9 * 60 + index * 30;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
});

function formatTime(time: string, use24h: boolean) {
  if (use24h) return time;
  const [hour, minute] = time.split(":").map(Number);
  const period = hour >= 12 ? "PM" : "AM";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

function formatSelection(value: MeetingSchedulerValue) {
  const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(
    value.date.toDate(getLocalTimeZone()),
  );
  return { date, time: value.time ?? "Select a time" };
}

function DetailRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-[5px] text-body-medium text-text-primary">
      {icon}
      {children}
    </div>
  );
}

function Glyph({ icon: Icon }: { icon: typeof RiGlobalLine }) {
  return <Icon className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />;
}

function GoogleMeetMark() {
  return <Image src="/brand/google_meet.png" alt="" width={20} height={20} className="size-5 shrink-0" />;
}

function HourFormatToggle({ use24h, onChange }: { use24h: boolean; onChange: (use24h: boolean) => void }) {
  return (
    <div className="flex shrink-0 items-start gap-0.5 rounded-2lg">
      {(["12h", "24h"] as const).map((label, index) => {
        const selected = index === 1 ? use24h : !use24h;
        return (
          <button
            key={label}
            type="button"
            onClick={() => onChange(index === 1)}
            className={cx(
              "cursor-pointer rounded-md px-2.5 py-1 text-body-medium transition-colors duration-150 ease",
              selected
                ? "bg-background-primary-default text-text-primary shadow-2xs"
                : "text-text-secondary hover:text-text-primary",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

export function MeetingScheduler({
  host = DEFAULT_HOST,
  meeting = DEFAULT_MEETING,
  timezone = "Amsterdam",
  value,
  defaultValue = null,
  onChange,
  defaultOpen = false,
  className,
  "aria-label": ariaLabel = "Schedule meeting",
  triggerLabel = "Schedule a meeting",
}: MeetingSchedulerProps) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<MeetingSchedulerValue | null>(
    defaultValue ?? { date: today(getLocalTimeZone()), time: null },
  );
  const committedValue = isControlled ? value : internalValue;

  const [pendingValue, setPendingValue] = useState<MeetingSchedulerValue | null>(committedValue);
  const [use24h, setUse24h] = useState(true);
  const [isOpen, setIsOpen] = useState(false);
  const fade = useScrollFade();

  // Opening on mount would put the wide panel into the first paint; on narrow
  // viewports that can make the browser lay the page out at the panel's width
  // and zoom everything out. Open after mount, and only where it fits.
  useEffect(() => {
    if (!defaultOpen) return;
    if (window.matchMedia("(min-width: 640px)").matches) {
      setIsOpen(true);
    }
  }, [defaultOpen]);

  const commit = (next: MeetingSchedulerValue | null) => {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
    setIsOpen(false);
  };

  const selection = pendingValue ? formatSelection(pendingValue) : null;
  const dayChip = pendingValue
    ? {
        weekday: new Intl.DateTimeFormat(undefined, { weekday: "short" })
          .format(pendingValue.date.toDate(getLocalTimeZone()))
          .slice(0, 2),
        day: pendingValue.date.day,
      }
    : null;

  return (
    <PopoverTrigger
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (open) setPendingValue(committedValue);
        setIsOpen(open);
      }}
    >
      <button type="button" className={cx(triggerButtonClassName, className)}>
        <RiCalendarLine className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
        <span className="whitespace-nowrap px-1 text-body-medium text-text-primary">{triggerLabel}</span>
        <ChevronDownSmall
          className={cx(
            "size-4 shrink-0 text-text-secondary transition-transform duration-200 ease",
            isOpen && "rotate-180",
          )}
        />
      </button>
      <Popover
        aria-label={ariaLabel}
        placement="bottom end"
        offset={8}
        className={cx(popoverClassName, "w-auto")}
        dialogClassName="overflow-x-auto p-0"
      >
        <Calendar
          aria-label={ariaLabel}
          value={pendingValue?.date ?? null}
          onChange={(date) => setPendingValue((previous) => ({ date, time: previous?.time ?? null }))}
        >
          <div className="flex max-w-[calc(100vw-2rem)] flex-col gap-4 lg:h-[429px] lg:flex-row">
            <div className="flex w-full shrink-0 flex-col gap-4 px-4 pt-4 lg:w-[207px] lg:px-0 lg:ps-4">
              <div className="flex flex-col items-start gap-2">
                <Avatar size="md" color="blue" initials={host.avatarInitial} />
                <div className="flex flex-col text-body-medium">
                  <span className="text-text-primary">{host.name}</span>
                  <span className="text-text-secondary">{host.email}</span>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-title-3-medium text-text-primary">{meeting.title}</p>
                {meeting.description && (
                  <p className="text-body-2-medium text-text-secondary">{meeting.description}</p>
                )}
              </div>
              <div className="mt-auto flex flex-col gap-3">
                <DetailRow icon={<Glyph icon={RiGlobalLine} />}>{meeting.durationMinutes} minutes</DetailRow>
                {meeting.language && <DetailRow icon={<Glyph icon={RiFlagLine} />}>{meeting.language}</DetailRow>}
                {meeting.conferencing && (
                  <DetailRow icon={<GoogleMeetMark />}>{meeting.conferencing}</DetailRow>
                )}
              </div>
            </div>

            <div className="flex min-w-0 flex-col gap-3 px-4 pb-2 lg:px-0 lg:pt-2 lg:pb-3">
              <MonthPanel offset={0} showPrev showNext />
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-center gap-1.5 rounded-2lg border border-border-button-default bg-background-primary-default px-2 py-2 text-body-medium text-text-primary shadow-xs">
                  {selection && (
                    <>
                      <span>{selection.date}</span>
                      <span className="text-text-secondary">{selection.time}</span>
                    </>
                  )}
                </span>
                <Button onClick={() => commit(pendingValue)} disabled={!pendingValue?.time}>
                  Send meeting
                </Button>
              </div>
            </div>

            <div className="flex w-full shrink-0 flex-col gap-3 overflow-hidden px-4 pb-4 lg:h-full lg:w-[170px] lg:px-0 lg:pt-4 lg:pe-4">
              <button type="button" className="flex cursor-pointer items-center justify-between rounded-2lg outline-none">
                <span className="flex items-center gap-[5px] text-body-medium text-text-primary">
                  <RiGlobalLine className="size-5 shrink-0 text-foreground-icon-primary" aria-hidden />
                  {timezone}
                </span>
                <ChevronDownSmall className="size-4 shrink-0 text-text-secondary" />
              </button>

              <div className="flex items-center justify-between">
                {dayChip && (
                  <span className="inline-flex items-center gap-[3px] rounded-2lg bg-background-tertiary-default px-2 py-1 text-body-medium">
                    <span className="text-text-primary">{dayChip.weekday}</span>
                    <span className="text-text-secondary">{dayChip.day}</span>
                  </span>
                )}
                <HourFormatToggle use24h={use24h} onChange={setUse24h} />
              </div>

              <div className="relative min-h-0 flex-1">
                <div onScroll={fade.onScroll} className="flex h-full flex-col gap-2 overflow-y-auto pb-3">
                  {TIME_SLOTS.map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      onClick={() =>
                        setPendingValue((previous) => ({
                          date: previous?.date ?? today(getLocalTimeZone()),
                          time: slot,
                        }))
                      }
                      className={cx(
                        "w-full shrink-0 cursor-pointer rounded-2lg px-2 py-1.5 text-center text-body-medium text-text-primary transition-colors duration-150 ease",
                        pendingValue?.time === slot
                          ? "bg-background-tertiary-default"
                          : "hover:bg-background-secondary-hover",
                      )}
                    >
                      {formatTime(slot, use24h)}
                    </button>
                  ))}
                </div>
                <ScrollFade progress={fade.progress} surfaceClassName="from-background-secondary-default" />
              </div>
            </div>
          </div>
        </Calendar>
      </Popover>
    </PopoverTrigger>
  );
}
