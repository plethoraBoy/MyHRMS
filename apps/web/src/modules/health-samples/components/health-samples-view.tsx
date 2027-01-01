"use client";

import { useRef, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  DropletIcon,
  ShoppingCart01Icon,
  UserIcon as UserGlyph,
} from "@hugeicons/core-free-icons";

import {
  RiArrowRightLine,
  RiCapsuleLine,
  RiCloseLine,
  RiFileTextLine,
  RiFlaskLine,
  RiHeartPulseLine,
  RiHistogramLine,
  RiHourglassLine,
  RiShieldCheckLine,
  RiStethoscopeLine,
  RiUploadLine,
  type RemixiconComponentType,
} from "@/lib/icons";
import { useTenantSlugGuard } from "@/lib/use-tenant-slug-guard";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

const TENANT_SLUG = "dorcas";
const PATIENT_NAME = "Sophia Caldwell";

/* ------------------------------------------------------------------------- */
/* Surfaces                                                                   */
/* ------------------------------------------------------------------------- */

/** Frosted-glass surface: translucent white, blurred backdrop, hairline
 * white edge and an inner top highlight - the reference's card recipe. */
const GLASS =
  "border border-text-white/70 bg-background-primary-default/35 backdrop-blur-2xl shadow-[inset_0_1px_0_0_rgb(255_255_255/0.7),0_1px_2px_rgb(0_0_0/0.03),0_16px_40px_-20px_rgb(0_0_0/0.22)]";

/* ------------------------------------------------------------------------- */
/* Data                                                                       */
/* ------------------------------------------------------------------------- */

function BloodIcon({ className }: { className?: string }) {
  return <HugeiconsIcon icon={DropletIcon} className={className} strokeWidth={1.7} aria-hidden />;
}

function CartIcon({ className, "aria-hidden": ariaHidden }: { className?: string; "aria-hidden"?: boolean | "true" | "false" }) {
  return <HugeiconsIcon icon={ShoppingCart01Icon} className={className} aria-hidden={ariaHidden} strokeWidth={1.7} />;
}

function AccountIcon({ className, "aria-hidden": ariaHidden }: { className?: string; "aria-hidden"?: boolean | "true" | "false" }) {
  return <HugeiconsIcon icon={UserGlyph} className={className} aria-hidden={ariaHidden} strokeWidth={1.7} />;
}

const RAIL_ITEMS = [
  { id: "longevity", label: "Longevity markers", value: "25 yrs", icon: RiHourglassLine },
  { id: "heart", label: "Heart health", value: "72/100", icon: RiHeartPulseLine },
  { id: "thyroid", label: "Thyroid health", value: "", icon: RiStethoscopeLine },
  { id: "immune", label: "Immune regulation", value: "", icon: RiShieldCheckLine },
  { id: "hormone", label: "Hormone health", value: "Balanced", icon: RiFlaskLine },
  { id: "metabolic", label: "Metabolic health", value: "78/100", icon: RiHistogramLine },
  { id: "nutrients", label: "Nutrients", value: "", icon: RiCapsuleLine },
  { id: "blood", label: "Blood", value: "Normal", icon: BloodIcon },
] as const;

const STATS = [
  { value: "106", pill: "Total", yellow: true },
  { value: "80", pill: "Optimal" },
  { value: "24", pill: "In range" },
  { value: "5", pill: "Out of range" },
];

type Biomarker = {
  id: string;
  title: string;
  value: string;
  unit: string;
  label: string;
  category: string;
  spark: "line" | "wave" | "dots";
  more?: boolean;
};

