"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  RiArrowDownSLine,
  RiEyeLine,
  RiHeartPulseLine,
  RiUserLine,
  RiLogoutBoxRLine,
  RiMenuFoldLine,
  RiMenuLine,
  RiMenuUnfoldLine,
  RiNotification3Line,
  RiSettings3Line,
} from "@/lib/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Breadcrumb, BreadcrumbItem } from "@workspace/ui/components/base/breadcrumb/breadcrumb";
import { Drawer, DrawerBody, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Popover, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { useDirection } from "@workspace/ui/components/foundations/direction/direction";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { Toaster } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { initials } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import { usePlatformOrganizations, useUnreadNotificationCount } from "@workspace/api-client/hooks";

import { api, ApiError } from "@workspace/api-client/client";

import { useAuth } from "@/stores/auth-store";
import { PREVIEW_ROLES, previewRolePermissions, useTenantPreview } from "@/stores/preview-store";
import { type NavItem, SCHOOL_HEALTH_LABEL, isPlatformWorkspace, isSchoolOnlyAccess, requiredMyWorkPermission, titleFor, visibleSectionsForWorkspace, workspaceName } from "@/lib/navigation";
import { ContextSwitcher } from "@/components/context-switcher";
import { LinkButton } from "@/components/link-button";
import { AnnouncementBanner } from "@/components/announcement-banner";
import { GlobalSearch } from "@/components/global-search";
import { ThemeToggle } from "@/components/theme-toggle";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { roleChipStyle } from "@/lib/role-color";

function NavList({
  pathname,
  sections,
  collapsed = false,
}: {
  pathname: string;
  sections: ReturnType<typeof visibleSectionsForWorkspace>;
  collapsed?: boolean;
}) {
  // Collapsible groups: a group containing the active route always stays open.
  const [closedGroups, setClosedGroups] = useState<string[]>([]);

  useEffect(() => {
    try {
      const stored = JSON.parse(localStorage.getItem("dorcos-nav-groups") ?? "[]");
      if (Array.isArray(stored)) setClosedGroups(stored.filter((item) => typeof item === "string"));
    } catch {
      // Ignore corrupt storage; groups default to open.
    }
  }, []);

  const toggleGroup = (label: string) => {
    setClosedGroups((current) => {
      const next = current.includes(label)
        ? current.filter((item) => item !== label)
        : [...current, label];
      localStorage.setItem("dorcos-nav-groups", JSON.stringify(next));
      return next;
    });
  };

  // Longest matching href wins: "/platform" must not light up on "/platform/billing".
  const activeHref = sections
    .flatMap((section) => section.items)
    .map((item) => item.href)
    .filter((href) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`)))
    .sort((a, b) => b.length - a.length)[0];

  const isActive = (href: string) => href === activeHref;

  const renderLink = ({ href, label, icon: Icon }: NavItem) => {
    const active = isActive(href);
    const link = (
      <Link
        key={href}
        href={href}
        prefetch
        aria-label={collapsed ? label : undefined}
        aria-current={active ? "page" : undefined}
        className={cx(
          // Daylight language: pill rows on the lavender panel; the active
          // row is a solid Ink pill (the reference's black nav pill), and the
          // collapsed rail is a column of outlined circles.
          "group flex items-center rounded-full p-2 text-body-medium outline-none transition-[width,background-color] duration-300 ease-in-out motion-reduce:transition-none",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          // No gap when collapsed: with the label slot at max-w-0, a gap
          // would push the icon off-center inside the 36px circle.
          collapsed ? "size-9 shrink-0 justify-center gap-0" : "w-full gap-2",
          active
            ? "bg-text-primary text-background-primary-default shadow-sm"
            : collapsed
              ? "border border-border-button-default bg-background-primary-default text-text-secondary hover:bg-background-primary-hover"
              : "text-text-secondary hover:bg-background-primary-default hover:text-text-primary",
        )}
      >
        <Icon
          className={cx(
            "size-5 shrink-0 transition-colors",
            active
              ? "text-background-primary-default"
              : "text-foreground-icon-secondary group-hover:text-foreground-icon-primary",
          )}
          aria-hidden
        />
        {/* Collapsible label slot (dashboard sidebar pattern): the text
            blurs and shrinks away as the rail closes while the icon stays
            pinned, so rows never jump to center. */}
        <span
          className={cx(
            "flex min-w-0 items-center overflow-hidden transition-[max-width,opacity] duration-200 ease-out motion-reduce:transition-none",
            collapsed ? "max-w-0 opacity-0" : "max-w-full opacity-100",
          )}
        >
          <span className="truncate">{label}</span>
        </span>
      </Link>
    );
    if (!collapsed) return link;
    // Collapsed rail: the design system tooltip on hover/focus. The Link renders a
    // native anchor, which is already focusable, so it is the trigger
    // directly - wrapping it in Focusable only produced "child must be
    // focusable" warnings (react-aria can't see through the component).
    return (
      <TooltipTrigger key={href}>
        {link}
        <Tooltip placement="right">{label}</Tooltip>
      </TooltipTrigger>
    );
  };

  return (
    <nav aria-label="Main navigation" className={cx("flex flex-col", collapsed ? "gap-2" : "gap-3")}>
      {sections.map((section, index) => {
        const sectionActive = section.items.some((item) => isActive(item.href));
        // Collapsed mode has no group headers, so every group is listed.
        const open = collapsed || sectionActive || !closedGroups.includes(section.label);
        return (
          <div key={section.label} className="flex flex-col gap-0.5">
            {section.label === "" || collapsed ? (
              // Ungrouped section (e.g. school Dashboard): no header row.
              collapsed && index > 0 && <div className="mx-2 my-1.5 border-t border-separator-border" aria-hidden />
            ) : (
              <button
                type="button"
                onClick={() => toggleGroup(section.label)}
                aria-expanded={open}
                className="flex h-8 items-center justify-between gap-2 rounded-full px-3 text-caption-1-semibold text-text-tertiary outline-none transition-colors hover:bg-background-primary-default hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                <span className="truncate">{section.label}</span>
                <RiArrowDownSLine
                  className={cx("size-3.5 shrink-0 transition-transform duration-150", !open && "-rotate-90")}
                  aria-hidden
                />
              </button>
            )}
            {open && (
              <div className={cx("flex flex-col gap-0.5", collapsed && "items-center gap-2")}>
                {section.items.map(renderLink)}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

/**
 * Every area's rows stay mounted in one grid cell and cross-fade/slide in
 * place on a tab switch (dashboard sidebar pattern): panels travel a few
 * px in from the direction of their tab while fading, the leaving panel
 * goes quickly, and nothing below the list jumps.
 */
function AreaPanels({
  areas,
  activeId,
  pathname,
  collapsed = false,
}: {
  areas: { id: string; sections: ReturnType<typeof visibleSectionsForWorkspace> }[];
  activeId?: string;
  pathname: string;
  collapsed?: boolean;
}) {
  const direction = useDirection();
  const rtlSign = direction === "rtl" ? -1 : 1;
  const activeIndex = Math.max(
    0,
    areas.findIndex((area) => area.id === activeId),
  );
  return (
    <div className="grid">
      {areas.map((area, index) => {
        const isActive = area.id === activeId;
        // Inactive panels rest a few px toward their own side, so arriving
        // ones slide in from their tab's direction and leaving ones slide
        // back toward theirs.
        const side = (index - activeIndex) * rtlSign;
        return (
          <div
            key={area.id}
            inert={!isActive || undefined}
            className={cx(
              "col-start-1 row-start-1 flex min-w-0 flex-col transition-[opacity,transform] ease-out motion-reduce:transition-none",
              isActive
                ? "translate-x-0 opacity-100 duration-200"
                : side < 0
                  ? "-translate-x-2 opacity-0 duration-150"
                  : "translate-x-2 opacity-0 duration-150",
              !isActive && "pointer-events-none",
            )}
          >
            <NavList pathname={pathname} sections={area.sections} collapsed={collapsed} />
          </div>
        );
      })}
    </div>
  );
}

function NotificationBell() {
  const unread = useUnreadNotificationCount();
  const count = unread.data?.data ?? 0;
  return (
    <span className="relative inline-flex">
      <LinkButton
        href="/notifications"
        variant="secondary"
        size="small"
        iconOnly
        leadingIcon={RiNotification3Line}
        aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
      />
      {count > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -end-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-text-primary px-1 text-[10px] leading-4 font-semibold text-background-primary-default ring-2 ring-background-full"
        >
          {count > 9 ? "9+" : count}
        </span>
      )}
    </span>
  );
}

/**
 * Lets the platform operator preview a customer's modules without their
 * credentials: starts a time-limited support grant (scope "*") and switches
 * the shell to that tenant; the role dropdown only filters the menus shown.
 * The API still enforces the operator's real super_admin permissions.
 */
function TenantPreviewSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  // Field selectors, not the whole store: a role pick must not re-render the
  // shell for state this switcher does not show.
  const previewGrantId = useTenantPreview((state) => state.grantId);
  const previewTenantName = useTenantPreview((state) => state.tenantName);
  const previewExpiresAt = useTenantPreview((state) => state.expiresAt);
  const previewRoleId = useTenantPreview((state) => state.roleId);
  const isOperator = Boolean(user && isPlatformWorkspace(user.tenantSlug) && user.roles.includes("super_admin"));
  const organizations = usePlatformOrganizations(isOperator && !previewGrantId);
  const [tenantId, setTenantId] = useState<string | null>(null);

  const active =
    Boolean(previewGrantId && previewExpiresAt) && new Date(previewExpiresAt ?? 0).getTime() > Date.now();

  const start = useMutation({
    mutationFn: (id: string) =>
      api.createSupportAccessGrant({
        tenant_id: id,
        scopes: ["*"],
        reason: "Admin tenant preview from sidebar",
        expires_in_minutes: 480,
      }),
    onSuccess: ({ data }) => {
      useTenantPreview.getState().start({ id: data.id, tenantId: data.tenant_id, tenantName: data.organisation, expiresAt: data.expires_at });
      queryClient.clear();
      toast.success(`Previewing ${data.organisation}. You are using your admin credentials.`);
      router.push("/");
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to start tenant preview"),
  });

  const exit = () => {
    if (previewGrantId) api.revokeSupportAccessGrant(previewGrantId).catch(() => undefined);
    useTenantPreview.getState().exit();
    queryClient.clear();
    router.push("/platform");
  };

  if (!isOperator || collapsed) return null;

  if (active) {
    return (
      <div className="mx-1.5 mt-3 mb-3 flex flex-col gap-2 rounded-2xl border border-border-button-default bg-background-secondary-default p-3">
        <p className="text-caption-1-semibold text-text-tertiary">Tenant preview</p>
        <p className="truncate text-body-2-medium text-text-primary" title={previewTenantName ?? undefined}>
          {previewTenantName}
        </p>
        <Select
          label="View as role"
          selectedKey={previewRoleId}
          onSelectionChange={(key) => useTenantPreview.getState().setRole(String(key ?? "tenant_admin"))}
        >
          {PREVIEW_ROLES.map((role) => (
            <SelectItem key={role.id} id={role.id}>
              {role.label}
            </SelectItem>
          ))}
        </Select>
        <p className="text-caption-1-regular text-text-tertiary">
          Until {previewExpiresAt ? new Date(previewExpiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "-"}
        </p>
        <Button variant="secondary" size="small" onClick={exit}>
          Exit preview
        </Button>
      </div>
    );
  }

  const tenants = (organizations.data?.data ?? []).filter(
    (org) => org.slug !== "platform" && org.status === "active",
  );
  // Nothing to preview: an empty picker in the sidebar is just noise.
  if (tenants.length === 0) return null;
  return (
    <div className="mx-1.5 mt-3 mb-3 flex flex-col gap-2 rounded-2xl border border-dashed border-border-button-hover p-3">
      <Select
        label="Preview tenant"
        selectedKey={tenantId}
        onSelectionChange={(key) => setTenantId(key ? String(key) : null)}
      >
        {tenants.map((org) => (
          <SelectItem key={org.id} id={org.id}>
            {org.name}
          </SelectItem>
        ))}
      </Select>
      <Button
        variant="secondary"
        size="small"
        leadingIcon={RiEyeLine}
        disabled={!tenantId || organizations.isLoading || start.isPending}
        onClick={() => tenantId && start.mutate(tenantId)}
      >
        {start.isPending ? "Starting…" : "Preview modules"}
      </Button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuth((state) => state.user);
  const clear = useAuth((state) => state.clear);
  const setSession = useAuth((state) => state.setSession);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const queryClient = useQueryClient();
  const platformWorkspace = isPlatformWorkspace(user?.tenantSlug);
  const workspace = workspaceName(user?.tenantSlug);
  const navFade = useScrollFade();
  const previewGrantId = useTenantPreview((state) => state.grantId);
  const previewExpiresAt = useTenantPreview((state) => state.expiresAt);
  const previewRoleId = useTenantPreview((state) => state.roleId);
  const previewActive =
    Boolean(previewGrantId && previewExpiresAt) && new Date(previewExpiresAt ?? 0).getTime() > Date.now();
  // Module discovery: only modules the platform control plane reports as
  // effectively enabled for this tenant may appear in navigation. The API
  // middleware enforces the same rule, so this is UX, not the boundary.
  const { data: tenantModulesData } = useQuery({
    queryKey: ["tenant-modules", user?.tenantSlug],
    queryFn: () => api.tenantModules(),
    // The endpoint requires organization.manage; other roles would only get
    // a 403, so don't ask (navigation then falls back to permission filtering).
    enabled:
      Boolean(user) &&
      !platformWorkspace &&
      hasPermission(user?.permissions ?? [], PERMISSIONS.organizationManage),
    staleTime: 60_000,
  });
  const enabledModules = useMemo(
    () =>
      tenantModulesData
        ? tenantModulesData.data.modules
            .filter((m) => m.effective === true)
            .map((m) => String(m.code))
        : undefined,
    [tenantModulesData],
  );
  const sections = useMemo(
    () =>
      visibleSectionsForWorkspace(
        user?.permissions ?? [],
        user?.roles ?? [],
        user?.tenantSlug,
        previewActive ? previewRolePermissions(previewRoleId) : undefined,
        enabledModules,
      ),
    [user?.permissions, user?.roles, user?.tenantSlug, previewActive, previewRoleId, enabledModules],
  );
  const allItems = sections.flatMap((section) => section.items);
  // Segregated sidebar areas (dashboard-sidebar pattern): the tab
  // row switches between My Profile (HR sections) and Dorcas Health, and a
  // pick swaps the rows in place without navigating. The tab owning the
  // current route opens on navigation — a pick holds only for its page.
  // The platform console has a single area, so its tab row folds away.
  const inMyWorkArea = pathname.startsWith("/my-work");
  // School sections are the segregated management groups whose items
  // carry the school_health module marker (see NAV_SECTIONS).
  const isSchoolSection = (section: (typeof sections)[number]) =>
    section.items.some((item) => item.module === "school_health");
  const schoolSections = sections.filter(isSchoolSection);
  // School-only accounts (created from Dorcas Health → Users, e.g. a
  // pharmacy user) hold school permissions and nothing else: they get the
  // Dorcas Health area alone. Anyone with HRMS-side access keeps both.
  const effectivePermissions = previewActive
    ? previewRolePermissions(previewRoleId)
    : (user?.permissions ?? []);
  const schoolOnly = isSchoolOnlyAccess(effectivePermissions, schoolSections.length > 0);
  // A school-only account has no HR overview: land it on the school
  // dashboard instead of a page whose queries would all be rejected.
  useEffect(() => {
    if (schoolOnly && pathname === "/") router.replace("/my-work/dashboard");
  }, [schoolOnly, pathname, router]);
  const dataSections = schoolOnly
    ? []
    : sections.filter((section) => !isSchoolSection(section));
  const areas = [
    ...(dataSections.length > 0
      ? [
          {
            id: "data",
            label: "My Profile",
            icon: RiUserLine,
            sections: dataSections,
          },
        ]
      : []),
    ...(schoolSections.length > 0
      ? [
          {
            id: "school",
            label: SCHOOL_HEALTH_LABEL,
            icon: RiHeartPulseLine,
            sections: schoolSections,
          },
        ]
      : []),
  ];
  const ownerArea = inMyWorkArea ? "school" : "data";
  const [areaPick, setAreaPick] = useState<{
    area: string;
    pathname: string;
  } | null>(null);
  const activeAreaId =
    (areaPick?.pathname === pathname &&
    areas.some((area) => area.id === areaPick.area)
      ? areaPick.area
      : undefined) ??
    (areas.some((area) => area.id === ownerArea) ? ownerArea : areas[0]?.id);
  const pickArea = (id: string) => setAreaPick({ area: id, pathname });
  // Bottom bar holds the four most-used destinations of the current area;
  // everything else lives in the sheet, so the bar never scrolls sideways.
  const quickHrefs =
    !previewActive && isPlatformWorkspace(user?.tenantSlug)
      ? ["/platform", "/platform/organizations", "/platform/billing", "/platform/monitoring"]
      : inMyWorkArea || schoolOnly
        ? ["/my-work/dashboard", "/my-work/institutions", "/my-work/students", "/my-work/health-camps"]
        : ["/", "/employees", "/attendance", "/leave"];
  const quickItems = quickHrefs
    .map((href) => allItems.find((item) => item.href === href))
    .filter((item): item is NavItem => item !== undefined);
  // Longest matching quick href wins, mirroring the sidebar's active rule.
  let quickActiveIndex = -1;
  let quickActiveLength = -1;
  quickItems.forEach(({ href }, index) => {
    const matches = href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
    if (matches && href.length > quickActiveLength) {
      quickActiveIndex = index;
      quickActiveLength = href.length;
    }
  });
  const mobileItemCount = quickItems.length;
  // -1 hides the sliding pill on pages that live behind the Menu button.
  const mobileActiveIndex = quickActiveIndex;

  // Responsive sidebar: below 1280px it falls back to icon-only mode,
  // at/above 1280px it restores the persisted preference (icon + text,
  // unless the user collapsed it manually). Crossing the breakpoint in
  // either direction re-applies the rule; the manual toggle still works
  // within the current breakpoint.
  useEffect(() => {
    const compact = window.matchMedia("(max-width: 1279px)");
    const apply = () => {
      if (compact.matches) {
        setCollapsed(true);
      } else {
        setCollapsed(localStorage.getItem("dorcos-sidebar") === "collapsed");
      }
    };
    apply();
    compact.addEventListener("change", apply);
    return () => compact.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // The persisted session snapshots roles/permissions at login; refresh them
  // from the server so newly granted permissions (e.g. connect.use) appear
  // in navigation without forcing a re-login.
  useEffect(() => {
    let cancelled = false;
    const { accessToken, refreshToken, user: current } = useAuth.getState();
    if (!accessToken || !current) return;
    // Shared cache entry: the settings view reads the same ["auth","me"]
    // query, so this does not refetch it a second time.
    queryClient
      .fetchQuery({ queryKey: ["auth", "me"], queryFn: () => api.me() })
      .then((res) => {
        if (cancelled) return;
        const me = res.data;
        const same =
          me.permissions.length === current.permissions.length &&
          me.permissions.every((p) => current.permissions.includes(p)) &&
          me.roles.length === current.roles.length &&
          me.roles.every((r) => current.roles.includes(r));
        if (same) return;
        setSession(accessToken, refreshToken ?? "", {
          ...current,
          email: me.email,
          fullName: me.full_name,
          roles: me.roles,
          permissions: me.permissions,
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // Mount-only: one profile sync per shell mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem("dorcos-sidebar", next ? "collapsed" : "expanded");
  };

  const signOut = () => {
    // Best effort: revoke the refresh-token family server-side, then clear locally.
    api.logout().catch(() => undefined);
    clear();
    router.replace("/login");
  };

  return (
    <div className="flex min-h-dvh bg-background-full">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-background-primary-default focus:px-4 focus:py-2 focus:text-body-2-medium focus:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        Skip to content
      </a>
      <aside
        className={cx(
          "sticky top-3 ms-3 hidden h-[calc(100dvh-1.5rem)] shrink-0 flex-col overflow-hidden rounded-[28px] bg-background-secondary-default p-2 transition-[width] duration-200 ease-out [contain:layout_paint] will-change-[width] lg:flex",
          collapsed ? "w-[64px]" : "w-[264px]",
        )}
      >
        {/* The tab row sits at the very top of the panel (dashboard sidebar
            pattern), full width at the panel's 5px inset. */}
        <ContextSwitcher
          collapsed={collapsed}
          areas={areas}
          active={activeAreaId}
          onPick={pickArea}
        />

        <div
          className={cx(
            "flex items-center gap-3 px-1 pt-1",
            collapsed ? "flex-col" : "justify-between",
          )}
        >
          <div className={cx("flex min-w-0 items-center gap-3", collapsed && "justify-center")}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-text-primary text-body-medium text-background-primary-default">
              {workspace.charAt(0)}
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-title-3-semibold text-text-primary">{workspace}</p>
                <p className="truncate text-caption-1-regular text-text-tertiary">
                  {platformWorkspace && !previewActive
                    ? "Workforce platform"
                    : activeAreaId === "school"
                      ? SCHOOL_HEALTH_LABEL
                      : "My Profile"}
                </p>
              </div>
            )}
          </div>
          <TooltipTrigger>
            <Button
              variant="secondary"
              size="xs"
              iconOnly
              tabIndex={0}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              leadingIcon={collapsed ? RiMenuUnfoldLine : RiMenuFoldLine}
              onClick={toggleSidebar}
            />
            <Tooltip placement="right">
              {collapsed ? "Expand sidebar" : "Collapse sidebar"}
            </Tooltip>
          </TooltipTrigger>
        </div>

        <TenantPreviewSwitcher collapsed={collapsed} />

        <div className="relative mt-3 min-h-0 flex-1 px-1">
          <div
            onScroll={navFade.onScroll}
            className={cx(
              "h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-2",
              // Expanded: thin 8px scrollbar. Collapsed rail: no visible
              // scrollbar at all (dashboard sidebar pattern) so the
              // 60px panel stays centered — the scroll fade still signals
              // more content below, and wheel/trackpad scrolling works.
              collapsed
                ? "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                : "[scrollbar-width:thin] [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border-button-hover",
            )}
          >
            <AreaPanels areas={areas} activeId={activeAreaId} pathname={pathname} collapsed={collapsed} />
          </div>
          <ScrollFade progress={navFade.progress} surfaceClassName="from-background-secondary-default" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col px-3">
        <header className="sticky top-0 z-20 bg-background-full/80 pt-[env(safe-area-inset-top)] backdrop-blur">
          <div className="flex h-16 items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-text-primary text-body-2-medium text-background-primary-default lg:hidden">
                {workspace.charAt(0)}
              </span>
              <div className="min-w-0">
                <Breadcrumb aria-label="Breadcrumb" className="-ms-1">
                  {pathname !== "/" && <BreadcrumbItem href="/">Home</BreadcrumbItem>}
                  <BreadcrumbItem current>{titleFor(pathname)}</BreadcrumbItem>
                </Breadcrumb>
              </div>
            </div>
            <div className="hidden min-w-0 flex-1 md:block">
              <div className="mx-auto w-full max-w-md">
                <GlobalSearch />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <NotificationBell />
              <PopoverTrigger isOpen={userMenuOpen} onOpenChange={setUserMenuOpen}>
                <button
                  type="button"
                  tabIndex={0}
                  aria-label="Open user menu"
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  className="flex items-center gap-2 rounded-full px-1.5 py-1 outline-none transition-colors hover:bg-background-secondary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <Avatar size="md" color="blue" initials={initials(user?.fullName ?? "User")} />
                  <span className="hidden items-center gap-1 sm:flex">
                    <span className="text-body-2-medium text-text-primary">{user?.fullName}</span>
                    <RiArrowDownSLine aria-hidden className="size-4 text-text-tertiary" />
                  </span>
                </button>
                <Popover placement="bottom end" className="w-80 p-0" aria-label="User menu">
                  <div className="flex flex-col">
                    <div className="flex items-start gap-3 rounded-t-2xl bg-background-secondary-default px-4 py-4">
                      <Avatar size="lg" color="blue" initials={initials(user?.fullName ?? "User")} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-body-2-semibold text-text-primary">{user?.fullName ?? "User"}</p>
                        <p className="truncate text-caption-1-regular text-text-secondary">{user?.email ?? "Signed in"}</p>
                        {(user?.roles?.length ?? 0) > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {(user?.roles ?? []).map((role) => {
                              const s = roleChipStyle(role);
                              return (
                                <Chip key={role} variant="caption" color={s.color}>
                                  {role.replaceAll("_", " ")}
                                </Chip>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex flex-col gap-1 p-2">
                      <Link
                        href="/settings"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-3 rounded-[9999px] px-3 py-2.5 text-body-2-medium text-text-primary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        <span className="flex size-8 items-center justify-center rounded-[9999px] bg-background-secondary-default text-text-tertiary">
                          <RiSettings3Line aria-hidden className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block">Account settings</span>
                          <span className="block text-caption-1-regular text-text-tertiary">Profile, security & preferences</span>
                        </span>
                      </Link>
                      <button
                        type="button"
                        onClick={signOut}
                        className="flex w-full items-center gap-3 rounded-[9999px] px-3 py-2.5 text-left text-body-2-medium text-text-error-primary outline-none transition-colors hover:bg-background-tertiary-error focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        <span className="flex size-8 items-center justify-center rounded-[9999px] bg-background-tertiary-error text-text-error-primary">
                          <RiLogoutBoxRLine aria-hidden className="size-4" />
                        </span>
                        <span className="min-w-0">
                          <span className="block">Sign out</span>
                          <span className="block text-caption-1-regular text-text-error-primary/80">End your session</span>
                        </span>
                      </button>
                    </div>
                  </div>
                </Popover>
              </PopoverTrigger>
            </div>
          </div>
        </header>
        <main
          id="main-content"
          className={cx(
            "flex-1 pb-3",
            "pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-3",
          )}
        >
          {/* The lavender workspace: white module cards read as objects on it,
              the way the reference layers cards on its soft-blue panel. Fluid
              width on every device, no centered max-width column. */}
          <div className="min-h-full w-full rounded-[28px] bg-background-secondary-default p-3 sm:p-4 lg:p-5">
            <AnnouncementBanner />
            {children}
          </div>
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className={cx(
          "fixed inset-x-0 bottom-0 z-20 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden",
          // The drawer is the navigation while it is open; keeping the floating
          // bar above it overlaps the sheet content.
          menuOpen && "hidden",
        )}
      >
        <div className="mx-auto flex w-full max-w-md items-center gap-2">
          {mobileItemCount > 0 && (
            <div className="relative flex flex-1 items-stretch rounded-full border border-border-button-default bg-background-primary-default p-1 shadow-lg">
              {/* One sliding pill: transform only, on the compositor. Equal
                  min-w-0 flex items make the index arithmetic exact. */}
              <span
                aria-hidden
                className={cx(
                  "absolute inset-y-1 start-1 rounded-full bg-text-primary shadow-sm transition-transform duration-200 will-change-transform motion-reduce:transition-none",
                  mobileActiveIndex < 0 && "opacity-0",
                )}
                style={{
                  width: `calc((100% - 0.5rem) / ${mobileItemCount})`,
                  transform: `translateX(${Math.max(mobileActiveIndex, 0) * 100}%)`,
                  transitionTimingFunction: "cubic-bezier(0.77, 0, 0.175, 1)",
                }}
              />
              {quickItems.map(({ href, label, icon: Icon }, index) => {
                const active = index === quickActiveIndex;
                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      // Fixed height for both states: the bar never jumps when
                      // the label appears inside the active pill.
                      "relative z-10 flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-caption-2-medium outline-none",
                      "transition-[color,scale] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-colors",
                      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active ? "text-background-primary-default" : "text-text-secondary",
                    )}
                  >
                    <Icon className="size-5 shrink-0" aria-hidden />
                    {active && <span className="w-full truncate text-center">{label}</span>}
                  </Link>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            className={cx(
              "flex size-12 shrink-0 items-center justify-center rounded-full outline-none",
              "bg-button-primary text-text-white shadow-lg transition-[scale,opacity] duration-150 ease-out active:scale-95 motion-reduce:transition-none",
              "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              mobileItemCount === 0 && "ms-auto",
            )}
          >
            <RiMenuLine className="size-5" aria-hidden />
          </button>
        </div>
      </nav>

      <Drawer placement="bottom" isOpen={menuOpen} onOpenChange={setMenuOpen} aria-label="Navigation menu">
        <DrawerHeader title="Menu" />
        <DrawerBody>
          {/* Global search lives in the header on desktop (hidden below md);
              the mobile drawer is where phone users navigate, so search
              must be reachable here too instead of being desktop-only. */}
          <div className="mb-4">
            <GlobalSearch />
          </div>
          <TenantPreviewSwitcher />
          <ContextSwitcher areas={areas} active={activeAreaId} onPick={pickArea} />
          <AreaPanels areas={areas} activeId={activeAreaId} pathname={pathname} />
        </DrawerBody>
      </Drawer>

      <Toaster />
    </div>
  );
}

