"use client";

import type { ReactNode } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/base/table/table";

import { cx } from "@workspace/ui/utils/cx";

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  isRowHeader?: boolean;
  className?: string;
}

export interface DataTableProps<T> {
  "aria-label": string;
  columns: DataTableColumn<T>[];
  rows: T[];
  rowId: (row: T) => string;
  isLoading?: boolean;
  /** Rendered when the request failed. Pass an ErrorState. */
  error?: ReactNode;
  /** Rendered when loaded with no rows. Pass an EmptyState. */
  empty?: ReactNode;
  /** Filters/search above the table. */
  toolbar?: ReactNode;
  /**
   * When provided, a "Reset filters" button is rendered at the end of the
   * toolbar row. The caller owns resetting its filter state to defaults.
   */
  onResetFilters?: () => void;
  /** Set false when every filter is already at its default (button disabled). */
  filtersActive?: boolean;
  /** Pagination or summary below the table. */
  footer?: ReactNode;
  size?: "sm" | "md";
  /**
   * Drop the card chrome (border, radius, shadow). Use when the table already
   * sits inside a SectionCard so cards don't nest and corners don't overlap.
   */
  flush?: boolean;
}

/**
 * Server-driven table: the caller owns fetching, filtering and pagination;
 * this owns consistent loading, error, empty and row rendering.
 */
export function DataTable<T>({
  "aria-label": ariaLabel,
  columns,
  rows,
  rowId,
  isLoading = false,
  error,
  empty,
  toolbar,
  onResetFilters,
  filtersActive = true,
  footer,
  size = "md",
  flush = false,
}: DataTableProps<T>) {
  let body: ReactNode;
  if (isLoading) {
    body = (
      <div className="flex flex-col gap-3 p-5" aria-busy="true" aria-label="Loading">
        <Skeleton shape="text" className="w-1/2" />
        <Skeleton shape="text" className="w-2/3" />
        <Skeleton shape="text" className="w-1/3" />
      </div>
    );
  } else if (error) {
    body = error;
  } else if (rows.length === 0) {
    body = empty;
  } else {
    body = (
      <Table aria-label={ariaLabel} size={size}>
        <TableHeader>
          {columns.map((column) => (
            <TableColumn key={column.id} isRowHeader={column.isRowHeader}>
              {column.header}
            </TableColumn>
          ))}
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowId(row)} id={rowId(row)}>
              {columns.map((column) => (
                <TableCell key={column.id} className={column.className}>
                  {column.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <section className={flush ? undefined : "overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default shadow-card"}>
      {(toolbar || onResetFilters) && (
        <div className={cx("flex flex-wrap items-center gap-3 border-b border-separator-border px-4 py-3")}>
          {toolbar}
          {onResetFilters && (
            <span className="ms-auto">
              <Button variant="ghost" size="small" disabled={!filtersActive} onClick={onResetFilters}>
                Reset filters
              </Button>
            </span>
          )}
        </div>
      )}
      {body}
      {footer && <div className="border-t border-separator-border px-4 py-3">{footer}</div>}
    </section>
  );
}