const BIOMARKERS: Biomarker[] = [
  { id: "ldl", title: "Heart health", value: "103", unit: "mg/dL", label: "LDL cholesterol", category: "heart", spark: "line" },
  { id: "vitd", title: "Nutrients", value: "43", unit: "ng/dL", label: "Vitamin D", category: "nutrients", spark: "wave" },
  { id: "apob", title: "Heart health", value: "43", unit: "mcg", label: "Apolipoprotein B", category: "heart", spark: "dots" },
  { id: "tsh", title: "Thyroid health", value: "2.1", unit: "mIU/L", label: "TSH", category: "thyroid", spark: "wave", more: true },
  { id: "ferritin", title: "Blood", value: "62", unit: "ng/mL", label: "Ferritin", category: "blood", spark: "line", more: true },
  { id: "glucose", title: "Metabolic health", value: "91", unit: "mg/dL", label: "Fasting glucose", category: "metabolic", spark: "dots", more: true },
];

type Supplement = {
  id: string;
  name: string;
  price: string;
  badge: string;
  badgeTone: "yellow" | "white" | "none";
  tone: "green" | "blue" | "orange";
  more?: boolean;
};

const SUPPLEMENTS: Supplement[] = [
  { id: "astra", name: "Ashwa-Balance Extract", price: "$24.30", badge: "Best seller", badgeTone: "yellow", tone: "green" },
  { id: "omega", name: "DeepRest L-Theanine", price: "$19.90", badge: "Best seller", badgeTone: "yellow", tone: "blue" },
  { id: "cogni", name: "Corti-Shield PS", price: "$45.00", badge: "Fair price", badgeTone: "white", tone: "orange" },
  { id: "magnesium", name: "Magnesium Calm", price: "$18.50", badge: "", badgeTone: "none", tone: "blue", more: true },
  { id: "d3", name: "Vitamin D3 + K2", price: "$12.00", badge: "New", badgeTone: "yellow", tone: "orange", more: true },
  { id: "probiotic", name: "Daily Probiotic", price: "$27.40", badge: "", badgeTone: "none", tone: "green", more: true },
];

const INITIAL_RECORDS = [
  { id: "rec-1", name: "Comprehensive panel.pdf", date: "12 Jun 2026" },
  { id: "rec-2", name: "Hormone review.pdf", date: "28 May 2026" },
];

/** Glossy 3D supplement spheres, shaded from design-system primitives. */
const SPHERE: Record<Supplement["tone"], string> = {
  green:
    "radial-gradient(circle at 34% 26%, var(--color-background-primary-default), var(--color-health-mint) 40%, var(--color-health-green) 70%, var(--color-emerald-800))",
  blue:
    "radial-gradient(circle at 34% 26%, var(--color-background-primary-default), var(--color-health-blue) 42%, var(--color-sky-600) 72%, var(--color-sky-800))",
  orange:
    "radial-gradient(circle at 34% 26%, var(--color-background-primary-default), var(--color-health-orange) 42%, var(--color-orange-600) 72%, var(--color-orange-800))",
};

const TIMELINE_TONES = ["bg-chart-7", "bg-chart-3", "bg-chart-4", "bg-chart-1", "bg-chart-5"];

/* ------------------------------------------------------------------------- */
/* Primitives                                                                 */
/* ------------------------------------------------------------------------- */

/** 5x7 dot-matrix bitmaps. Each "1" renders one dot, the reference's
 * dotted-numeral look. */
