/**
 * Customer Journeys - hardcoded recreation of the CRM reference design.
 *
 * Layout, palette and copy are hardcoded to match the reference:
 *   - light canvas (#EDEEF0), white cards, near-black ink (#10141A)
 *   - brand accents: lavender-blue #B3A2DB and coral red #CE6969
 *   - top nav (Relationship / Opportunities / Leads / Calendar / Cases / Reports / Quotes)
 *   - left icon rail, avatar strip with count badges
 *   - case flow board: Case Allocation -> Issue Identification -> Technical Resolution -> New Tasks
 *   - Suggested Knowledge table and Support Ticket Journey gauges
 */

import { ListCard, ListRow } from "@workspace/ui/components/patterns/list-card";

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------
const INK = "#10141A";
const BLUE = "#B3A2DB";
const RED = "#CE6969";

// ---------------------------------------------------------------------------
// Icons (inline, stroke-based)
// ---------------------------------------------------------------------------
type IconProps = { className?: string };

function Ico({ className, children, filled }: IconProps & { children: React.ReactNode; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const Layers = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M12 3 3 8l9 5 9-5-9-5Z" />
    <path d="m3 12 9 5 9-5" />
    <path d="m3 16 9 5 9-5" />
  </Ico>
);
const Search = ({ className }: IconProps) => (
  <Ico className={className}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Ico>
);
const Mail = ({ className }: IconProps) => (
  <Ico className={className}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="m3 7 9 6 9-6" />
  </Ico>
);
const Bell = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </Ico>
);
const ChevronLeft = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="m15 6-6 6 6 6" />
  </Ico>
);
const Share = ({ className }: IconProps) => (
  <Ico className={className}>
    <circle cx="6" cy="12" r="2.5" />
    <circle cx="18" cy="6" r="2.5" />
    <circle cx="18" cy="18" r="2.5" />
    <path d="m8.2 10.8 7.6-3.6M8.2 13.2l7.6 3.6" />
  </Ico>
);
const Upload = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5" />
    <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
  </Ico>
);
const Star = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="m12 3 2.7 5.9 6.3.7-4.7 4.3 1.3 6.1-5.6-3.2L6.4 20l1.3-6.1L3 9.6l6.3-.7L12 3Z" />
  </Ico>
);
const Plus = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M12 5v14M5 12h14" />
  </Ico>
);
const Phone = ({ className }: IconProps) => (
  <Ico className={className}>
    <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
    <path d="M11 18.5h2" />
  </Ico>
);
const Database = ({ className }: IconProps) => (
  <Ico className={className}>
    <ellipse cx="12" cy="6" rx="7" ry="3" />
    <path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6" />
    <path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" />
  </Ico>
);
const Calendar = ({ className }: IconProps) => (
  <Ico className={className}>
    <rect x="4" y="5" width="16" height="16" rx="2.5" />
    <path d="M8 3v4M16 3v4M4 10h16" />
  </Ico>
);
const Send = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="m21 3-9.5 9.5M21 3l-6.5 18-3-8.5L3 9.5 21 3Z" />
  </Ico>
);
const Alert = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M10.3 4 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4M12 17h.01" />
  </Ico>
);
const Moon = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />
  </Ico>
);
const Sun = ({ className }: IconProps) => (
  <Ico className={className}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Ico>
);
const Check = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="m5 13 4 4 10-10" />
  </Ico>
);
const DoubleCheck = ({ className }: IconProps) => (
  <Ico className={className}>
    <path d="m2 13 4 4 9-9" />
    <path d="m12 14 3 3 7-7" />
  </Ico>
);
const Dots = ({ className }: IconProps) => (
  <Ico className={className} filled>
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </Ico>
);
const ArrowCurve = ({ className }: IconProps) => (
  <svg viewBox="0 0 40 60" fill="none" className={className} aria-hidden="true">
    <path d="M38 55 C 10 50, 4 30, 26 12" stroke={INK} strokeWidth="1.5" strokeLinecap="round" />
    <path d="M20 10 l 7 2 -4 6" stroke={INK} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </svg>
);

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------
const NAV_ITEMS = ["Relationship", "Opportunities", "Leads", "Calendar", "Cases", "Reports", "Quotes"];

