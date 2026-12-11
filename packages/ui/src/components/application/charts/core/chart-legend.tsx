import type { LegendItem } from "../chart-types";
import { cx } from "@workspace/ui/utils/cx";

export interface ChartLegendProps {
  items: LegendItem[];
  /** When provided, items become toggle buttons (series visibility). */
  onToggle?: (key: string) => void;
  hidden?: Set<string>;
  className?: string;
}

export function ChartLegend({ items, onToggle, hidden, className }: ChartLegendProps) {
  return (
    <ul className={cx("flex flex-wrap items-center gap-x-4 gap-y-1.5", className)}>
      {items.map((item) => {
        const isHidden = hidden?.has(item.key) ?? false;
        const content = (
          <>
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: item.color }}
              aria-hidden
            />
            <span className="truncate">{item.label}</span>
            {item.value !== undefined && (
              <span className="text-text-tertiary tabular-nums">{item.value}</span>
            )}
          </>
        );
        return (
          <li key={item.key}>
            {onToggle ? (
              <button
                type="button"
                aria-pressed={!isHidden}
                onClick={() => onToggle(item.key)}
                className={cx(
                  "flex items-center gap-1.5 rounded-md text-body-2-medium transition-opacity",
                  "outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  isHidden ? "opacity-40" : "text-text-secondary hover:opacity-80",
                )}
              >
                {content}
              </button>
            ) : (
              <span className="flex items-center gap-1.5 text-body-2-medium text-text-secondary">
                {content}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