const GLYPHS: Record<string, string[]> = {
  "0": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

/** Dot-matrix numeral: glyphs rendered as a field of dots (SVG, 5x7 grid per
 * character, one column gap between characters). */
function DotNumber({
  value,
  height = 24,
  className,
}: {
  value?: string;
  height?: number;
  className?: string;
}) {
  const chars = String(value ?? "").split("");
  const widthUnits = chars.length * 6 - 1;
  const unit = height / 7;
  return (
    <span className={cx("inline-flex items-center", className)} role="img" aria-label={value}>
      <svg
        aria-hidden
        width={unit * widthUnits}
        height={height}
        viewBox={`0 0 ${widthUnits} 7`}
        className="overflow-visible"
      >
        {chars.map((char, index) => (
          <g key={`${char}-${index}`} transform={`translate(${index * 6} 0)`} fill="currentColor">
            {(GLYPHS[char] ?? GLYPHS[" "]).flatMap((row, y) =>
              row
                .split("")
                .map((on, x) =>
                  on === "1" ? (
                    <circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r={0.36} />
                  ) : null,
                ),
            )}
          </g>
        ))}
      </svg>
    </span>
  );
}

function Spark({ variant, className }: { variant: Biomarker["spark"]; className?: string }) {
  return (
    <svg viewBox="0 0 120 24" className={cx("text-foreground-icon-tertiary", className)} aria-hidden>
      {variant === "line" && (
        <g stroke="currentColor" strokeWidth="1">
          <line x1="0" y1="12" x2="120" y2="12" strokeDasharray="1 4" />
          {[8, 24, 40, 56, 72, 88, 104, 118].map((x, index) => (
            <line key={x} x1={x} y1={12} x2={x} y2={index % 2 === 0 ? 18 : 16} opacity="0.7" />
          ))}
        </g>
      )}
      {variant === "wave" && (
        <g fill="none" stroke="currentColor" strokeWidth="1.2">
          <path d="M0 17 C 18 17, 24 6, 42 11 S 70 21, 88 8 S 110 3, 118 10" />
          <circle cx="118" cy="10" r="1.8" fill="currentColor" />
        </g>
      )}
      {variant === "dots" && (
        <g fill="currentColor">
          {Array.from({ length: 18 }).map((_, index) => (
            <circle
              key={index}
              cx={3 + index * 6.6}
              cy={16 - ((index * 7) % 9)}
              r={index > 13 ? 1.1 : 0.8}
              opacity={index > 13 ? 1 : 0.45}
            />
          ))}
        </g>
      )}
    </svg>
  );
}

function DotMatrix({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cx("flex items-end justify-center gap-[5px]", className)}>
      {Array.from({ length: 40 }).map((_, column) => {
        const wave = Math.abs(Math.sin(column * 0.55) * Math.cos(column * 0.21));
        const height = Math.max(1, Math.round(wave * 4));
        return (
          <span key={column} className="flex flex-col-reverse items-center gap-[3px]">
            {Array.from({ length: 4 }).map((_, row) => (
              <span
                key={row}
                className={cx("size-[2.5px] rounded-full bg-text-white", row < height ? "opacity-90" : "opacity-25")}
              />
            ))}
          </span>
        );
      })}
    </div>
  );
}

function RoundIconButton({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: RemixiconComponentType;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cx(
        "flex size-8 items-center justify-center rounded-full text-text-secondary outline-none transition-[background-color,box-shadow] hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        GLASS,
      )}
    >
      <Icon Hugeicon={icon} />
    </button>
  );
}

/* Small helper so RoundIconButton can take a RemixiconComponentType. */
function Icon({ Hugeicon, className }: { Hugeicon: RemixiconComponentType; className?: string }) {
  return <Hugeicon className={cx("size-3.5", className)} aria-hidden />;
}

