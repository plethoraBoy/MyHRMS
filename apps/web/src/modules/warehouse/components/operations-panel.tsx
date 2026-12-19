"use client";

import { useMemo, useState } from "react";

import { RiArrowDownSLine, RiGridLine } from "@/lib/icons";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { Input } from "@workspace/ui/components/base/input/input";
import { Popover, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { cx } from "@workspace/ui/utils/cx";

import type { DeviceRow, DeviceState, WarehouseDevice } from "./warehouse-data";
import { OPERATIONS } from "./warehouse-data";
import { RiDroneLine, RiMoreLine, RiSearchLine, RiSlidersLine } from "./warehouse-icons";

const PLATFORM_DOT: Record<string, string> = {
  FA: "bg-warehouse-route",
  A: "bg-chart-neutral",
  BF: "bg-accent-500",
  MS: "bg-text-primary",
};

const STATUS_CHIP: Record<DeviceRow["status"], "lime" | "rose" | "neutral"> = {
  ok: "lime",
  error: "rose",
  cancel: "neutral",
};

function StateDot({ state }: { state: DeviceState }) {
  return (
    <span
      aria-hidden
      className={cx(
        "size-1.5 shrink-0 rounded-full",
        state === "available" ? "bg-warehouse-route" : "bg-warehouse-route-error",
      )}
    />
  );
}

function FilterChip({
  active,
  dot,
  onClick,
  children,
}: {
  active: boolean;
  dot?: DeviceState;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption-1-medium outline-none transition-colors",
        "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        active
          ? "border-border-button-default bg-background-primary-default text-text-primary shadow-xs"
          : "border-transparent bg-transparent text-text-tertiary hover:bg-background-secondary-default hover:text-text-secondary",
      )}
    >
      {dot && <StateDot state={dot} />}
      {children}
    </button>
  );
}

