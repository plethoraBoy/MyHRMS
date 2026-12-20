"use client";

import type { Ref } from "react";
import {
  Cell,
  Column,
  Row,
  Table as AriaTable,
  TableBody,
  TableHeader,
} from "react-aria-components";
import type { TableProps as AriaTableProps } from "react-aria-components";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Table primitive on React Aria: semantic markup, keyboard navigation, row
 * selection and sortable columns for free.
 *
 * React Aria reads its collection components (Header/Body/Column/Row/Cell) at
 * build time, so wrapping them would break the collection. They are therefore
 * re-exported untouched and styled through the scoped `.data-table` recipe in
 * styles/globals.css. Only the root is wrapped, to add the horizontal scroll
 * container and the size flag.
 *
 * `md` rows are comfortable for detail pages; `sm` rows suit dense admin
 * tables. Pair with TanStack Table when a screen needs sorting/filtering logic.
 */

export type TableSize = "sm" | "md";

export interface TableProps extends Omit<AriaTableProps, "className"> {
  size?: TableSize;
  className?: string;
  /** Class for the scroll container that wraps the table. */
  containerClassName?: string;
  ref?: Ref<HTMLTableElement>;
}

export function Table({ size = "md", className, containerClassName, ref, ...props }: TableProps) {
  return (
    <div className={cx("w-full overflow-x-auto", containerClassName)}>
      <AriaTable
        ref={ref}
        {...props}
        className={cx("data-table", size === "sm" && "data-table-sm", className)}
      />
    </div>
  );
}

export {
  TableHeader,
  Column as TableColumn,
  TableBody,
  Row as TableRow,
  Cell as TableCell,
};