function MicroPill({
  children,
  onClick,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "rounded-full px-3 py-1.5 text-[9px] font-medium text-text-secondary outline-none transition-[background-color,box-shadow] hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        GLASS,
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------------- */
/* Sections                                                                   */
/* ------------------------------------------------------------------------- */

function CategoryPill({
  label,
  value,
  icon: PillIcon,
  active,
  onClick,
}: {
  label: string;
  value: string;
  icon: RemixiconComponentType;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "flex w-full items-center justify-between gap-2 rounded-full px-4 py-2 text-left text-[11px] outline-none transition-[background-color,box-shadow,border-color] focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        active ? "border border-text-primary bg-background-primary-default" : GLASS,
        !active && "hover:bg-background-primary-hover",
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <PillIcon className="size-3.5 shrink-0" aria-hidden />
        <span className="truncate text-text-secondary">{label}</span>
      </span>
      {value && <span className="shrink-0 text-[9px] text-text-tertiary">{value}</span>}
    </button>
  );
}

function StatRow() {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
      {STATS.map((stat) => (
        <span key={stat.value} className="flex items-center gap-2">
          <DotNumber value={stat.value} height={26} className="text-text-primary" />
          <span
            className={cx(
              "rounded-full px-2 py-1 text-[8px] font-medium leading-none",
              stat.yellow
                ? "bg-health-yellow text-text-primary"
                : "border border-text-white/60 bg-background-primary-default/60 text-text-secondary backdrop-blur-md",
            )}
          >
            {stat.pill}
          </span>
        </span>
      ))}
    </div>
  );
}

function Timeline() {
  return (
    <div className="relative">
      <div className={cx("flex h-9 items-center rounded-full px-6", GLASS)} aria-hidden>
        <div className="flex flex-1 items-center justify-between">
          {Array.from({ length: 48 }).map((_, index) => (
            <span
              key={index}
              className={cx("size-[3px] rounded-full", TIMELINE_TONES[(index * 3) % TIMELINE_TONES.length])}
              style={{ opacity: index % 7 === 3 ? 0.3 : 0.85 }}
            />
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex justify-between px-7 text-[8px] text-text-tertiary" aria-hidden>
        <span>Apr</span>
        <span>May</span>
        <span>Jun</span>
      </div>
      <div className="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-text-white/70 bg-background-primary-default/50 px-3 py-1.5 shadow-[inset_0_1px_0_0_rgb(255_255_255/0.7),0_8px_20px_-10px_rgb(0_0_0/0.25)] backdrop-blur-2xl">
        <RiArrowRightLine className="size-3 -rotate-45 text-text-secondary" aria-hidden />
        <span className="text-[9px] font-medium text-text-primary">Health improving</span>
        <span className="text-[8px] text-text-tertiary">+3.2 last 30 days</span>
      </div>
    </div>
  );
}

function GradientCards() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div
        className="relative flex h-[230px] flex-col justify-between overflow-hidden rounded-[20px] border border-text-white/30 p-4 text-text-white"
        style={{
          backgroundImage:
            "radial-gradient(120% 110% at 88% -10%, var(--color-health-orange) 0%, transparent 55%), radial-gradient(130% 120% at 0% 110%, var(--color-health-green) 0%, transparent 62%), radial-gradient(120% 120% at 50% 50%, var(--color-health-cream) 0%, transparent 78%), linear-gradient(118deg, var(--color-health-mint), var(--color-health-yellow))",
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,var(--color-text-white)_0.5px,transparent_0.6px)] [background-size:3px_3px] opacity-[0.14]"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-linear-to-br from-text-white/25 via-transparent to-transparent"
        />
        <p className="text-caption font-medium tracking-wide text-text-white/90">Superpower Score</p>
        <div className="flex flex-1 items-center justify-center">
          <DotNumber value="70" height={86} />
        </div>
        <div>
          <p className="text-center text-[9px] text-text-white/85">On Track</p>
          <DotMatrix className="mt-2 h-5" />
        </div>
      </div>

      <div
        className="relative flex h-[230px] flex-col justify-between overflow-hidden rounded-[20px] border border-text-white/30 p-4 text-text-white"
        style={{
          backgroundImage:
            "radial-gradient(120% 110% at 92% -8%, var(--color-health-pink-deep) 0%, transparent 58%), radial-gradient(130% 120% at 0% 108%, var(--color-health-orange) 0%, transparent 66%), linear-gradient(118deg, var(--color-health-peach), var(--color-health-pink))",
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,var(--color-text-white)_0.5px,transparent_0.6px)] [background-size:3px_3px] opacity-[0.14]"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-linear-to-br from-text-white/25 via-transparent to-transparent"
        />
        <p className="text-caption font-medium tracking-wide text-text-white/90">Biological age</p>
        <div className="flex flex-1 items-center justify-center">
          <DotNumber value="25" height={72} />
        </div>
        <div>
          <p className="text-center text-[9px] text-text-white/85">2.5 years younger</p>
          <div className="mt-2.5 flex h-6 items-end justify-center gap-[2px]" aria-hidden>
            {Array.from({ length: 30 }).map((_, index) => (
              <span
                key={index}
                className="w-px bg-text-white/50"
                style={{ height: `${22 + ((index * 37) % 70)}%` }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function BiomarkerCard({ biomarker }: { biomarker: Biomarker }) {
  return (
    <div
      className={cx(
        "flex min-h-[148px] flex-col rounded-[18px] p-3.5 transition-[background-color,box-shadow] hover:bg-background-primary-hover",
        GLASS,
      )}
    >
      <div className="flex items-center gap-2 text-[9px] text-text-tertiary">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-background-secondary-default/80">
          <RiHeartPulseLine className="size-3" aria-hidden />
        </span>
        <span className="truncate">{biomarker.title}</span>
      </div>
      <p className="mt-2.5 flex items-baseline gap-1.5">
        <DotNumber value={String(biomarker.value)} className="text-[24px] text-text-primary" />
        <span className="text-[8px] text-text-tertiary">{biomarker.unit}</span>
      </p>
      <p className="truncate text-[8px] text-text-tertiary">{biomarker.label}</p>
      <Spark variant={biomarker.spark} className="mt-auto h-7 w-full pt-2" />
    </div>
  );
}

function SupplementCard({ supplement }: { supplement: Supplement }) {
  return (
    <div className={cx("flex min-h-[118px] flex-col rounded-[16px] p-2.5", GLASS)}>
      <div className="flex h-4 items-start">
        {supplement.badge && (
          <span
            className={cx(
              "inline-flex rounded-full px-1.5 py-0.5 text-[6.5px] font-medium leading-none text-text-primary",
              supplement.badgeTone === "yellow" && "bg-health-yellow",
              supplement.badgeTone === "white" && "bg-background-primary-default/80 text-text-secondary",
            )}
          >
            {supplement.badge}
          </span>
        )}
      </div>
      <span
        aria-hidden
        className="mx-auto my-2.5 size-11 rounded-full shadow-[inset_-4px_-6px_10px_rgb(0_0_0/0.18),inset_3px_4px_8px_rgb(255_255_255/0.55),0_6px_12px_-6px_rgb(0_0_0/0.35)]"
        style={{ backgroundImage: SPHERE[supplement.tone] }}
      />
      <p className="truncate text-[8.5px] font-medium leading-3 text-text-primary">{supplement.name}</p>
      <p className="mt-1 text-[8.5px] text-text-tertiary">{supplement.price}</p>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Page                                                                       */
/* ------------------------------------------------------------------------- */

export function HealthSamplesView() {
  const allowed = useTenantSlugGuard(TENANT_SLUG);
  const [tab, setTab] = useState<"data" | "records">("data");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  const [pendingDismissed, setPendingDismissed] = useState(false);
  const [records, setRecords] = useState(INITIAL_RECORDS);
  const [moreBiomarkers, setMoreBiomarkers] = useState(false);
  const [moreSupplements, setMoreSupplements] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!allowed) return null;

  const biomarkers = BIOMARKERS.filter((item) => !item.more || moreBiomarkers).filter(
    (item) => !activeCategory || item.category === activeCategory,
  );
  const supplements = SUPPLEMENTS.filter((item) => !item.more || moreSupplements);

  const upload = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setRecords((current) => [
      ...current,
      {
        id: `rec-${Date.now()}`,
        name: file.name,
        date: new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      },
    ]);
    toast.success("Record added on this device (demo — not uploaded to a server).");
  };

  const recordColumns: DataTableColumn<(typeof records)[number]>[] = [
    {
      id: "name",
      header: "File",
      isRowHeader: true,
      cell: (row) => (
        <span className="flex items-center gap-2">
          <RiFileTextLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
          <span className="truncate">{row.name}</span>
        </span>
      ),
    },
    { id: "date", header: "Uploaded", cell: (row) => row.date },
    {
      id: "status",
      header: "Status",
      cell: () => <StatusBadge tone="success">Processed</StatusBadge>,
    },
  ];

  return (
    <div className="relative overflow-hidden rounded-[28px] border border-border-button-default bg-background-secondary-default p-5 sm:p-6 xl:p-8">
      <p role="note" className="relative mb-4 rounded-full border border-border-button-default bg-background-primary-default px-4 py-2 text-body-2-regular text-text-secondary">Demo surface — illustrative sample data only. Uploads stay on this device; no health-samples backend is connected yet.</p>
      {/* Ambient colour the glass surfaces pick up */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <span className="absolute -left-24 -top-24 size-[480px] rounded-full bg-health-green/30 blur-[110px]" />
        <span className="absolute -top-16 left-[35%] size-[420px] rounded-full bg-health-yellow/40 blur-[110px]" />
        <span className="absolute -right-24 top-0 size-[420px] rounded-full bg-health-pink/30 blur-[110px]" />
        <span className="absolute bottom-[-20%] left-[18%] size-[460px] rounded-full bg-health-blue/25 blur-[120px]" />
        <span className="absolute bottom-[-10%] right-[8%] size-[420px] rounded-full bg-health-orange/25 blur-[110px]" />
        <span className="absolute left-[45%] top-[40%] size-[360px] rounded-full bg-health-mint/30 blur-[110px]" />
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        className="sr-only"
        aria-label="Upload health record"
        onChange={(event) => {
          upload(event.target.files);
          event.target.value = "";
        }}
      />

      {/* Top bar */}
      <header className="relative flex items-center justify-between">
        <span className="text-body-lg font-semibold lowercase tracking-[-0.03em] text-text-primary">superpower</span>
        <div className="flex items-center gap-2">
          <RoundIconButton label="Cart" icon={CartIcon} onClick={() => toast.success("Your cart is empty.")} />
          <RoundIconButton label="Account" icon={AccountIcon} />
        </div>
      </header>

      <div className="relative mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[248px_minmax(0,1fr)_300px] xl:items-start xl:gap-7">
        {/* Left rail */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline gap-3" role="tablist" aria-label="Health views">
            {(["data", "records"] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={cx(
                  "text-h2 font-medium capitalize leading-8 tracking-[-0.02em] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  tab === key ? "text-text-primary" : "text-text-tertiary hover:text-text-secondary",
                )}
              >
                {key}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => setActiveCategory(null)}
              className={cx(
                "flex w-full items-center justify-between gap-2 rounded-full px-4 py-2 text-[11px] text-text-secondary outline-none transition-colors hover:bg-background-primary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                GLASS,
              )}
            >
              <span className="flex items-center gap-2.5">
                <RiFileTextLine className="size-3.5" aria-hidden />
                All data
              </span>
              <RiCloseLine className="size-3.5 text-text-tertiary" aria-hidden />
            </button>
            {RAIL_ITEMS.map((item) => (
              <CategoryPill
                key={item.id}
                label={item.label}
                value={item.value}
                icon={item.icon}
                active={activeCategory === item.id}
                onClick={() => setActiveCategory(activeCategory === item.id ? null : item.id)}
              />
            ))}
          </div>

          <span className="inline-flex w-fit rounded-full bg-health-yellow px-2.5 py-1 text-[9px] font-medium text-text-primary">
            Go Pro
          </span>

          <div className={cx("rounded-[18px] p-3.5", GLASS)}>
            <p className="text-caption font-semibold text-text-primary">Free Premium Subscription</p>
            <p className="mt-1 text-[9px] leading-3.5 text-text-tertiary">
              Get even better understanding of your health data.
            </p>
            <div className="mt-2 flex items-end justify-between gap-2">
              <p className="flex items-baseline gap-1 text-text-primary">
                <span className="text-[20px] font-medium leading-5 tabular-nums">30</span>
                <span className="text-[8px] text-text-tertiary">Days</span>
              </p>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => toast.success("You're on the premium trial.")}
              >
                Try it
              </Button>
            </div>
          </div>
        </div>

        {/* Centre column */}
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <h1 className="min-w-0 text-h1 font-medium leading-9 tracking-[-0.02em] text-text-primary sm:text-display">
              {PATIENT_NAME}
            </h1>
            <StatRow />
          </div>

          <Timeline />

          {tab === "data" ? (
            <>
              <GradientCards />

              <div className="flex flex-col gap-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="text-[12px] font-medium leading-4 text-text-primary">Biomarkers</h2>
                    <p className="mt-0.5 truncate text-[8.5px] text-text-tertiary">
                      A snapshot of what&apos;s happening inside your body.
                    </p>
                  </div>
                  <MicroPill onClick={() => setMoreBiomarkers((value) => !value)}>
                    {moreBiomarkers ? "Show less" : "See all"}
                  </MicroPill>
                </div>
                {biomarkers.length > 0 ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                    {biomarkers.map((biomarker) => (
                      <BiomarkerCard key={biomarker.id} biomarker={biomarker} />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-[18px] border border-dashed border-border-button-default bg-background-primary-default/40 px-4 py-9 text-center backdrop-blur-xl">
                    <EmptyState
                      icon={RiFlaskLine}
                      title="No samples recorded for this category yet"
                      body="Book a lab draw to start collecting data for it."
                    />
                  </div>
                )}
              </div>
            </>
          ) : (
            <DataTable
              aria-label="Health records"
              columns={recordColumns}
              rows={records}
              rowId={(row) => row.id}
              empty={
                <EmptyState
                  icon={RiFileTextLine}
                  title="No records yet"
                  body="Upload a lab report and it will appear here once the care team processes it."
                  action={
                    <Button variant="secondary" size="small" leadingIcon={RiUploadLine} onClick={() => fileRef.current?.click()}>
                      Upload record
                    </Button>
                  }
                />
              }
            />
          )}
        </div>

        {/* Right column */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="grid grid-cols-[1.15fr_1fr] gap-2.5">
            <div className={cx("flex flex-col rounded-[18px] p-3", GLASS)}>
              <div className="flex items-start justify-between gap-1">
                <span className="text-[9px] leading-3 text-text-secondary">Upload health records</span>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  aria-label="Upload health records"
                  className="flex size-5 shrink-0 items-center justify-center rounded-full bg-background-secondary-default text-text-tertiary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <RiUploadLine className="size-3" aria-hidden />
                </button>
              </div>
              <div className="mt-3 flex h-12 items-center justify-center" aria-hidden>
                <div className="relative w-16">
                  <div className="absolute start-2 top-2.5 h-7 w-11 -rotate-6 rounded-[4px] border border-border-button-default bg-background-primary-default p-1 shadow-sm">
                    <div className="h-px w-5 bg-border-button-default" />
                    <div className="mt-1 h-px w-7 bg-border-button-default" />
                    <div className="mt-1 h-px w-6 bg-border-button-default" />
                  </div>
                  <div className="absolute end-0 top-0 h-8 w-12 rotate-3 rounded-[4px] border border-border-button-default bg-background-primary-default p-1 shadow-sm">
                    <div className="ms-auto h-px w-5 bg-border-button-default" />
                    <div className="mt-1 h-px w-7 bg-border-button-default" />
                    <div className="mt-0.5 h-px w-6 bg-border-button-default" />
                    <div className="mt-0.5 h-px w-7 bg-border-button-default" />
                  </div>
                </div>
              </div>
              <div className="mt-2 rounded-full bg-background-primary-default px-3 py-1.5 shadow-xs">
                <p className="text-[7.5px] text-text-tertiary">Existing records</p>
                <p className="text-[9px] font-medium text-text-primary">{records.length} files</p>
              </div>
            </div>

            <div
              className="relative overflow-hidden rounded-[18px] p-3 text-text-white"
              style={{
                backgroundImage:
                  "linear-gradient(155deg, var(--color-health-pink-soft), var(--color-health-pink) 45%, var(--color-health-pink-deep))",
              }}
            >
              <div className="flex items-start justify-between gap-1">
                <span className="text-[9px] leading-3">Connect health tracker</span>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  aria-label="Connect health tracker"
                  className="flex size-5 shrink-0 items-center justify-center rounded-full bg-text-white/65 text-text-primary outline-none transition-colors hover:bg-text-white/80 focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <RiHeartPulseLine className="size-3" aria-hidden />
                </button>
              </div>
              <div className="relative mx-auto mt-2 flex size-16 items-center justify-center" aria-hidden>
                <span className="absolute inset-0 rounded-full border border-text-white/40" />
                <span className="absolute inset-2.5 rounded-full border border-text-white/50" />
                <span className="absolute inset-5 rounded-full border border-text-white/60" />
                <span className="absolute inset-0 rounded-full border-2 border-transparent border-t-text-white/70" />
                <span className="absolute inset-2.5 rounded-full border border-transparent border-b-text-white/50" />
                <span className="size-6 rounded-full bg-[radial-gradient(circle_at_35%_30%,var(--color-health-cream),var(--color-health-yellow)_45%,var(--color-health-pink))] shadow-[0_0_18px_rgb(255_255_255/0.45)]" />
              </div>
              <div className="mt-2 flex items-center justify-center gap-0.5 text-caption tracking-[0.24em] text-text-white/70" aria-hidden>
                <span>(((</span>
                <span className="tracking-normal">●</span>
                <span>)))</span>
              </div>
            </div>
          </div>

          {!pendingDismissed && (
            <div className={cx("relative rounded-[18px] p-3.5", GLASS)}>
              <button
                type="button"
                onClick={() => setPendingDismissed(true)}
                aria-label="Dismiss pending results"
                className="absolute end-2.5 top-2.5 flex size-5 items-center justify-center rounded-full bg-background-secondary-default text-text-tertiary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                <RiCloseLine className="size-3" aria-hidden />
              </button>
              <p className="text-[10px] font-medium text-text-primary">Your results are pending</p>
              <div className="mt-2.5 flex items-center gap-2.5">
                <p className="shrink-0 text-[19px] font-medium leading-6 tabular-nums text-text-primary">
                  7-10 <span className="text-[8px] font-normal text-text-tertiary">Days</span>
                </p>
                <div className="relative h-px flex-1 bg-separator-border" aria-hidden>
                  <span className="absolute -top-[2.5px] start-0 size-1.5 rounded-full bg-health-yellow" />
                  <span className="absolute -top-[2.5px] end-0 size-1.5 rounded-full border border-border-button-default bg-background-primary-default" />
                </div>
                <span className="flex h-12 w-9 shrink-0 items-center justify-center rounded-full border border-border-button-default bg-background-primary-default" aria-hidden>
                  <span
                    className="h-5 w-2 rounded-full shadow-[inset_-2px_-2px_4px_rgb(0_0_0/0.2),inset_1px_1px_3px_rgb(255_255_255/0.5)]"
                    style={{ backgroundImage: "linear-gradient(180deg, var(--color-health-orange), var(--color-health-pink))" }}
                  />
                </span>
              </div>
              <p className="mt-2.5 text-[8px] text-text-tertiary">Until then your lab draw data is processed.</p>
            </div>
          )}

          <div className="flex flex-col gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[12px] font-medium leading-4 text-text-primary">Top supplements for you</h2>
                <p className="mt-0.5 truncate text-[8.5px] text-text-tertiary">
                  Support your balance with supplements picked for you.
                </p>
              </div>
              <MicroPill onClick={() => setMoreSupplements((value) => !value)}>
                {moreSupplements ? "Show less" : "See all"}
              </MicroPill>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {supplements.map((supplement) => (
                <SupplementCard key={supplement.id} supplement={supplement} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
