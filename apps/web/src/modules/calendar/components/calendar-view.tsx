"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  RiCalendarLine,
  RiDeleteBinLine,
  RiDownloadLine,
  RiExternalLinkLine,
  RiRefreshLine,
  RiUploadLine,
} from "@/lib/icons";

import { Calendar, type CalendarEvent, type CalendarEventTone } from "@workspace/ui/components/base/calendar/calendar";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { LinkButton } from "@workspace/ui/components/base/buttons/link-button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import {
  useComplianceCalendar,
  useEmployees,
  useLeaveApplications,
  useLeaveTypes,
  usePayrollRuns,
} from "@workspace/api-client/hooks";
import { buildIcs, downloadText, googleCalendarUrl, parseIcs } from "../calendar-sync";

const LOCAL_EVENTS_KEY = "hrms-calendar-local-events";
const EXTERNAL_EVENTS_KEY = "hrms-calendar-external-events";
const FEED_URLS_KEY = "hrms-calendar-feed-urls";
const LOCAL_SOURCE = "MyHRMS (this device)";

function loadStored<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function parseCalendarDate(value: string | Date): Date {
  if (value instanceof Date) return value;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date(value);
}

/** Feed URLs are password-equivalent, so they get session storage, not localStorage. */
function loadSessionFeedUrls(key: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    return [];
  }
}