function BatteryMeter({ value }: { value: number }) {
  const low = value <= 25;
  return (
    <div className="mt-1 px-0.5">
      <div className="flex items-center justify-between text-caption-2-regular text-text-tertiary">
        <span>Battery life</span>
        <span className="text-text-secondary tabular-nums">{value}%</span>
      </div>
      <div className="mt-1 flex items-center gap-1 pb-1.5">
        <div
          role="meter"
          aria-label="Battery life"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          className="relative h-1 flex-1 rounded-full bg-chart-track"
        >
          <div
            className={cx(
              "h-full rounded-full",
              low ? "bg-warehouse-route-error" : "bg-warehouse-route",
            )}
            style={{ width: `${value}%` }}
          />
          <span
            aria-hidden
            className={cx(
              "absolute top-full size-0 -translate-x-1/2 border-x-[4px] border-t-[5px] border-x-transparent",
              low ? "border-t-warehouse-route-error" : "border-t-text-tertiary",
            )}
            style={{ left: `${value}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function RowActions({ row }: { row: DeviceRow }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(row.serial.replace("№", ""));
      toast.success("Serial number copied.");
    } catch {
      toast.error("Could not copy the serial number.");
    }
  };
  return (
    <PopoverTrigger>
      <button
        type="button"
        aria-label={`Actions for ${row.serial}`}
        className="flex size-5 items-center justify-center rounded text-text-tertiary outline-none transition-colors hover:bg-background-secondary-hover hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        <RiMoreLine className="size-3" aria-hidden />
      </button>
      <Popover placement="bottom end" className="w-44" aria-label={`Actions for ${row.serial}`}>
        <button
          type="button"
          onClick={copy}
          className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-start text-body-2-medium text-text-primary outline-none transition-colors hover:bg-dropdown-item-hover-background focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          Copy serial number
        </button>
      </Popover>
    </PopoverTrigger>
  );
}

function DeviceCard({
  device,
  open,
  onToggle,
}: {
  device: WarehouseDevice;
  open: boolean;
  onToggle: () => void;
}) {
  const panelId = `warehouse-device-${device.id}`;
  return (
    <article className="rounded-xl border border-border-button-default bg-background-primary-default p-2.5 shadow-card">
      <div className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-separator-border bg-background-secondary-default">
          <RiDroneLine className="size-4 text-text-secondary" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-caption-1-semibold text-text-primary">
            {device.name} - №{device.id}
          </p>
          <p className="flex items-center gap-1 text-caption-2-regular text-text-tertiary">
            <StateDot state={device.state} />
            {device.state === "available" ? "Available" : "Employed"}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`${open ? "Collapse" : "Expand"} ${device.name} №${device.id}`}
          onClick={onToggle}
          className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border-button-default text-text-tertiary outline-none transition-colors hover:bg-background-secondary-hover hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          <RiArrowDownSLine
            className={cx("size-3.5 transition-transform duration-150", open && "rotate-180")}
            aria-hidden
          />
        </button>
      </div>

      <BatteryMeter value={device.battery} />

      {open && (
        <div id={panelId} className="mt-1.5 border-t border-separator-border pt-1">
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">
              {device.name} №{device.id} platforms
            </caption>
            <thead>
              <tr className="text-caption-2-regular text-text-tertiary">
                <th scope="col" className="w-[23%] py-0.5">Platform</th>
                <th scope="col" className="w-[29%] py-0.5">Number</th>
                <th scope="col" className="w-[18%] py-0.5">Weight</th>
                <th scope="col" className="w-[22%] py-0.5">Status</th>
                <th scope="col" className="w-[8%] py-0.5">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {device.rows.map((row) => (
                <tr key={row.serial} className="border-t border-separator-border text-caption-2-regular text-text-secondary">
                  <td className="py-1.5">
                    <span className="flex items-center gap-1">
                      <span
                        aria-hidden
                        className={cx("size-1.5 shrink-0 rounded-full", PLATFORM_DOT[row.platform] ?? "bg-chart-neutral")}
                      />
                      <span className="truncate">{row.platform}</span>
                    </span>
                  </td>
                  <td className="truncate py-1.5 tabular-nums">{row.serial}</td>
                  <td className="truncate py-1.5 tabular-nums">{row.weight}</td>
                  <td className="py-1.5">
                    <Chip variant="caption" color={STATUS_CHIP[row.status]}>
                      {row.statusLabel}
                    </Chip>
                  </td>
                  <td className="py-1.5 text-end">
                    <RowActions row={row} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}

export function OperationsPanel({ className }: { className?: string }) {
  const [filter, setFilter] = useState<"all" | DeviceState>("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [openIds, setOpenIds] = useState<string[]>(["NR52561", "NR98645"]);
  const fade = useScrollFade();

  const devices = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return OPERATIONS.filter(
      (device) =>
        (filter === "all" || device.state === filter) &&
        (needle === "" || `${device.name} ${device.id}`.toLowerCase().includes(needle)),
    );
  }, [filter, query]);

  const toggle = (id: string) =>
    setOpenIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );

  return (
    <aside
      aria-label="Report operations"
      className={cx(
        "flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border-button-default bg-background-primary-default shadow-card",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-3">
        <h2 className="text-body-2-medium text-text-primary">Report operations</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Search devices"
            aria-pressed={searchOpen}
            onClick={() => setSearchOpen((open) => !open)}
            className={cx(
              "flex size-7 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              searchOpen
                ? "bg-background-tertiary-default text-text-primary"
                : "bg-background-secondary-default text-text-tertiary hover:bg-background-secondary-hover hover:text-text-secondary",
            )}
          >
            <RiSearchLine className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Filter devices"
            aria-pressed={filter !== "all"}
            onClick={() => setFilter((current) => (current === "all" ? "available" : current === "available" ? "employed" : "all"))}
            className={cx(
              "flex size-7 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              filter !== "all"
                ? "bg-background-tertiary-default text-text-primary"
                : "bg-background-secondary-default text-text-tertiary hover:bg-background-secondary-hover hover:text-text-secondary",
            )}
          >
            <RiSlidersLine className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      {searchOpen && (
        <div className="px-3 pt-2">
          <Input
            aria-label="Search devices"
            placeholder="Search by name or number"
            size="small"
            value={query}
            onChange={setQuery}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 px-3 py-2.5">
        <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
          All
        </FilterChip>
        <FilterChip active={filter === "available"} dot="available" onClick={() => setFilter("available")}>
          Available
        </FilterChip>
        <FilterChip active={filter === "employed"} dot="employed" onClick={() => setFilter("employed")}>
          Employed
        </FilterChip>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          onScroll={fade.onScroll}
          className="flex h-full flex-col gap-2 overflow-y-auto overscroll-contain px-3 pb-3 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border-button-hover [&::-webkit-scrollbar-track]:bg-transparent"
        >
          {devices.map((device) => (
            <DeviceCard
              key={device.id}
              device={device}
              open={openIds.includes(device.id)}
              onToggle={() => toggle(device.id)}
            />
          ))}
          {devices.length === 0 && (
            <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border-button-default px-4 py-8 text-center">
              <RiGridLine className="size-6 text-text-tertiary" aria-hidden />
              <p className="text-caption-1-regular text-text-secondary">No devices match this view.</p>
            </div>
          )}
        </div>
        <ScrollFade progress={fade.progress} surfaceClassName="from-background-primary-default" />
      </div>
    </aside>
  );
}
