"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { RiArrowLeftLine } from "@/lib/icons";
import { Button } from "@workspace/ui/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@workspace/ui/components/base/segmented-control/segmented-control";
import { cx } from "@workspace/ui/utils/cx";

import { useTenantSlugGuard } from "@/lib/use-tenant-slug-guard";

import type { Floor } from "./warehouse-data";
import { ASSOCIATE_BARS, FLOOR_STATS, ROBOT_BARS, THROUGHPUT_BARS } from "./warehouse-data";
import { OperationsPanel } from "./operations-panel";
import { PickedOrdersCard, WorkloadCard } from "./warehouse-charts";
import { WarehouseFloorMap } from "./warehouse-map";
import { RiBookmarkLine } from "./warehouse-icons";

/** The warehouse console is a Dorcas-specific DEMO surface: no warehouse backend exists yet, so every figure is illustrative sample data. */
const WAREHOUSE_TENANT_SLUG = "dorcas";

function MiniBars({ bars, tone }: { bars: number[]; tone: "green" | "red" }) {
  return (
    <span
      aria-hidden
      className="flex h-8 items-end gap-[3px] [mask-image:linear-gradient(to_right,black_25%,transparent_100%)]"
    >
      {bars.map((height, index) => (
        <span
          key={index}
          className={cx(
            "w-[2px] shrink-0 rounded-full",
            tone === "green" ? "bg-warehouse-route" : "bg-warehouse-route-error",
          )}
          style={{ height: `${height + 8}%` }}
        />
      ))}
    </span>
  );
}

function Stat({
  value,
  label,
  tone,
  bars,
}: {
  value: number;
  label: string;
  tone: "green" | "red";
  bars: number[];
}) {
  return (
    <div className="flex items-center gap-3">
      <div>
        <p className="flex items-center gap-1.5 text-title-2-semibold text-text-primary">
          <span className="tabular-nums">{value}</span>
          <span
            aria-hidden
            className={cx(
              "mt-0.5 size-2 rounded-full",
              tone === "green" ? "bg-warehouse-route" : "bg-warehouse-route-error",
            )}
          />
        </p>
        <p className="mt-1 text-caption-1-regular text-text-tertiary">{label}</p>
      </div>
      <MiniBars bars={bars} tone={tone} />
    </div>
  );
}

function WarehouseHeader({ floor, onFloor }: { floor: Floor; onFloor: (floor: Floor) => void }) {
  const router = useRouter();
  const [bookmarked, setBookmarked] = useState(false);
  const stats = FLOOR_STATS[floor];

  return (
    <header className="flex flex-wrap items-center gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-center gap-3">
        <Button
          variant="secondary"
          size="small"
          iconOnly
          leadingIcon={RiArrowLeftLine}
          aria-label="Back"
          onClick={() => router.back()}
        />
        <div className="min-w-0">
          <h1 className="truncate text-title-1-semibold text-text-primary">Warehouse 1</h1>
          <p className="text-caption-1-regular text-text-tertiary">№412589815</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-7 gap-y-3">
        <Stat value={stats.robots} label="Robots" tone="green" bars={ROBOT_BARS} />
        <Stat value={stats.associates} label="Associates" tone="green" bars={ASSOCIATE_BARS} />
        <Stat value={stats.throughput} label="Throughput" tone="red" bars={THROUGHPUT_BARS} />
      </div>

      <div className="ms-auto flex items-center gap-2">
        <SegmentedControl
          aria-label="Floor"
          selectedKeys={[floor]}
          onSelectionChange={(keys) => {
            const next = [...keys][0];
            if (next) onFloor(String(next) as Floor);
          }}
        >
          <SegmentedControlItem id="1">Floor 1</SegmentedControlItem>
          <SegmentedControlItem id="2">Floor 2</SegmentedControlItem>
        </SegmentedControl>
        <Button
          variant="secondary"
          size="small"
          iconOnly
          leadingIcon={RiBookmarkLine}
          aria-label={bookmarked ? "Remove warehouse bookmark" : "Bookmark warehouse"}
          aria-pressed={bookmarked}
          className={bookmarked ? "border-accent-800 bg-accent-800 text-text-on-accent hover:bg-accent-700" : undefined}
          onClick={() => setBookmarked((value) => !value)}
        />
      </div>
    </header>
  );
}

export function WarehouseView() {
  const [floor, setFloor] = useState<Floor>("1");
  const allowed = useTenantSlugGuard(WAREHOUSE_TENANT_SLUG);

  if (!allowed) return null;

  return (
    <div className="relative flex min-h-[calc(100dvh-9rem)] flex-col overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default p-3 sm:p-4">
      <p role="note" className="mb-3 rounded-full border border-border-button-default bg-background-secondary-default px-4 py-2 text-body-2-regular text-text-secondary">Demo surface — illustrative sample data only. No warehouse backend is connected yet.</p>
      <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-4">
        <WarehouseHeader floor={floor} onFloor={setFloor} />

        <div className="relative flex min-h-0 flex-1 flex-col gap-4 xl:block xl:min-h-[620px]">
          <div className="relative h-[380px] overflow-hidden rounded-2xl sm:h-[440px] xl:absolute xl:inset-0 xl:h-auto">
            <WarehouseFloorMap floor={floor} className="absolute inset-0" />
          </div>

          <OperationsPanel className="max-h-[520px] xl:absolute xl:inset-y-0 xl:left-0 xl:max-h-none xl:w-[300px]" />

          <div className="grid gap-3 sm:grid-cols-2 xl:absolute xl:inset-x-0 xl:bottom-0 xl:left-[316px] xl:grid-cols-2">
            <WorkloadCard />
            <PickedOrdersCard />
          </div>
        </div>
      </div>
    </div>
  );
}