function envFeedUrls(): string[] {
  return (process.env.NEXT_PUBLIC_CALENDAR_ICS_URLS ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
}

type ComplianceRow = {
  id: string;
  employee_id: string;
  name: string;
  expires_on: string;
  days_remaining: number | null;
  state: string;
};

const TONE_OPTIONS: { id: CalendarEventTone; label: string }[] = [
  { id: "blue", label: "Blue" },
  { id: "pink", label: "Pink" },
  { id: "purple", label: "Purple" },
  { id: "lime", label: "Lime" },
  { id: "emerald", label: "Emerald" },
];

function formatDay(day: Date): string {
  return new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(day);
}

function coversDay(event: CalendarEvent, day: Date): boolean {
  const start = parseCalendarDate(event.start);
  const end = parseCalendarDate(event.end ?? event.start);
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const target = startOf(day);
  return startOf(start) <= target && target <= startOf(end);
}

export function CalendarView() {
  const leaveTypes = useLeaveTypes();
  const employees = useEmployees({ page: 1, per_page: 100 });
  const applications = useLeaveApplications({ page: 1, per_page: 100 });
  const compliance = useComplianceCalendar();
  const payrollRuns = usePayrollRuns();

  const [month, setMonth] = useState(() => new Date());
  const [localEvents, setLocalEvents] = useState<CalendarEvent[]>(() => loadStored(LOCAL_EVENTS_KEY, []));
  const [externalEvents, setExternalEvents] = useState<CalendarEvent[]>(() => loadStored(EXTERNAL_EVENTS_KEY, []));
  const [storedFeedUrls, setStoredFeedUrls] = useState<string[]>(() => loadSessionFeedUrls(FEED_URLS_KEY));
  const [feedDraft, setFeedDraft] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [draftDay, setDraftDay] = useState<Date>(() => new Date());
  const [createOpen, setCreateOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    window.localStorage.setItem(LOCAL_EVENTS_KEY, JSON.stringify(localEvents));
  }, [localEvents]);
  useEffect(() => {
    window.localStorage.setItem(EXTERNAL_EVENTS_KEY, JSON.stringify(externalEvents));
  }, [externalEvents]);
  useEffect(() => {
    window.sessionStorage.setItem(FEED_URLS_KEY, JSON.stringify(storedFeedUrls));
  }, [storedFeedUrls]);

  const feedUrls = useMemo(() => [...new Set([...envFeedUrls(), ...storedFeedUrls])], [storedFeedUrls]);

  const events = useMemo<CalendarEvent[]>(() => {
    const typeName = new Map((leaveTypes.data?.data ?? []).map((t) => [t.id, t.name]));
    const employeeName = new Map(
      (employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`.trim()]),
    );

    const fromLeave: CalendarEvent[] = (applications.data?.data ?? [])
      .filter((row) => row.status === "approved" || row.status === "pending")
      .map((row) => ({
        id: `leave-${row.id}`,
        title: `${employeeName.get(row.employee_id) ?? "Leave"} — ${typeName.get(row.leave_type_id) ?? "Leave"}`,
        start: row.start_date,
        end: row.end_date,
        allDay: true,
        tone: row.status === "approved" ? "emerald" : "lime",
        description: `${row.status} · ${row.days} day(s)${row.reason ? ` · ${row.reason}` : ""}`,
        source: "Leave",
      }));

    const fromCompliance: CalendarEvent[] = ((compliance.data?.data ?? []) as unknown as ComplianceRow[]).map((row) => ({
      id: `compliance-${row.id}`,
      title: `Expires: ${row.name}`,
      start: row.expires_on,
      allDay: true,
      tone: "pink",
      description: `${employeeName.get(row.employee_id) ?? ""} · ${row.state.replaceAll("_", " ")}${row.days_remaining !== null ? ` · ${row.days_remaining} day(s) left` : ""}`,
      source: "Compliance",
    }));

    const fromPayroll: CalendarEvent[] = (payrollRuns.data?.data ?? []).flatMap((run) => {
      const when = run.finalized_at ?? run.approved_at ?? run.processed_at;
      if (!when) return [];
      const label = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(
        new Date(run.year, run.month - 1, 1),
      );
      return [
        {
          id: `payroll-${run.id}`,
          title: `Payroll ${label}`,
          start: when,
          allDay: true,
          tone: "blue" as CalendarEventTone,
          description: `Payroll run ${run.status}`,
          source: "Payroll",
        },
      ];
    });

    const merged = [...fromLeave, ...fromCompliance, ...fromPayroll, ...localEvents, ...externalEvents];
    return [...new Map(merged.map((event) => [event.id, event])).values()];
  }, [applications.data, compliance.data, employees.data, leaveTypes.data, localEvents, externalEvents, payrollRuns.data]);

  const sourceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.source ?? "Other", (counts.get(event.source ?? "Other") ?? 0) + 1);
    return [...counts.entries()];
  }, [events]);

  const syncFeeds = async () => {
    if (feedUrls.length === 0) return;
    setSyncing(true);
    const fetched: CalendarEvent[] = [];
    const failures: string[] = [];
    for (const url of feedUrls) {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(String(response.status));
        fetched.push(...parseIcs(await response.text(), "External calendar"));
      } catch {
        failures.push(url);
      }
    }
    setSyncing(false);
    if (fetched.length > 0) {
      setExternalEvents((prev) => [...fetched, ...prev.filter((e) => !fetched.some((f) => f.id === e.id))]);
      toast.success(`Synced ${fetched.length} event(s) from your external calendars.`);
    }
    if (failures.length > 0) {
      toast.error(
        `Could not fetch ${failures.length} feed(s). Some providers block browser requests. Use “Import .ics” instead.`,
      );
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    const parsed = parseIcs(await file.text(), "External calendar");
    if (parsed.length === 0) {
      toast.error("No events found in that .ics file.");
      return;
    }
    setExternalEvents((prev) => [...parsed, ...prev.filter((e) => !parsed.some((p) => p.id === e.id))]);
    toast.success(`Imported ${parsed.length} event(s).`);
  };

  const downloadMonth = () => {
    const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
    const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59);
    const inMonth = events.filter((event) => {
      const start = parseCalendarDate(event.start);
      const end = parseCalendarDate(event.end ?? event.start);
      return start <= monthEnd && end >= monthStart;
    });
    const stamp = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
    downloadText(`hrms-calendar-${stamp}.ics`, buildIcs(inMonth));
  };

  const deleteEvent = (event: CalendarEvent) => {
    setLocalEvents((prev) => prev.filter((e) => e.id !== event.id));
    setExternalEvents((prev) => prev.filter((e) => e.id !== event.id));
    setSelectedEvent(null);
    toast.success("Event removed from this device.");
  };

  const dayEvents = selectedDay ? events.filter((event) => coversDay(event, selectedDay)) : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Calendar"
        description="Leave, compliance deadlines and payroll milestones, merged with your external calendars."
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              aria-label="Import an .ics file"
              onChange={(change) => {
                void importFile(change.target.files?.[0]);
                change.target.value = "";
              }}
            />
            <Button variant="secondary" size="small" leadingIcon={RiUploadLine} onClick={() => fileInputRef.current?.click()}>
              Import .ics
            </Button>
            <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={downloadMonth}>
              Download month (.ics)
            </Button>
            {feedUrls.length > 0 && (
              <Button variant="secondary" size="small" leadingIcon={RiRefreshLine} disabled={syncing} onClick={() => void syncFeeds()}>
                {syncing ? "Syncing…" : "Sync feeds"}
              </Button>
            )}
          </>
        }
      />

      {(applications.isError || compliance.isError) && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">
          Some HRMS sources could not be loaded. Showing what is available. External and local events still work.
        </p>
      )}

      <Calendar
        events={events}
        month={month}
        onMonthChange={setMonth}
        onEventClick={setSelectedEvent}
        onDayClick={setSelectedDay}
        onNewEvent={() => {
          setDraftDay(new Date());
          setCreateOpen(true);
        }}
      />

      {sourceCounts.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Event sources">
          {sourceCounts.map(([source, count]) => (
            <li
              key={source}
              className="rounded-full border border-border-button-default bg-background-primary-default px-3 py-1 text-caption-1-medium text-text-secondary"
            >
              {source} · {count}
            </li>
          ))}
        </ul>
      )}

      <SectionCard
        title="External calendars (Google, Apple, Outlook)"
        description="Subscribe with an iCal (.ics) feed address. In Google Calendar: Settings → Integrate calendar → copy the “Secret address”. Treat it like a password. Anyone with it can read your calendar. If a provider blocks the browser fetch, export an .ics file from it and use “Import .ics” above."
      >
        <div className="flex flex-col gap-4 p-5 pt-4">
          <div className="flex flex-wrap items-end gap-3">
            <Input
              label="iCal feed URL"
              value={feedDraft}
              onChange={setFeedDraft}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              className="min-w-72 flex-1"
            />
            <Button
              variant="secondary"
              size="small"
              disabled={!feedDraft.trim()}
              onClick={() => {
                setStoredFeedUrls((prev) => [...prev, feedDraft.trim()]);
                setFeedDraft("");
              }}
            >
              Add feed
            </Button>
            <Button variant="primary" size="small" leadingIcon={RiRefreshLine} disabled={syncing || feedUrls.length === 0} onClick={() => void syncFeeds()}>
              {syncing ? "Syncing…" : "Sync now"}
            </Button>
          </div>
          {feedUrls.length === 0 ? (
            <EmptyState
              icon={RiCalendarLine}
              title="No feeds yet"
              body="Add an iCal address above, or import an .ics file. Events you create on this device stay in this browser."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {feedUrls.map((url) => (
                <li key={url} className="flex items-center justify-between gap-3 rounded-xl border border-separator-border px-3 py-2">
                  <span className="min-w-0 truncate text-body-2-regular text-text-primary" dir="ltr">
                    {url}
                  </span>
                  <Button
                    variant="danger"
                    size="xs"
                    onClick={() => setStoredFeedUrls((prev) => prev.filter((u) => u !== url))}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </SectionCard>

      <DrawerTrigger isOpen={selectedDay !== null} onOpenChange={(open) => !open && setSelectedDay(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Events on selected day">
          <DrawerHeader title={selectedDay ? formatDay(selectedDay) : ""} description="Everything scheduled on this day." />
          <DrawerBody className="flex flex-col gap-2 py-2">
            {dayEvents.length === 0 ? (
              <p className="text-body-2-regular text-text-secondary">Nothing scheduled. Add an event for this day below.</p>
            ) : (
              dayEvents.map((event) => (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => {
                    setSelectedDay(null);
                    setSelectedEvent(event);
                  }}
                  className="rounded-xl border border-separator-border px-3 py-2 text-start outline-none hover:bg-background-secondary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <span className="block truncate text-body-2-medium text-text-primary">{event.title}</span>
                  <span className="text-caption-1-regular text-text-tertiary">{event.source ?? "Calendar"}</span>
                </button>
              ))
            )}
          </DrawerBody>
          <DrawerFooter>
            <Button
              variant="primary"
              size="small"
              onClick={() => {
                setDraftDay(selectedDay ?? new Date());
                setSelectedDay(null);
                setCreateOpen(true);
              }}
            >
              Add event this day
            </Button>
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      <DrawerTrigger isOpen={selectedEvent !== null} onOpenChange={(open) => !open && setSelectedEvent(null)}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Event details">
          <DrawerHeader
            title={selectedEvent?.title ?? ""}
            description={
              selectedEvent
                ? `${formatDay(new Date(selectedEvent.start))}${selectedEvent.source ? ` · ${selectedEvent.source}` : ""}`
                : ""
            }
          />
          <DrawerBody className="flex flex-col gap-3 py-2">
            {selectedEvent?.description && <p className="text-body-regular text-text-secondary">{selectedEvent.description}</p>}
            <p className="text-body-2-regular text-text-tertiary">
              {selectedEvent?.allDay ? "All day" : "Timed event"} · Add it to Google Calendar or download it as an .ics file.
            </p>
          </DrawerBody>
          <DrawerFooter>
            {selectedEvent && (
              <>
                {selectedEvent.source === LOCAL_SOURCE || selectedEvent.id.startsWith("ics-") ? (
                  <Button variant="danger" size="small" leadingIcon={RiDeleteBinLine} onClick={() => deleteEvent(selectedEvent)}>
                    Remove
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="small"
                  leadingIcon={RiDownloadLine}
                  onClick={() => downloadText(`${selectedEvent.id}.ics`, buildIcs([selectedEvent]))}
                >
                  Download .ics
                </Button>
                <LinkButton
                  variant="primary"
                  size="small"
                  href={googleCalendarUrl(selectedEvent)}
                  target="_blank"
                  rel="noreferrer"
                  leadingIcon={RiExternalLinkLine}
                >
                  Add to Google Calendar
                </LinkButton>
              </>
            )}
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      <CreateEventModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        initialDay={draftDay}
        onCreate={(event) => {
          setLocalEvents((prev) => [event, ...prev]);
          setCreateOpen(false);
          toast.success("Event added. It is stored on this device. Export it to .ics or Google Calendar to share it.");
        }}
      />
    </div>
  );
}

function CreateEventModal({
  open,
  onOpenChange,
  initialDay,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDay: Date;
  onCreate: (event: CalendarEvent) => void;
}) {
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [tone, setTone] = useState<CalendarEventTone>("blue");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (!open) return;
    const pad = (n: number) => String(n).padStart(2, "0");
    setTitle("");
    setTime("");
    setTone("blue");
    setDescription("");
    setDate(`${initialDay.getFullYear()}-${pad(initialDay.getMonth() + 1)}-${pad(initialDay.getDate())}`);
  }, [open, initialDay]);

  const save = () => {
    if (!title.trim() || !date) return;
    onCreate({
      id: `local-${crypto.randomUUID()}`,
      title: title.trim(),
      start: time ? `${date}T${time}:00` : date,
      allDay: !time,
      tone,
      description: description.trim() || undefined,
      source: LOCAL_SOURCE,
    });
  };

  return (
    <DrawerTrigger isOpen={open} onOpenChange={onOpenChange}>
      <span className="hidden" aria-hidden />
      <Drawer placement="end" size="md" aria-label="New event">
        <DrawerHeader title="New event" description="Saved on this device. Share it via Google Calendar or .ics export." />
        <DrawerBody className="flex flex-col gap-4 py-2">
          <Input label="Title" value={title} onChange={setTitle} placeholder="e.g. Team lunch" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Date" type="date" value={date} onChange={setDate} />
            <Input label="Time (optional)" type="time" value={time} onChange={setTime} />
          </div>
          <Select label="Colour" selectedKey={tone} onSelectionChange={(key) => key && setTone(String(key) as CalendarEventTone)}>
            {TONE_OPTIONS.map((option) => (
              <SelectItem key={option.id} id={option.id} isDisabled={false}>
                {option.label}
              </SelectItem>
            ))}
          </Select>
          <Textarea label="Description (optional)" rows={3} value={description} onChange={setDescription} />
        </DrawerBody>
        <DrawerFooter>
          <Button variant="primary" disabled={!title.trim() || !date} leadingIcon={RiCalendarLine} onClick={save}>
            Add event
          </Button>
        </DrawerFooter>
      </Drawer>
    </DrawerTrigger>
  );
}
