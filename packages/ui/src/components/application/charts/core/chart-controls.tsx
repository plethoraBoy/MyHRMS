"use client";

import type { ReactNode } from "react";
import { RiDownloadLine, RiFileChartLine, RiImageLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import {
  Dropdown,
  DropdownGroup,
  DropdownItem,
  DropdownPopover,
  DropdownTrigger,
} from "@workspace/ui/components/base/dropdown/dropdown";
import { cx } from "@workspace/ui/utils/cx";

import type { ChartPeriod, ChartPeriodOption } from "../chart-types";

export const DEFAULT_PERIOD_OPTIONS: ChartPeriodOption[] = [
  { value: "day", label: "Daily" },
  { value: "week", label: "Weekly" },
  { value: "month", label: "Monthly" },
  { value: "quarter", label: "Quarterly" },
  { value: "year", label: "Yearly" },
];

export interface ChartPeriodSelectorProps {
  value: ChartPeriod;
  onChange: (period: ChartPeriod) => void;
  options?: ChartPeriodOption[];
  className?: string;
  ariaLabel?: string;
}

/** Segmented period control shared by every time-series chart. */
export function ChartPeriodSelector({
  value,
  onChange,
  options = DEFAULT_PERIOD_OPTIONS,
  className,
  ariaLabel = "Chart period",
}: ChartPeriodSelectorProps) {
  return (
    <div role="group" aria-label={ariaLabel} className={cx("flex flex-wrap items-center gap-0.5", className)}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Button
            key={option.value}
            size="xs"
            variant={selected ? "secondary" : "ghost"}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        );
      })}
    </div>
  );
}

export interface ChartFilterOption<T extends string = string> {
  value: T;
  label: string;
  count?: number;
}

export interface ChartFilterProps<T extends string = string> {
  options: ChartFilterOption<T>[];
  value: T | "all";
  onChange: (value: T | "all") => void;
  className?: string;
  ariaLabel?: string;
  /** Shows an "All" pill in front of the options. */
  allLabel?: string;
  trailing?: ReactNode;
}

/** Category pills used above bar lists, funnels and radar datasets. */
export function ChartFilter<T extends string = string>({
  options,
  value,
  onChange,
  className,
  ariaLabel = "Filter chart",
  allLabel = "All",
  trailing,
}: ChartFilterProps<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className={cx("flex flex-wrap items-center gap-1", className)}>
      <Button
        size="xs"
        variant={value === "all" ? "secondary" : "ghost"}
        aria-pressed={value === "all"}
        onClick={() => onChange("all")}
      >
        {allLabel}
      </Button>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Button
            key={option.value}
            size="xs"
            variant={selected ? "secondary" : "ghost"}
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
          >
            {option.label}
            {option.count !== undefined && (
              <span className="text-text-tertiary tabular-nums">{option.count}</span>
            )}
          </Button>
        );
      })}
      {trailing}
    </div>
  );
}

export interface ChartExportMenuProps {
  onExportCsv?: () => void;
  onExportPng?: () => void;
  csvDisabled?: boolean;
  pngDisabled?: boolean;
  className?: string;
}

/** Download menu: CSV always, PNG where the chart renders as SVG. */
export function ChartExportMenu({
  onExportCsv,
  onExportPng,
  csvDisabled,
  pngDisabled,
  className,
}: ChartExportMenuProps) {
  return (
    <Dropdown>
      <DropdownTrigger
        aria-label="Export chart"
        className={cx(
          "flex size-8 cursor-pointer items-center justify-center rounded-lg text-foreground-icon-secondary",
          "outline-none transition-colors hover:bg-background-secondary-hover",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          className,
        )}
      >
        <RiDownloadLine className="size-4" aria-hidden />
      </DropdownTrigger>
      <DropdownPopover aria-label="Export chart" placement="bottom end" variant="compact" className="w-48">
        <DropdownGroup>
          {onExportCsv && (
            <DropdownItem onSelect={csvDisabled ? undefined : onExportCsv}>
              <span
                className={cx(
                  "flex items-center gap-2 text-body-medium text-text-primary",
                  csvDisabled && "opacity-40",
                )}
              >
                <RiFileChartLine className="size-4 text-foreground-icon-tertiary" aria-hidden />
                Export CSV
              </span>
            </DropdownItem>
          )}
          {onExportPng && (
            <DropdownItem onSelect={pngDisabled ? undefined : onExportPng}>
              <span
                className={cx(
                  "flex items-center gap-2 text-body-medium text-text-primary",
                  pngDisabled && "opacity-40",
                )}
              >
                <RiImageLine className="size-4 text-foreground-icon-tertiary" aria-hidden />
                Export PNG
              </span>
            </DropdownItem>
          )}
        </DropdownGroup>
      </DropdownPopover>
    </Dropdown>
  );
}
