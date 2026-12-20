"use client";

import { useContext } from "react";
import type { ComponentType, ContextType, KeyboardEventHandler, ReactNode, Ref } from "react";
import { RiArrowRightSLine, RiFileLine, RiFolder3Line, RiFolderOpenLine } from "@remixicon/react";
import {
  Button as AriaButton,
  CollectionRendererContext,
  DefaultCollectionRenderer,
  Tree as AriaTree,
  TreeItem as AriaTreeItem,
  TreeItemContent,
  TreeStateContext,
} from "react-aria-components";
import type {
  Key,
  TreeProps as AriaTreeProps,
  TreeItemProps as AriaTreeItemProps,
} from "react-aria-components";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { MENU_ITEM_ACTIVE } from "@workspace/ui/components/base/dropdown/menu-styles";
import { cx } from "@workspace/ui/utils/cx";

/**
 * Tree for nested folders and structured content. React Aria owns expansion,
 * selection, typeahead and locale-aware keyboard navigation; pass an
 * aria-label and stable, unique item ids. The tree grows with its content and
 * leaves scrolling to the page.
 *
 * Optional connector guides draw a trunk per continuing ancestor, an elbow for
 * the current row, and a bridge under an expanded branch.
 */

type IconComponent = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export interface TreeViewProps<T extends object> extends AriaTreeProps<T> {
  /** Medium rows are 36px; small rows 32px. */
  size?: "sm" | "md";
  /** Show trunks and curved branches beside nested rows. */
  showGuides?: boolean;
  onKeyDownCapture?: KeyboardEventHandler<HTMLDivElement>;
  ref?: Ref<HTMLDivElement>;
}

export function TreeView<T extends object>({
  size = "md",
  showGuides = true,
  selectionMode = "single",
  renderEmptyState = () => "No items.",
  className,
  onKeyDownCapture,
  ref,
  ...props
}: TreeViewProps<T>) {
  const direction = useDirection();
  const parentRenderer = useContext(CollectionRendererContext);
  // Without custom drag hooks the default renderer is fine; keep it explicit
  // so a surrounding provider can still supply its own.
  const renderer = parentRenderer ?? DefaultCollectionRenderer;

  return (
    <div
      className="contents"
      onKeyDownCapture={(event) => {
        onKeyDownCapture?.(event);
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key !== (direction === "rtl" ? "ArrowLeft" : "ArrowRight")) return;
        const row = event.target;
        if (!(row instanceof HTMLElement) || row.getAttribute("role") !== "row" || row.getAttribute("aria-expanded") !== "true") return;

        // React Aria expands closed branches and handles parent navigation.
        // For an already-expanded branch, finish forward navigation by
        // focusing the first enabled child; focusing it also updates focus state.
        const level = Number(row.getAttribute("aria-level"));
        const tree = row.closest('[role="treegrid"]');
        const rows = Array.from(tree?.querySelectorAll<HTMLElement>('[role="row"][data-key]') ?? []).filter(
          (item) => item.closest('[role="treegrid"]') === tree,
        );
        for (let index = rows.indexOf(row) + 1; index < rows.length; index++) {
          const child = rows[index];
          if (Number(child.getAttribute("aria-level")) <= level) break;
          if (child.getAttribute("aria-disabled") !== "true") {
            event.preventDefault();
            event.stopPropagation();
            child.focus();
            return;
          }
        }
      }}
    >
      <CollectionRendererContext.Provider value={renderer}>
        <AriaTree
          {...props}
          ref={ref}
          selectionMode={selectionMode}
          data-size={size}
          data-show-guides={showGuides}
          renderEmptyState={renderEmptyState}
          className={(state) =>
            cx(
              "group/tree-view flex w-full min-w-0 flex-col gap-0.5 rounded-3xl border border-border-button-default bg-background-primary-default p-2 outline-none",
              "data-[empty]:px-4 data-[empty]:py-8 data-[empty]:text-center data-[empty]:text-body-regular data-[empty]:text-text-tertiary",
              "data-[focus-visible]:ring-2 data-[focus-visible]:ring-border-focus-ring",
              typeof className === "function" ? className(state) : className,
            )
          }
        />
      </CollectionRendererContext.Provider>
    </div>
  );
}