const AVATARS: Array<{ src: string; badge?: number; tone?: "blue" | "red" }> = [
  { src: "/avatars/michael-ekstrom.webp", badge: 2, tone: "blue" },
  { src: "/avatars/livia-saris.webp", badge: 3, tone: "blue" },
  { src: "/avatars/kianna-vaccaro.webp", badge: 2, tone: "red" },
  { src: "/avatars/maria-lubin.webp", badge: 1, tone: "red" },
  { src: "/avatars/john-clarkson.webp" },
  { src: "/avatars/ann-press.webp", badge: 1, tone: "red" },
  { src: "/avatars/aspen-lubin.webp" },
  { src: "/avatars/jaydon-aminoff.webp" },
];

type FlowRow =
  | { kind: "task"; avatar: string; title: string; check?: "single" | "double"; calendar?: boolean; more?: boolean }
  | { kind: "plus"; title: string };

const FLOW_COLUMNS: Array<{ label: string; rows: FlowRow[] }> = [
  {
    label: "Case Allocation",
    rows: [
      { kind: "task", avatar: "/avatars/michael-ekstrom.webp", title: "Allocate Case to User!", check: "single", calendar: true },
      { kind: "task", avatar: "/avatars/john-clarkson.webp", title: "Acknowledge Case receipt to customer", check: "single", calendar: true },
    ],
  },
  {
    label: "Issue Identification",
    rows: [
      { kind: "task", avatar: "/avatars/livia-saris.webp", title: "Identify Issue Category", check: "double", calendar: true },
      { kind: "task", avatar: "/avatars/kianna-vaccaro.webp", title: "Identify Issue Severity", check: "double", calendar: true },
      { kind: "task", avatar: "/avatars/maria-lubin.webp", title: "Identify Issue Impact", check: "double", calendar: true },
      { kind: "task", avatar: "/avatars/aspen-lubin.webp", title: "Allocate to Resolution Team", more: true },
      { kind: "task", avatar: "/avatars/ann-press.webp", title: "Advise Customer of Resolution estimate", more: true },
    ],
  },
  {
    label: "Technical Resolution",
    rows: [
      { kind: "plus", title: "Identify Issue Dependencies" },
      { kind: "plus", title: "Identify Issue Resolution" },
      { kind: "task", avatar: "/avatars/john-clarkson.webp", title: "Estimate Resolution Time", more: true },
      { kind: "task", avatar: "/avatars/maria-lubin.webp", title: "Advise Customer of Resolution Estimate", more: true },
      { kind: "plus", title: "Advise Customer Issue Resolved" },
    ],
  },
];

const NEW_TASKS = [
  "Problem Resolution",
  "Customer Communication",
  "Testing and Verification",
  "Customer Notification",
  "Customer Satisfaction",
];

const KNOWLEDGE_ROWS = [
  { subject: "Design Sprint", status: "Executed", start: "2023-09-30 01:12", end: "2023-10-01 01:11", user: "Sam Frank" },
  { subject: "Meeting Lead", status: "Scheduled", start: "2023-10-01 01:41", end: "2023-10-19 01:41", user: "Nikita Olen" },
];

// ---------------------------------------------------------------------------
// Small building blocks
// ---------------------------------------------------------------------------
function RoundButton({ children, label, light }: { children: React.ReactNode; label: string; light?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      className={`flex size-10 items-center justify-center rounded-full border text-[#3A3D42] transition-colors ${
        light ? "border-transparent bg-white hover:bg-[#F2F3F5]" : "border-[#E3E4E7] bg-white/70 hover:bg-white"
      }`}
    >
      {children}
    </button>
  );
}

