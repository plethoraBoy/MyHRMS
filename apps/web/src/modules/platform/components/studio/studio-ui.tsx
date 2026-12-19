import type { ReactNode } from "react";

export type Row = Record<string, unknown>;

export function text(row: Row, key: string): string {
  const value = row[key];
  return value === null || value === undefined || value === "" ? "-" : String(value);
}

export function tone(value: string): "success" | "danger" | "warning" | "neutral" {
  if (["active", "published", "deployed", "approved", "true", "yes", "verified"].includes(value)) return "success";
  // Only real failures are red; suspended is an intentional state (attention).
  if (["failed", "error"].includes(value)) return "danger";
  if (["suspended", "pending", "testing", "deprecated", "review"].includes(value)) return "warning";
  // Drafts, generated scaffolds and archived items are normal resting states.
  return "neutral";
}

export function asPairs(value: unknown): Array<[string, number]> {
  if (Array.isArray(value)) {
    return value.map((entry) => {
      const item = entry as Record<string, unknown>;
      const keys = Object.keys(item);
      return [String(item[keys[0]] ?? "-"), Number(item[keys[1]] ?? 0)] as [string, number];
    });
  }
  return Object.entries((value as Record<string, number>) ?? {}).map(([key, entry]) => [
    key,
    Number(entry),
  ]);
}

export function Bars({ data }: { data: Array<[string, number]> }) {
  const max = Math.max(1, ...data.map(([, value]) => value));
  if (data.length === 0) {
    return <p className="text-body-2-regular text-text-tertiary">No data yet.</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      {data.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[9rem_1fr_3rem] items-center gap-2">
          <span className="truncate text-caption-1-regular text-text-secondary">{label}</span>
          <div className="h-2 overflow-hidden rounded-full bg-background-secondary-default">
            <div
              className="h-full rounded-full bg-accent-500"
              style={{ width: `${(value / max) * 100}%` }}
            />
          </div>
          <span className="text-right text-caption-1-regular text-text-primary">{value}</span>
        </div>
      ))}
    </div>
  );
}

/** Shared raw-table shell used by the studio tabs. */
export function StudioTable({
  headers,
  className = "",
  children,
}: {
  headers: ReactNode[];
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className="w-full text-body-2-regular">
        <thead>
          <tr className="border-b border-separator-border text-left">
            {headers.map((header, index) => (
              <th
                key={index}
                className="px-2 py-2 text-caption-1-semibold whitespace-nowrap text-text-tertiary"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="[&_td]:px-2 [&_td]:py-2 [&_td]:align-middle [&_tr:hover]:bg-background-secondary-default">
          {children}
        </tbody>
      </table>
    </div>
  );
}

export type StudioMutate = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
