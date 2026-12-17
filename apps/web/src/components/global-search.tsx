"use client";

import { useState } from "react";
import Link from "next/link";

import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { useGlobalSearch } from "@workspace/api-client/hooks";
import type { GlobalSearchHit } from "@workspace/api-client/client";

import { useDebouncedValue } from "@/lib/use-debounced-value";

/**
 * Header global search over employees, departments and companies. Results
 * come from the tenant-scoped organization endpoint (row scope enforced
 * server-side); selecting a result navigates to the owning module.
 */
export function GlobalSearch() {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  const debouncedValue = useDebouncedValue(value);
  const query = useGlobalSearch(debouncedValue.trim());
  const data = query.data?.data;
  const hasResults =
    data &&
    (data.employees.length > 0 || data.departments.length > 0 || data.companies.length > 0);
  const open = focused && value.trim().length >= 2;

  const groups: { title: string; href: string; hits: GlobalSearchHit[] }[] = data
    ? [
        { title: "Employees", href: "/employees", hits: data.employees },
        { title: "Departments", href: "/#organization", hits: data.departments },
        { title: "Companies", href: "/#organization", hits: data.companies },
      ].filter((g) => g.hits.length > 0)
    : [];

  return (
    <div className="relative w-full">
      <div onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
        <SearchField
          aria-label="Search employees, departments and companies"
          placeholder="Search…"
          value={value}
          onChange={setValue}
        />
      </div>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-2 max-h-96 overflow-y-auto rounded-2xl border border-border-button-default bg-background-primary-default shadow-lg">
          {query.isPending ? (
            <p className="px-4 py-3 text-body-2-regular text-text-secondary">Searching…</p>
          ) : query.isError ? (
            <p role="alert" className="px-4 py-3 text-body-2-medium text-text-error-primary">
              Search failed. Try again.
            </p>
          ) : !hasResults ? (
            <p className="px-4 py-3 text-body-2-regular text-text-secondary">
              No matches for “{value.trim()}”.
            </p>
          ) : (
            groups.map((group) => (
              <div key={group.title} className="py-1">
                <p className="px-4 pt-2 pb-1 text-caption-1-semibold text-text-tertiary">{group.title}</p>
                {group.hits.map((hit) => (
                  <Link
                    key={`${group.title}:${hit.id}`}
                    href={group.href}
                    className="flex items-baseline justify-between gap-3 px-4 py-2 outline-none hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setValue("")}
                  >
                    <span className="truncate text-body-2-medium text-text-primary">{hit.label}</span>
                    <span className="shrink-0 text-caption-1-regular text-text-secondary">{hit.sub}</span>
                  </Link>
                ))}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