export interface TreeViewItemProps<T extends object = object>
  extends Omit<AriaTreeItemProps<T>, "textValue" | "children"> {
  /** Visible label; also the accessible name and typeahead text by default. */
  label: string;
  textValue?: string;
  /** Defaults to a folder for branches, a file for leaves. null hides it. */
  icon?: IconComponent | null;
  /** Replacement icon while a branch is open. */
  expandedIcon?: IconComponent;
  iconClassName?: string;
  /** Metadata or a badge at the end of the row. */
  trailingContent?: ReactNode;
  /** Nested TreeViewItems or a TreeViewCollection. */
  children?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

export function TreeViewItem<T extends object = object>({
  label,
  textValue = label,
  icon,
  expandedIcon,
  iconClassName,
  trailingContent,
  children,
  className,
  style,
  ref,
  ...props
}: TreeViewItemProps<T>) {
  const direction = useDirection();

  return (
    <AriaTreeItem
      {...props}
      ref={ref}
      textValue={textValue}
      style={(state) => ({
        paddingInlineStart: `calc(0.5rem + ${(state.level - 1)} * 1.25rem)`,
        ...(typeof style === "function" ? style(state) : style),
      })}
      className={(state) =>
        cx(
          "relative flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-xl pe-2 text-body-regular text-text-primary outline-none",
          "transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none",
          "group-data-[size=sm]/tree-view:min-h-8 group-data-[size=sm]/tree-view:text-body-2-regular",
          (state.isHovered || state.isPressed || state.isFocusVisible) && !state.isDisabled && MENU_ITEM_ACTIVE,
          state.isSelected && MENU_ITEM_ACTIVE,
          state.isFocusVisible && "ring-2 ring-inset ring-border-focus-ring",
          state.isDisabled && "cursor-default text-text-placeholder",
          typeof className === "function" ? className(state) : className,
        )
      }
    >
      <TreeItemContent>
        {({ hasChildItems, isExpanded, isDisabled, level, state, id }) => {
          const Icon =
            icon === null
              ? null
              : isExpanded && expandedIcon
                ? expandedIcon
                : icon ?? (hasChildItems ? (isExpanded ? RiFolderOpenLine : RiFolder3Line) : RiFileLine);

          return (
            <>
              <TreeGuides
                state={state}
                id={id}
                level={level}
                expanded={hasChildItems && isExpanded}
                branchWidth={hasChildItems ? 12 : 16}
                direction={direction}
              />
              <span className="flex shrink-0 items-center gap-1">
                {hasChildItems ? (
                  <AriaButton
                    slot="chevron"
                    isDisabled={isDisabled}
                    className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-foreground-icon-tertiary outline-none transition-colors hover:text-foreground-icon-primary data-[focus-visible]:ring-2 data-[focus-visible]:ring-border-focus-ring"
                  >
                    <RiArrowRightSLine
                      aria-hidden
                      className={cx(
                        "size-4 opacity-50 transition-transform duration-150 motion-reduce:transition-none",
                        isExpanded ? "rotate-90" : direction === "rtl" && "rotate-180",
                      )}
                    />
                  </AriaButton>
                ) : (
                  // Leaves need less disclosure room. Root icons stay aligned;
                  // nested leaves pull in so their branch stays compact.
                  <span aria-hidden className={cx("h-5 shrink-0", level > 1 ? "w-2" : "w-5")} />
                )}
                {Icon && (
                  <Icon
                    aria-hidden
                    className={cx(
                      "size-4 shrink-0 opacity-50",
                      hasChildItems ? "text-foreground-icon-primary" : "text-foreground-icon-secondary",
                      iconClassName,
                    )}
                  />
                )}
              </span>
              <span className="min-w-0 flex-1 truncate text-start">
                <bdi>{label}</bdi>
              </span>
              {trailingContent != null && (
                <span className="ms-auto shrink-0 text-caption-1-regular text-text-tertiary">{trailingContent}</span>
              )}
            </>
          );
        }}
      </TreeItemContent>
      {children}
    </AriaTreeItem>
  );
}

/** Use Collection for recursive rendering of data-driven trees. */
export { Collection as TreeViewCollection } from "react-aria-components";

type TreeState = NonNullable<ContextType<typeof TreeStateContext>>;

/**
 * Connector lines for one row. A trunk is drawn at every ancestor level that
 * still has a following sibling, the elbow closes the current level, and an
 * expanded branch gets a bridge down to its first child.
 */
function TreeGuides({
  state,
  id,
  level,
  expanded,
  branchWidth,
  direction,
}: {
  state: TreeState;
  id: Key;
  level: number;
  expanded: boolean;
  branchWidth: number;
  direction: "ltr" | "rtl";
}) {
  const node = state.collection.getItem(id);
  if (!node) return null;

  // A descendant carries an outer trunk only when that ancestor has a sibling
  // still to come, so the line stays connected through an expanded subtree
  // while the final child's elbow closes its level.
  const continuingLevels: number[] = [];
  let ancestor = node.parentKey != null ? state.collection.getItem(node.parentKey) : null;
  let ancestorLevel = level - 1;
  while (ancestor) {
    if (ancestor.type === "item") {
      if (ancestorLevel > 1 && ancestor.nextKey != null) continuingLevels.push(ancestorLevel - 2);
      ancestorLevel--;
    }
    ancestor = ancestor.parentKey != null ? state.collection.getItem(ancestor.parentKey) : null;
  }

  const axis = (depth: number) => `calc(1.125rem + ${depth} * 1.25rem)`;

  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 text-foreground-icon-quaternary group-data-[show-guides=false]/tree-view:hidden"
    >
      {continuingLevels.map((depth) => (
        <span key={depth} className="absolute -inset-y-px w-px bg-current" style={{ insetInlineStart: axis(depth) }} />
      ))}
      {level > 1 && (
        <span className="absolute -inset-y-px" style={{ insetInlineStart: axis(level - 2), width: branchWidth }}>
          <span className="absolute start-0 top-0 w-px bg-current" style={{ bottom: "calc(50% + 6px)" }} />
          <svg
            width={branchWidth}
            height="7"
            viewBox={`0 0 ${branchWidth} 7`}
            fill="none"
            className={cx("absolute start-0", direction === "rtl" && "-scale-x-100")}
            style={{ top: "calc(50% - 6px)" }}
          >
            <path d={`M0.5 0 Q0.5 6 6.5 6 H${branchWidth - 0.5}`} stroke="currentColor" strokeWidth="1" />
          </svg>
          {node.nextKey != null && (
            <span className="absolute start-0 bottom-0 w-px bg-current" style={{ top: "calc(50% - 6px)" }} />
          )}
        </span>
      )}
      {expanded && (
        <span
          className="absolute -bottom-px w-px bg-current"
          style={{ insetInlineStart: axis(level - 1), top: "calc(50% + 8px)" }}
        />
      )}
    </span>
  );
}
