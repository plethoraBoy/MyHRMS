import type { CalendarEvent } from "@workspace/ui/components/base/calendar/calendar";

/**
 * External-calendar glue for the HRMS calendar page. No OAuth here (that needs
 * a backend Google client + token storage): instead we speak iCalendar, which
 * Google, Apple and Outlook all publish as a subscribable ICS feed
 * (Google: Settings → Integrate calendar → "Secret address"), plus a
 * one-click "Add to Google Calendar" template link per event.
 * RRULE recurrence is not expanded — recurring events land on their first
 * occurrence only.
 */

const pad = (n: number) => String(n).padStart(2, "0");

function toDate(value: string | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  // All-day dates are wall-clock days, not UTC instants.
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    const local = new Date(y, m - 1, d);
    return Number.isNaN(local.getTime()) ? null : local;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dateOnlyString(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function icsDateTime(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function icsDate(date: Date): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

function unescapeIcs(text: string): string {
  return text
    .replace(/\\n/g, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

/** Serialize events (e.g. one month) to an .ics file Google/Apple/Outlook import. */
export function buildIcs(events: CalendarEvent[], calendarName = "MyHRMS calendar"): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", `X-WR-CALNAME:${escapeIcs(calendarName)}`, "PRODID:-//MyHRMS//Calendar//EN"];
  for (const event of events) {
    const start = toDate(event.start);
    if (!start) continue;
    const end = toDate(event.end ?? event.start) ?? start;
    lines.push("BEGIN:VEVENT", `UID:${event.id}@myhrms`, `SUMMARY:${escapeIcs(event.title)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeIcs(event.description)}`);
    if (event.allDay) {
      // All-day DTEND is exclusive in iCalendar.
      const exclusiveEnd = new Date(end);
      exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
      lines.push(`DTSTART;VALUE=DATE:${icsDate(start)}`, `DTEND;VALUE=DATE:${icsDate(exclusiveEnd)}`);
    } else {
      const effectiveEnd = end.getTime() > start.getTime() ? end : new Date(start.getTime() + 60 * 60 * 1000);
      lines.push(`DTSTART:${icsDateTime(start)}`, `DTEND:${icsDateTime(effectiveEnd)}`);
    }
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

function parseIcsDateTime(raw: string): { date: Date; allDay: boolean } | null {
  const value = raw.trim();
  const dateOnly = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return { date: new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])), allDay: true };
  }
  const dateTime = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?/);
  if (!dateTime) return null;
  const [, y, mo, d, h, mi, s, z] = dateTime;
  // Floating times (no Z, optional TZID param we ignore) are read as local time.
  const date = z
    ? new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0)))
    : new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  return { date, allDay: false };
}

function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
}

/** Parse a Google/Apple/Outlook .ics feed or export. Bad events are skipped. */
export function parseIcs(text: string, source: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  let current: Record<string, string> | null = null;

  const flush = () => {
    if (!current?.SUMMARY) return;
    const start = current.DTSTART ? parseIcsDateTime(current.DTSTART) : null;
    if (!start) return;
    let end: Date | undefined;
    let allDay = start.allDay;
    if (current.DTEND) {
      const parsedEnd = parseIcsDateTime(current.DTEND);
      if (parsedEnd) {
        end = parsedEnd.date;
        allDay = allDay || parsedEnd.allDay;
        // Convert iCalendar's exclusive all-day DTEND back to our inclusive end.
        if (parsedEnd.allDay) end = new Date(end.getTime() - 24 * 60 * 60 * 1000);
      }
    }
    // All-day dates stay wall-clock days; ISO would shift them west of UTC.
    events.push({
      id: current.UID ? `ics-${current.UID}` : `ics-${events.length}-${dateOnlyString(start.date)}`,
      title: unescapeIcs(current.SUMMARY),
      start: start.allDay ? dateOnlyString(start.date) : start.date.toISOString(),
      end: end && end > start.date ? (allDay ? dateOnlyString(end) : end.toISOString()) : undefined,
      allDay,
      tone: "purple",
      description: current.DESCRIPTION ? unescapeIcs(current.DESCRIPTION) : undefined,
      source,
    });
  };

  for (const line of unfoldIcs(text)) {
    if (line === "BEGIN:VEVENT") current = {};
    else if (line === "END:VEVENT") {
      flush();
      current = null;
    } else if (current) {
      const separator = line.indexOf(":");
      if (separator === -1) continue;
      const name = line.slice(0, separator).split(";")[0].trim().toUpperCase();
      current[name] = line.slice(separator + 1);
    }
  }
  return events;
}

/** Google Calendar "create event" deep link for a single event. */
export function googleCalendarUrl(event: CalendarEvent): string {
  const start = toDate(event.start);
  if (!start) return "https://calendar.google.com/calendar/render?action=TEMPLATE";
  const endDate = toDate(event.end ?? event.start) ?? start;
  const params = new URLSearchParams({ action: "TEMPLATE", text: event.title });
  if (event.allDay) {
    const exclusiveEnd = new Date(endDate);
    exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
    params.set("dates", `${icsDate(start)}/${icsDate(exclusiveEnd)}`);
  } else {
    const effectiveEnd = endDate.getTime() > start.getTime() ? endDate : new Date(start.getTime() + 60 * 60 * 1000);
    params.set("dates", `${icsDateTime(start)}/${icsDateTime(effectiveEnd)}`);
  }
  if (event.description) params.set("details", event.description);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Browser-only: trigger a download of `text` (used for .ics export). */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/calendar;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
