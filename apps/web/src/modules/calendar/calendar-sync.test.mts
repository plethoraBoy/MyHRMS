import assert from "node:assert/strict";
import { test } from "node:test";

import { buildIcs, googleCalendarUrl, parseIcs } from "./calendar-sync.ts";

test("parseIcs reads timed and all-day events from a Google-style feed", () => {
  const feed = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT",
    "UID:abc@google.com",
    "DTSTART:20260820T093000Z",
    "DTEND:20260820T100000Z",
    "SUMMARY:Stand-up\\, weekly",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "UID:def@google.com",
    "DTSTART;VALUE=DATE:20260811",
    "DTEND;VALUE=DATE:20260813",
    "SUMMARY:Holidays",
    "END:VEVENT",
    "BEGIN:VEVENT",
    "SUMMARY:No start is skipped",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  const events = parseIcs(feed, "Google Calendar");
  assert.equal(events.length, 2);

  assert.equal(events[0].title, "Stand-up, weekly");
  assert.equal(events[0].allDay, false);
  assert.equal(events[0].source, "Google Calendar");

  assert.equal(events[1].title, "Holidays");
  assert.equal(events[1].allDay, true);
  // All-day values stay wall-clock date strings, safe in every timezone.
  assert.equal(events[1].start, "2026-08-11");
  assert.equal(events[1].end, "2026-08-12");
  assert.match(buildIcs([events[1]]), /DTSTART;VALUE=DATE:20260811\r\nDTEND;VALUE=DATE:20260813/);
});

test("buildIcs emits exclusive DTEND for all-day events and round-trips", () => {
  const ics = buildIcs([
    { id: "1", title: "Payday", start: "2026-08-01", allDay: true, tone: "lime" },
    { id: "2", title: "Gym", start: "2026-08-05T07:00:00Z", end: "2026-08-05T08:00:00Z" },
  ]);

  assert.match(ics, /DTSTART;VALUE=DATE:20260801\r\nDTEND;VALUE=DATE:20260802/);
  assert.match(ics, /DTSTART:20260805T070000Z/);

  const roundTripped = parseIcs(ics, "MyHRMS");
  assert.equal(roundTripped.length, 2);
  assert.equal(roundTripped[0].title, "Payday");
  // Single-day all-day event: no separate end (component defaults end to start).
  assert.equal(roundTripped[0].allDay, true);
  assert.equal(roundTripped[1].title, "Gym");
});

test("googleCalendarUrl builds a TEMPLATE link with UTC dates", () => {
  const url = googleCalendarUrl({
    id: "1",
    title: "Team lunch",
    start: "2026-08-20T13:00:00Z",
    end: "2026-08-20T14:00:00Z",
    description: "Bring dessert",
  });
  assert.match(url, /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.match(url, /text=Team\+lunch/);
  assert.match(url, /dates=20260820T130000Z%2F20260820T140000Z/);
  assert.match(url, /details=Bring\+dessert/);
});
