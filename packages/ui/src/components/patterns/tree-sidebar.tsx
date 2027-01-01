"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import type { ComponentProps, ComponentType, ReactNode } from "react";

import { ChevronRightSmall } from "@workspace/ui/components/foundations/icons/chevrons";
import { SidebarTooltip } from "@workspace/ui/components/base/tooltip/sidebar-tooltip";
import { cx } from "@workspace/ui/utils/cx";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type TreeSidebarIcon = ComponentType<{
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}>;

export type TreeSidebarBadgeTone = "neutral" | "peach" | "mint";

export interface TreeSidebarBadge {
  /** Numeric or short text count. Numbers above 99 render as "99+". */
  count: number | string;
  /** neutral = gray total, peach = pending/draft, mint = active/scheduled. */
  tone?: TreeSidebarBadgeTone;
}

/** Semantic tint for colored outline folder/category icons. */
export type TreeSidebarFolderTone = "neutral" | "orange" | "green" | "blue" | "purple";

interface TreeSidebarNodeBase {
  id: string;
  label: string;
  icon?: TreeSidebarIcon;
  badge?: TreeSidebarBadge;
}

/** A standalone top-level destination (Dashboard, Shop, Promote, …). */
export interface TreeSidebarLinkNode extends TreeSidebarNodeBase {
  kind?: "link";
  href: string;
  /** Show a trailing `>` drill chevron (sub-page affordance). */
  drill?: boolean;
  /** Tint the leading icon (folder/category accents). */
  folderTone?: TreeSidebarFolderTone;
}

/** A leaf inside an accordion group (text-only in the expanded tree). */
export interface TreeSidebarChildNode {
  id: string;
  label: string;
  href: string;
  /** Used by the collapsed icon rail; hidden in the expanded tree. */
  icon?: TreeSidebarIcon;
  badge?: TreeSidebarBadge;
  drill?: boolean;
}

/** A collapsible parent row with nested children. */
export interface TreeSidebarGroupNode extends TreeSidebarNodeBase {
  kind: "group";
  children: TreeSidebarChildNode[];
}

/** Muted 12px section label (e.g. "My scenes"). */
export interface TreeSidebarSectionNode {
  id: string;
  kind: "section";
  label: string;
}

/** Inline action row (e.g. "+ New Folder"). */
export interface TreeSidebarActionNode extends TreeSidebarNodeBase {
  kind: "action";
  onSelect?: () => void;
}

export type TreeSidebarNode =
  | TreeSidebarLinkNode
  | TreeSidebarGroupNode
  | TreeSidebarSectionNode
  | TreeSidebarActionNode;

/* -------------------------------------------------------------------------- */
/* Styling maps                                                               */
/* -------------------------------------------------------------------------- */

const BADGE_TONE_CLASS: Record<TreeSidebarBadgeTone, string> = {
  neutral: "bg-background-tertiary-default text-text-secondary",
  peach: "bg-status-orange-background text-status-orange-text",
  mint: "bg-status-lime-background text-status-lime-text",
};

const FOLDER_TONE_CLASS: Record<TreeSidebarFolderTone, string> = {
  neutral: "text-foreground-icon-tertiary",
  orange: "text-status-orange-text",
  green: "text-status-lime-text",
  blue: "text-status-blue-text",
  purple: "text-status-purple-text",
};

function TreeBadge({ badge }: { badge: TreeSidebarBadge }) {
  const value =
    typeof badge.count === "number" && badge.count > 99 ? "99+" : String(badge.count);
  return (
    <span
      className={cx(
        "flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-caption-1-semibold",
        BADGE_TONE_CLASS[badge.tone ?? "neutral"],
      )}
    >
      {value}
    </span>
  );
}

function TreeChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden
      className={cx(
        "size-4 shrink-0 text-foreground-icon-tertiary transition-transform duration-200 ease-out motion-reduce:transition-none",
        open ? "rotate-180" : "rotate-0",
        className,
      )}
    >
      <path
        d="M4 6.2 8 10.2 12 6.2"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Fallback glyph for rail entries that arrive without an icon. */
function DotIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden className={className}>
      <circle cx="10" cy="10" r="3.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/* Brand mark                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Compact geometric hexagon mark split into four quadrants — the sidebar's
 * reserved brand slot. Inherits `currentColor`; pass a className to size/tint.
 */
