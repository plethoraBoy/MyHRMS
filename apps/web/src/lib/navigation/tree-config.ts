import type {
  TreeSidebarBadge,
  TreeSidebarNode,
} from "@workspace/ui/components/patterns/tree-sidebar";

import type { NavSection } from "./items";

/**
 * Real queue counts keyed by nav href (approvals, low-stock alerts, …).
 * The shell fetches these from existing APIs and passes them in.
 */
export type NavCountMap = Record<string, number>;

/**
 * Badge semantics for the few destinations that carry a live queue count.
 * Peach = pending/action needed, mint = active/healthy stock state.
 */
function badgeForHref(href: string, counts: NavCountMap): TreeSidebarBadge | undefined {
  const count = counts[href];
  if (!count || count <= 0) return undefined;
  if (href === "/approvals") return { count, tone: "peach" };
  if (href === "/my-work/stock/low-stock") return { count, tone: "mint" };
  return { count, tone: "neutral" };
}

/**
 * Maps the app's permission-filtered navigation sections onto the reusable
 * data-driven TreeSidebar config.
 *
 * - Ungrouped sections (Dashboard) and sections narrowed to a single item
 *   render as standalone top-level links.
 * - Multi-item sections render as accordion groups with text-only children.
 * - Every href, permission and module rule stays owned by items.ts; this is
 *   presentation mapping only.
 */
export function sectionsToTreeNodes(
  sections: readonly NavSection[],
  counts: NavCountMap = {},
): TreeSidebarNode[] {
  const nodes: TreeSidebarNode[] = [];

  for (const section of sections) {
    if (section.label === "" || section.items.length === 1) {
      for (const item of section.items) {
        nodes.push({
          id: item.href,
          kind: "link",
          label: item.label,
          href: item.href,
          icon: item.icon,
          badge: badgeForHref(item.href, counts),
        });
      }
      continue;
    }

    nodes.push({
      id: `group:${section.label}`,
      kind: "group",
      label: section.label,
      icon: section.icon ?? section.items[0]?.icon,
      children: section.items.map((item) => ({
        id: item.href,
        label: item.label,
        href: item.href,
        // The expanded tree shows text-only children; the collapsed rail
        // falls back to these icons.
        icon: item.icon,
        badge: badgeForHref(item.href, counts),
      })),
    });
  }

  return nodes;
}