function ActionCluster() {
  return (
    <div className="flex items-center gap-2.5">
      <RoundButton label="Add">
        <Plus className="size-4.5" />
      </RoundButton>
      <RoundButton label="Share">
        <Upload className="size-4.5" />
      </RoundButton>
      <RoundButton label="Schedule">
        <Calendar className="size-4.5" />
      </RoundButton>
    </div>
  );
}

function Avatar({ src, size = 40, className = "" }: { src: string; size?: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className={`shrink-0 rounded-full object-cover ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

// ---------------------------------------------------------------------------
// Board pieces
// ---------------------------------------------------------------------------
function FlowRowView({ row }: { row: FlowRow }) {
  if (row.kind === "plus") {
    return (
      <ListRow
        leading={
          <span className="flex size-9 items-center justify-center rounded-full border border-[#E3E4E7] bg-white">
            <Plus className="size-4 text-[#3A3D42]" />
          </span>
        }
        title={<span className="font-normal leading-snug text-[#55585E]">{row.title}</span>}
        className="py-2.5"
      />
    );
  }
  return (
    <ListRow
      leading={<Avatar src={row.avatar} size={34} />}
      title={<span className="font-normal leading-snug text-[#55585E]">{row.title}</span>}
      trailing={
        <>
          {row.check === "double" && <DoubleCheck className="size-4 text-[#3A3D42]" />}
          {row.check === "single" && <Check className="size-4 text-[#3A3D42]" />}
          {row.calendar && (
            <span className="flex size-8 items-center justify-center rounded-full border border-[#E3E4E7] text-[#3A3D42]">
              <Calendar className="size-4" />
            </span>
          )}
          {row.more && <Dots className="size-4 text-[#7A7D83]" />}
        </>
      }
      className="py-2.5"
    />
  );
}

/** Vertical connector drawn in the gap between two columns (blue solid + red dashed). */
function Connector({ left }: { left: string }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-y-6 w-6" style={{ left }}>
      <span className="absolute left-1 top-[8%] h-[46%] w-px rounded bg-[#A9BDF0]" />
      <span className="absolute left-1 top-[54%] h-[38%] w-px rounded border-l border-dashed border-[#E8A9A9]" />
      <span className="absolute -left-0.5 top-[8%] size-2 rounded-full bg-[#A9BDF0] ring-2 ring-[#EDEEF0]" />
      <span className="absolute -left-0.5 top-[52%] size-2 rounded-full bg-[#E8A9A9] ring-2 ring-[#EDEEF0]" />
      <span className="absolute -left-0.5 top-[90%] size-2 rounded-full bg-[#E8A9A9] ring-2 ring-[#EDEEF0]" />
    </div>
  );
}

function FlowColumn({ label, rows }: { label: string; rows: FlowRow[] }) {
  return (
    <div className="flex min-w-0 flex-col">
      <ListCard>
        {rows.map((row, i) => (
          <FlowRowView key={i} row={row} />
        ))}
      </ListCard>
      <p className="mt-4 text-center text-[13px] font-medium text-[#3A3D42]">{label}</p>
    </div>
  );
}

function NewTasksColumn() {
  return (
    <div className="flex min-w-0 flex-col">
      <div className="relative">
        <ArrowCurve className="absolute -left-7 top-8 h-12 w-8" />
        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex min-h-24 items-center rounded-[22px] bg-[#10141A] p-4 text-white">
            <p className="text-[13px] font-medium leading-snug">Request Processing</p>
          </div>
          {NEW_TASKS.map((task) => (
            <div key={task} className="flex min-h-24 items-center rounded-[22px] bg-white/60 backdrop-blur-xl p-4">
              <p className="text-[13px] leading-snug text-[#3A3D42]">{task}</p>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-4 text-center text-[13px] font-medium text-[#3A3D42]">New Tasks</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Gauges
// ---------------------------------------------------------------------------
function Gauge({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <div className="relative h-36 flex-1 overflow-hidden">
      <div
        className="absolute left-1/2 top-6 aspect-square w-[130%] -translate-x-1/2 rounded-full border-[20px]"
        style={{ borderColor: color }}
      />
      <span className="absolute left-4 top-3 flex size-9 items-center justify-center rounded-full bg-white text-sm font-semibold text-[#10141A] shadow-sm">
        {value}
      </span>
      <span className="absolute left-1/2 top-24 -translate-x-1/2 text-xs font-medium text-[#3A3D42]">{label}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main view
// ---------------------------------------------------------------------------
export function CustomerJourneysView() {
  return (
    <div
      className="min-h-full w-full bg-[#EDEEF0] pb-10 text-[#10141A]"
      style={{ fontFamily: "var(--font-inter), ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-6 px-8 pt-7">
        <a href="/crm" className="flex items-center gap-2 text-[#10141A]">
          <Layers className="size-6" />
          <span className="text-[17px] font-semibold tracking-tight">dorcas</span>
        </a>
        <nav className="mx-auto hidden items-center gap-1 lg:flex" aria-label="CRM sections">
          {NAV_ITEMS.map((item) => (
            <button
              key={item}
              type="button"
              aria-current={item === "Cases" ? "page" : undefined}
              className={`rounded-full px-4 py-2 text-[13px] transition-colors ${
                item === "Cases" ? "bg-[#10141A] font-medium text-white" : "text-[#3A3D42] hover:bg-white/70"
              }`}
            >
              {item}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2.5">
          <RoundButton label="Search" light>
            <Search className="size-4.5" />
          </RoundButton>
          <RoundButton label="Messages" light>
            <Mail className="size-4.5" />
          </RoundButton>
          <RoundButton label="Notifications" light>
            <Bell className="size-4.5" />
          </RoundButton>
          <Avatar src="/avatars/kianna-vaccaro.webp" size={36} className="ml-1" />
        </div>
      </header>

      <div className="flex gap-6 px-8 pt-6">
        {/* Left rail */}
        <aside className="hidden shrink-0 flex-col items-center gap-2 md:flex" aria-label="Quick actions">
          <RoundButton label="Collapse" light>
            <ChevronLeft className="size-4.5" />
          </RoundButton>
          {[
            { icon: <Share className="size-4.5" />, label: "Share" },
            { icon: <Upload className="size-4.5" />, label: "Upload" },
            { icon: <Star className="size-4.5" />, label: "Favorites" },
            { icon: <Plus className="size-4.5" />, label: "Create" },
            { icon: <Phone className="size-4.5" />, label: "Calls" },
            { icon: <Database className="size-4.5" />, label: "Data" },
            { icon: <Calendar className="size-4.5" />, label: "Calendar" },
            { icon: <Send className="size-4.5" />, label: "Send" },
            { icon: <Alert className="size-4.5" />, label: "Alerts" },
          ].map((item) => (
            <RoundButton key={item.label} label={item.label} light>
              {item.icon}
            </RoundButton>
          ))}
          <div className="mt-auto flex flex-col items-center gap-2 pt-6">
            <RoundButton label="Light mode" light>
              <Moon className="size-4.5" />
            </RoundButton>
            <button
              type="button"
              aria-label="Dark mode"
              className="flex size-10 items-center justify-center rounded-full bg-[#10141A] text-white"
            >
              <Sun className="size-4.5" />
            </button>
          </div>
        </aside>

        {/* Main column */}
        <main className="min-w-0 flex-1">
          <h1 className="text-[26px] font-semibold tracking-tight text-[#10141A]">Customer Journeys</h1>

          {/* Case flow board */}
          <section className="relative mt-4 rounded-[28px] bg-white/55 backdrop-blur-xl px-6 pb-6 pt-5">
            <div className="flex items-center justify-between gap-4">
              <p className="text-[14px] font-medium text-[#10141A]">New Case Management</p>
              <ActionCluster />
            </div>

            {/* Avatar strip */}
            <div className="mx-auto -mt-9 mb-3 flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-full bg-white/70 backdrop-blur-xl px-3 py-2 shadow-[0_1px_3px_rgba(16,20,26,0.06)]">
              {AVATARS.map((a, i) => (
                <div key={i} className="relative shrink-0">
                  <Avatar src={a.src} size={34} className="ring-2 ring-white" />
                  {a.badge !== undefined ? (
                    <span
                      className="absolute -bottom-1 left-1/2 flex size-4 -translate-x-1/2 items-center justify-center rounded-full text-[9px] font-semibold text-white ring-2 ring-white"
                      style={{ backgroundColor: a.tone === "red" ? RED : BLUE }}
                    >
                      {a.badge}
                    </span>
                  ) : (
                    <span className="absolute -bottom-1 left-1/2 flex size-4 -translate-x-1/2 items-center justify-center rounded-full bg-white text-[9px] font-semibold text-[#3A3D42] ring-1 ring-[#E3E4E7]">
                      +
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="relative mt-2 grid grid-cols-1 gap-8 sm:grid-cols-2 xl:grid-cols-4">
              {FLOW_COLUMNS.map((column) => (
                <FlowColumn key={column.label} label={column.label} rows={column.rows} />
              ))}
              <NewTasksColumn />
              {/* Connectors between columns (desktop only) */}
              <div className="pointer-events-none absolute inset-0 hidden xl:block" aria-hidden="true">
                <Connector left="calc(25% - 1.75rem)" />
                <Connector left="calc(50% - 0.25rem)" />
                <Connector left="calc(75% + 1.25rem)" />
              </div>
            </div>
          </section>

          {/* Bottom row */}
          <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[3fr_2fr]">
            {/* Suggested Knowledge */}
            <section className="rounded-[28px] bg-white/55 backdrop-blur-xl px-6 pb-6 pt-5">
              <div className="flex items-center justify-between gap-4">
                <p className="text-[14px] font-medium text-[#10141A]">Suggested Knowledge</p>
                <ActionCluster />
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse text-left">
                  <thead>
                    <tr className="text-[11px] font-medium uppercase tracking-wide text-[#8A8D93]">
                      <th className="py-2 pr-4 font-medium">Subject</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Start Date</th>
                      <th className="py-2 pr-4 font-medium">End Date</th>
                      <th className="py-2 font-medium">Assigned User</th>
                    </tr>
                  </thead>
                  <tbody>
                    {KNOWLEDGE_ROWS.map((row) => (
                      <tr key={row.subject} className="border-t border-[#E7E8EB] text-[13px] text-[#3A3D42]">
                        <td className="py-3 pr-4">
                          <span className="flex items-center gap-2">
                            <Star className="size-3.5 text-[#8A8D93]" />
                            {row.subject}
                          </span>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className="inline-flex rounded-full px-3 py-1 text-[11px] font-medium text-white"
                            style={{ backgroundColor: row.status === "Executed" ? BLUE : RED }}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">{row.start}</td>
                        <td className="py-3 pr-4 whitespace-nowrap">{row.end}</td>
                        <td className="py-3 whitespace-nowrap">{row.user}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Support Ticket Journey */}
            <section className="rounded-[28px] bg-white/55 backdrop-blur-xl px-6 pb-6 pt-5">
              <div className="flex items-center justify-between gap-4">
                <p className="text-[14px] font-medium text-[#10141A]">Support Ticket Journey</p>
                <ActionCluster />
              </div>
              <div className="mt-4 flex gap-3 overflow-hidden">
                <Gauge value={5} label="Executed" color={BLUE} />
                <Gauge value={7} label="Active" color={RED} />
              </div>
            </section>
          </div>
        </main>
      </div>
    </div>
  );
}