export function TreeSidebarMark({ className }: { className?: string }) {
  const hex = "24,3 42.2,13.5 42.2,34.5 24,45 5.8,34.5 5.8,13.5";
  return (
    <svg viewBox="0 0 48 48" role="img" aria-hidden className={cx("size-9 text-text-primary", className)}>
      <defs>
        <clipPath id="tree-sidebar-mark-hex">
          <polygon points={hex} />
        </clipPath>
      </defs>
      <g clipPath="url(#tree-sidebar-mark-hex)">
        <rect x="0" y="0" width="24" height="24" fill="currentColor" opacity="0.30" />
        <rect x="24" y="24" width="24" height="24" fill="currentColor" opacity="0.30" />
      </g>
      <polygon
        points={hex}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M24 4.5 V43.5 M6.5 24 H41.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export interface TreeSidebarBrandProps {
  /** Wordmark shown next to the mark when expanded. */
  wordmark?: ReactNode;
  /** Small muted line under the wordmark (workspace/area name). */
  subtitle?: ReactNode;
  collapsed?: boolean;
  className?: string;
  mark?: ReactNode;
}

export function TreeSidebarBrand({
  wordmark,
  subtitle,
  collapsed = false,
  className,
  mark,
}: TreeSidebarBrandProps) {
  return (
    <div className={cx("flex min-w-0 items-center", collapsed ? "justify-center" : "gap-3", className)}>
      {mark ?? <TreeSidebarMark />}
      {!collapsed && (wordmark || subtitle) ? (
        <div className="min-w-0">
          {wordmark ? (
            <p className="truncate text-body-semibold text-text-primary">{wordmark}</p>
          ) : null}
          {subtitle ? (
            <p className="truncate text-caption-1-regular text-text-tertiary">{subtitle}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Navigation tree                                                            */
/* -------------------------------------------------------------------------- */

export interface TreeSidebarNavProps {
  nodes: TreeSidebarNode[];
  /** Current pathname; used for longest-prefix active matching. */
  pathname?: string;
  /** Explicit active href; overrides pathname matching. */
  activeHref?: string;
  /** Icon-only rail mode. */
  collapsed?: boolean;
  /** localStorage key for persisted collapsed groups. */
  storageKey?: string;
  /** Called after any navigation click (e.g. to close a mobile drawer). */
  onNavigate?: () => void;
  "aria-label"?: string;
  className?: string;
}

interface RailEntry {
  key: string;
  label: string;
  href: string;
  Icon: TreeSidebarIcon;
  badge?: TreeSidebarBadge;
}

export function TreeSidebarNav({
  nodes,
  pathname,
  activeHref: activeHrefProp,
  collapsed = false,
  storageKey = "tree-sidebar:closed-groups",
  onNavigate,
  "aria-label": ariaLabel = "Main navigation",
  className,
}: TreeSidebarNavProps) {
  const panelId = useId();
  const [closedIds, setClosedIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      if (Array.isArray(stored)) {
        setClosedIds(stored.filter((value): value is string => typeof value === "string"));
      }
    } catch {
      // Corrupt storage falls back to all groups open.
    }
  }, [storageKey]);

  const toggleGroup = (id: string) => {
    setClosedIds((current) => {
      const next = current.includes(id)
        ? current.filter((value) => value !== id)
        : [...current, id];
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Storage may be unavailable (private mode); state still works.
      }
      return next;
    });
  };

  const allHrefs = useMemo(
    () =>
      nodes.flatMap((node) => {
        if (node.kind === "group") return node.children.map((child) => child.href);
        if (node.kind === "link") return [node.href];
        return [];
      }),
    [nodes],
  );

  // Longest matching href wins so "/platform" does not light up on "/platform/billing".
  const activeHref = useMemo(() => {
    if (activeHrefProp) return activeHrefProp;
    if (!pathname) return undefined;
    return allHrefs
      .filter((href) =>
        href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`),
      )
      .sort((a, b) => b.length - a.length)[0];
  }, [activeHrefProp, pathname, allHrefs]);

  const isActive = (href: string) => href === activeHref;

  /* ---------------------------- Collapsed rail --------------------------- */
  if (collapsed) {
    const blocks: RailEntry[][] = [];
    for (const node of nodes) {
      if (node.kind === "link") {
        blocks.push([
          { key: node.id, label: node.label, href: node.href, Icon: node.icon ?? DotIcon, badge: node.badge },
        ]);
      } else if (node.kind === "group") {
        blocks.push(
          node.children.map((child) => ({
            key: child.id,
            label: child.label,
            href: child.href,
            Icon: child.icon ?? node.icon ?? DotIcon,
            badge: child.badge,
          })),
        );
      } else if (node.kind === "action" && node.icon) {
        blocks.push([
          { key: node.id, label: node.label, href: "#", Icon: node.icon, badge: node.badge },
        ]);
      }
    }
    return (
      <nav aria-label={ariaLabel} className={cx("flex flex-col items-center", className)}>
        {blocks.map((entries, blockIndex) => (
          <div key={blockIndex} className="flex flex-col items-center gap-1">
            {blockIndex > 0 && <div className="my-1.5 h-px w-6 bg-separator-border" aria-hidden />}
            {entries.map(({ key, label, href, Icon, badge }) => {
              const active = isActive(href);
              return (
                <SidebarTooltip key={key} label={label} placement="right">
                  <Link
                    href={href}
                    aria-label={label}
                    title={label}
                    aria-current={active ? "page" : undefined}
                    onClick={onNavigate}
                    className={cx(
                      "relative flex size-10 items-center justify-center rounded-full outline-none transition-colors duration-150 motion-reduce:transition-none",
                      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active
                        ? "bg-background-primary-default text-text-primary shadow-sm"
                        : "text-foreground-icon-tertiary hover:bg-background-primary-default/70 hover:text-foreground-icon-primary",
                    )}
                  >
                    <Icon className="size-5 shrink-0" aria-hidden />
                    {badge ? (
                      <span
                        aria-hidden
                        className="absolute end-2 top-2 size-2 rounded-full bg-status-orange-text ring-2 ring-background-primary-hover"
                      />
                    ) : null}
                  </Link>
                </SidebarTooltip>
              );
            })}
          </div>
        ))}
      </nav>
    );
  }

  /* ----------------------------- Expanded tree --------------------------- */
  return (
    <nav aria-label={ariaLabel} className={cx("flex flex-col", className)}>
      <ul className="flex flex-col gap-1">
        {nodes.map((node) => {
          /* ---- Muted section label ---- */
          if (node.kind === "section") {
            return (
              <li key={node.id} className="px-3 pb-1 pt-5 first:pt-1">
                <p className="text-caption-1-semibold text-text-tertiary">{node.label}</p>
              </li>
            );
          }

          /* ---- Inline action row (+ New Folder) ---- */
          if (node.kind === "action") {
            const Icon = node.icon;
            return (
              <li key={node.id}>
                <button
                  type="button"
                  onClick={node.onSelect}
                  className={cx(
                    "group flex min-h-11 w-full items-center gap-3 rounded-full px-3 py-2 text-start outline-none transition-colors duration-150 motion-reduce:transition-none",
                    "text-text-tertiary hover:bg-background-primary-default/60 hover:text-text-primary",
                    "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  )}
                >
                  {Icon ? (
                    <Icon
                      className="size-5 shrink-0 text-foreground-icon-tertiary group-hover:text-foreground-icon-primary"
                      aria-hidden
                    />
                  ) : (
                    <span
                      aria-hidden
                      className="flex size-5 shrink-0 items-center justify-center text-foreground-icon-tertiary group-hover:text-foreground-icon-primary"
                    >
                      <svg viewBox="0 0 20 20" className="size-4">
                        <path
                          d="M10 4v12M4 10h12"
                          stroke="currentColor"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                        />
                      </svg>
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate text-body-medium">{node.label}</span>
                </button>
              </li>
            );
          }

          /* ---- Collapsible parent group ---- */
          if (node.kind === "group") {
            const groupActive = node.children.some((child) => isActive(child.href));
            // A group containing the active route can never be collapsed away.
            const open = groupActive || !closedIds.includes(node.id);
            const Icon = node.icon;
            return (
              <li key={node.id}>
                <button
                  type="button"
                  onClick={() => toggleGroup(node.id)}
                  aria-expanded={open}
                  aria-controls={`${panelId}-${node.id}`}
                  className={cx(
                    "group flex min-h-11 w-full items-center gap-3 rounded-full px-3 py-2 text-start outline-none transition-colors duration-150 motion-reduce:transition-none",
                    "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                    groupActive
                      ? "bg-background-secondary-default/70 text-text-primary"
                      : "text-text-tertiary hover:bg-background-primary-default/60 hover:text-text-primary",
                  )}
                >
                  {Icon ? (
                    <Icon
                      className={cx(
                        "size-5 shrink-0",
                        groupActive
                          ? "text-foreground-icon-primary"
                          : "text-foreground-icon-tertiary group-hover:text-foreground-icon-primary",
                      )}
                      aria-hidden
                    />
                  ) : null}
                  <span
                    className={cx(
                      "min-w-0 flex-1 truncate",
                      groupActive ? "text-body-semibold text-text-primary" : "text-body-medium",
                    )}
                  >
                    {node.label}
                  </span>
                  {node.badge ? <TreeBadge badge={node.badge} /> : null}
                  <TreeChevron open={open} />
                </button>

                {/* Smooth height expand/collapse (grid-rows trick). */}
                <div
                  id={`${panelId}-${node.id}`}
                  className={cx(
                    "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                    open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
                  )}
                >
                  <div className="overflow-hidden">
                    {/* Submenu: compact, indented inside the parent group. */}
                    <div className="relative mt-0.5 flex flex-col gap-0.5 pb-1 ps-1">
                      {/* Continuous 1px rail dropping from the parent icon center. */}
                      <span
                        aria-hidden
                        className="pointer-events-none absolute bottom-4 start-[21px] top-1 w-px bg-separator-border"
                      />
                      {node.children.map((child) => {
                        const active = isActive(child.href);
                        return (
                          <div key={child.id} className="relative">
                            {/* Curved branch from rail to child row. */}
                            <span
                              aria-hidden
                              className="pointer-events-none absolute start-[21px] top-1/2 h-3.5 w-3.5 -translate-y-full rounded-bl-[7px] border-b border-s border-separator-border"
                            />
                            <Link
                              href={child.href}
                              prefetch
                              aria-current={active ? "page" : undefined}
                              onClick={onNavigate}
                              className={cx(
                                "relative ms-9 flex min-h-9 items-center gap-2 rounded-full border px-3 py-1.5 outline-none transition-all duration-150 motion-reduce:transition-none",
                                "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                                active
                                  ? "border-separator-border bg-background-primary-default text-text-primary shadow-[0_2px_8px_rgba(0,0,0,0.04)]"
                                  : "border-transparent text-text-tertiary hover:bg-background-primary-default/60 hover:text-text-secondary",
                              )}
                            >
                              <span
                                className={cx(
                                  "min-w-0 flex-1 truncate",
                                  active
                                    ? "text-caption-1-semibold text-text-primary"
                                    : "text-caption-1-medium",
                                )}
                              >
                                {child.label}
                              </span>
                              {child.badge ? <TreeBadge badge={child.badge} /> : null}
                              {child.drill ? (
                                <ChevronRightSmall className="size-3.5 shrink-0 text-foreground-icon-quaternary" />
                              ) : null}
                            </Link>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </li>
            );
          }

          /* ---- Standalone link ---- */
          const linkNode = node as TreeSidebarLinkNode;
          const Icon = linkNode.icon;
          const active = isActive(linkNode.href);
          return (
            <li key={linkNode.id}>
              <Link
                href={linkNode.href}
                prefetch
                aria-current={active ? "page" : undefined}
                onClick={onNavigate}
                className={cx(
                  "group flex min-h-11 items-center gap-3 rounded-full px-3 py-2 outline-none transition-all duration-150 motion-reduce:transition-none",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  active
                    ? "bg-background-primary-default text-text-primary shadow-sm"
                    : "text-text-tertiary hover:bg-background-primary-default/60 hover:text-text-primary",
                )}
              >
                {Icon ? (
                  <Icon
                    className={cx(
                      "size-5 shrink-0",
                      linkNode.folderTone
                        ? FOLDER_TONE_CLASS[linkNode.folderTone]
                        : active
                          ? "text-foreground-icon-primary"
                          : "text-foreground-icon-tertiary group-hover:text-foreground-icon-secondary",
                    )}
                    aria-hidden
                  />
                ) : null}
                <span
                  className={cx(
                    "min-w-0 flex-1 truncate",
                    active ? "text-body-semibold text-text-primary" : "text-body-medium",
                  )}
                >
                  {linkNode.label}
                </span>
                {linkNode.badge ? <TreeBadge badge={linkNode.badge} /> : null}
                {linkNode.drill ? (
                  <ChevronRightSmall className="size-4 shrink-0 text-foreground-icon-quaternary" />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

﻿
// -------------------------------------------------------------------------- */
// Composable primitives (shadcn-inspired structure, Daylight-styled)         */
// -------------------------------------------------------------------------- */

export function TreeSidebarHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-header" data-sidebar="header" className={cx("flex flex-col gap-2 p-2", className)} {...props} />;
}

export function TreeSidebarContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cx("flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overflow-x-hidden", className)}
      {...props}
    />
  );
}

export function TreeSidebarFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-footer" data-sidebar="footer" className={cx("flex flex-col gap-2 p-2", className)} {...props} />;
}

export function TreeSidebarSeparator({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-separator" data-sidebar="separator" aria-hidden className={cx("mx-2 h-px bg-separator-border", className)} {...props} />;
}

export function TreeSidebarGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-group" data-sidebar="group" className={cx("relative flex w-full min-w-0 flex-col p-2", className)} {...props} />;
}

export function TreeSidebarGroupLabel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={cx("flex h-8 shrink-0 items-center rounded-full px-2 text-caption-1-semibold text-text-tertiary", className)}
      {...props}
    />
  );
}

export function TreeSidebarGroupAction({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="sidebar-group-action"
      data-sidebar="group-action"
      className={cx(
        "absolute end-3 top-3.5 flex aspect-square w-5 items-center justify-center rounded-full p-0 text-foreground-icon-tertiary outline-none transition-colors hover:bg-background-primary-default hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        className,
      )}
      {...props}
    />
  );
}

export function TreeSidebarGroupContent({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-group-content" data-sidebar="group-content" className={cx("w-full text-caption-1-regular", className)} {...props} />;
}

export function TreeSidebarMenu({ className, ...props }: ComponentProps<"ul">) {
  return <ul data-slot="sidebar-menu" data-sidebar="menu" className={cx("flex w-full min-w-0 flex-col gap-1", className)} {...props} />;
}

export function TreeSidebarMenuItem({ className, ...props }: ComponentProps<"li">) {
  return <li data-slot="sidebar-menu-item" data-sidebar="menu-item" className={cx("group/menu-item relative", className)} {...props} />;
}

export interface TreeSidebarMenuButtonProps extends ComponentProps<"button"> {
  isActive?: boolean;
  size?: "default" | "sm";
}

export function TreeSidebarMenuButton({ className, isActive, size = "default", ...props }: TreeSidebarMenuButtonProps) {
  return (
    <button
      type="button"
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-active={isActive || undefined}
      data-size={size}
      className={cx(
        "peer/menu-button flex w-full items-center gap-3 overflow-hidden rounded-full px-3 text-start text-body-medium outline-none transition-colors duration-150 motion-reduce:transition-none",
        "text-text-tertiary hover:bg-background-primary-default/60 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
        "data-[active=true]:bg-background-secondary-default/70 data-[active=true]:text-text-primary data-[active=true]:font-semibold",
        size === "sm" ? "min-h-9 py-1.5 text-caption-1-medium" : "min-h-11 py-2",
        className,
      )}
      {...props}
    />
  );
}

export function TreeSidebarMenuAction({ className, showOnHover, ...props }: ComponentProps<"button"> & { showOnHover?: boolean }) {
  return (
    <button
      type="button"
      data-slot="sidebar-menu-action"
      data-sidebar="menu-action"
      className={cx(
        "absolute end-1 top-1.5 flex aspect-square w-5 items-center justify-center rounded-full p-0 text-foreground-icon-tertiary outline-none transition-colors hover:bg-background-primary-default hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        showOnHover && "md:opacity-0 group-hover/menu-item:opacity-100 peer-data-[active=true]/menu-button:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

export function TreeSidebarMenuBadge({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cx("pointer-events-none ms-auto flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-caption-1-semibold", className)}
      {...props}
    />
  );
}

export function TreeSidebarMenuSub({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cx("mx-3.5 flex min-w-0 translate-x-px flex-col gap-0.5 border-s border-separator-border px-2.5 py-0.5", className)}
      {...props}
    />
  );
}

export function TreeSidebarMenuSubItem({ className, ...props }: ComponentProps<"li">) {
  return <li data-slot="sidebar-menu-sub-item" data-sidebar="menu-sub-item" className={cx("group/menu-sub-item relative", className)} {...props} />;
}

export interface TreeSidebarMenuSubButtonProps extends ComponentProps<"a"> {
  isActive?: boolean;
  size?: "sm" | "md";
}

export function TreeSidebarMenuSubButton({ className, isActive, size = "md", ...props }: TreeSidebarMenuSubButtonProps) {
  return (
    <a
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-active={isActive || undefined}
      data-size={size}
      className={cx(
        "flex min-h-9 min-w-0 -translate-x-px items-center gap-2 overflow-hidden rounded-full px-2.5 py-1.5 text-caption-1-medium text-text-tertiary outline-none transition-colors hover:bg-background-primary-default/60 hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring",
        "data-[active=true]:bg-background-primary-default data-[active=true]:text-text-primary data-[active=true]:text-caption-1-semibold data-[active=true]:shadow-[0_2px_8px_rgba(0,0,0,0.04)]",
        size === "sm" && "min-h-8 py-1 text-caption-2-medium",
        className,
      )}
      {...props}
    />
  );
}

export function TreeSidebarRail({ onClick, className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="sidebar-rail"
      data-sidebar="rail"
      aria-label="Toggle sidebar"
      tabIndex={-1}
      onClick={onClick}
      title="Toggle sidebar"
      className={cx(
        "absolute inset-y-0 z-20 hidden w-4 -translate-x-1/2 transition-all ease-linear after:absolute after:inset-y-0 after:start-1/2 after:w-[2px] hover:after:bg-separator-border group-data-[side=left]:-end-4 group-data-[side=right]:start-0 sm:flex",
        className,
      )}
      {...props}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Full sidebar shell (container + brand slot + scroll region)               */
/* -------------------------------------------------------------------------- */

export interface TreeSidebarProps extends TreeSidebarNavProps {
  /** Brand slot content; use <TreeSidebarBrand /> or a custom mark/wordmark. */
  brand?: ReactNode;
  /** Content under the brand (switchers, workspace picker, …). */
  header?: ReactNode;
  /** Pinned footer (collapse toggle, user card, …). */
  footer?: ReactNode;
  /** Extra classes for the <aside> surface. */
  className?: string;
  /** Extra classes for the scroll region wrapping the nav. */
  scrollClassName?: string;
}

/**
 * Standalone data-driven sidebar: off-white surface, 24px horizontal padding,
 * generous top spacing, seamless edge and an internal scroll region.
 * Compose with TreeSidebarNav's node config, or pass `nodes` directly.
 */
export function TreeSidebar({
  brand,
  header,
  footer,
  className,
  scrollClassName,
  collapsed = false,
  ...navProps
}: TreeSidebarProps) {
  return (
    <aside
      className={cx(
        "sticky top-0 flex h-dvh w-[260px] shrink-0 flex-col overflow-hidden bg-background-primary-hover transition-[width] duration-200 ease-out motion-reduce:transition-none",
        collapsed && "w-[84px]",
        className,
      )}
    >
      {brand ? (
        <div className={cx("shrink-0 px-6 pt-7", collapsed && "px-3")}>{brand}</div>
      ) : null}
      {header ? (
        <div className={cx("shrink-0 px-4 pt-4", collapsed && "px-2")}>{header}</div>
      ) : null}
      <div
        className={cx(
          "min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-5",
          "[scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border-button-default",
          collapsed && "px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          scrollClassName,
        )}
      >
        <TreeSidebarNav collapsed={collapsed} {...navProps} />
      </div>
      {footer ? (
        <div className={cx("shrink-0 border-t border-separator-border p-3", collapsed && "p-2")}>
          {footer}
        </div>
      ) : null}
    </aside>
  );
}
