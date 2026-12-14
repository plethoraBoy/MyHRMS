"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  RiArrowDownSLine,
  RiEyeLine,
  RiLogoutBoxRLine,
  RiMenuFoldLine,
  RiMenuLine,
  RiMenuUnfoldLine,
  RiMoonLine,
  RiNotification3Line,
  RiSettings3Line,
  RiSunLine,
} from "@remixicon/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Breadcrumb, BreadcrumbItem } from "@workspace/ui/components/base/breadcrumb/breadcrumb";
import { Drawer, DrawerBody, DrawerHeader } from "@workspace/ui/components/base/drawer/drawer";
import { Popover, PopoverTrigger } from "@workspace/ui/components/base/popover/popover";
import { ScrollFade, useScrollFade } from "@workspace/ui/components/foundations/scroll-fade/scroll-fade";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { Toaster } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { initials } from "@workspace/shared/format";
import { usePlatformOrganizations, useUnreadNotificationCount } from "@workspace/api-client/hooks";

import { api, ApiError } from "@workspace/api-client/client";

import { useAuth } from "@/stores/auth-store";
import { PREVIEW_ROLES, previewRolePermissions, useTenantPreview } from "@/stores/preview-store";
import { type NavItem, isPlatformWorkspace, titleFor, visibleSectionsForWorkspace, workspaceName } from "@/lib/navigation";
import { LinkButton } from "@/components/link-button";
import { AnnouncementBanner } from "@/components/announcement-banner";
import { GlobalSearch } from "@/components/global-search";

function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("dorcos-theme");
    const isDark = stored === "dark";
    setDark(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("dorcos-theme", next ? "dark" : "light");
  };

  return (
    <Button
      variant="secondary"
      size="small"
      iconOnly
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      leadingIcon={dark ? RiSunLine : RiMoonLine}
      onClick={toggle}
    />
  );
}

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
        aria-label={collapsed ? label : undefined}
        aria-current={active ? "page" : undefined}
        className={cx(
          // BoardUI's own sidebar row: selected is a filled accent pill, not
          // an outlined one.
          "group flex items-center gap-2 rounded-2lg p-2 text-body-medium outline-none transition-colors",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          collapsed && "w-9 justify-center",
          active
            ? "bg-linear-to-b from-accent-500 to-accent-600 text-text-white shadow-nav-selected"
            : "text-text-secondary hover:bg-background-secondary-hover",
        )}
      >
        <Icon
          className={cx(
            "size-5 shrink-0 transition-colors",
            active
              ? "text-text-white"
              : "text-foreground-icon-secondary group-hover:text-foreground-icon-primary",
          )}
          aria-hidden
        />
        {!collapsed && <span className="truncate">{label}</span>}
      </Link>
    );
    if (!collapsed) return link;
    return (
      <TooltipTrigger key={href}>
        {link}
        <Tooltip placement="right">{label}</Tooltip>
      </TooltipTrigger>
    );
  };

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-3">
      {sections.map((section, index) => {
        const sectionActive = section.items.some((item) => isActive(item.href));
        // Collapsed mode has no group headers, so every group is listed.
        const open = collapsed || sectionActive || !closedGroups.includes(section.label);
        return (
          <div key={section.label} className="flex flex-col gap-0.5">
            {collapsed ? (
              index > 0 && <div className="mx-2 my-2 border-t border-separator-border" aria-hidden />
            ) : (
              <button
                type="button"
                onClick={() => toggleGroup(section.label)}
                aria-expanded={open}
                className="flex h-8 items-center justify-between gap-2 rounded-md px-2.5 text-caption-1-semibold text-text-tertiary outline-none transition-colors hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                <span className="truncate">{section.label}</span>
                <RiArrowDownSLine
                  className={cx("size-3.5 shrink-0 transition-transform duration-150", !open && "-rotate-90")}
                  aria-hidden
                />
              </button>
            )}
            {open && (
              <div className="flex flex-col gap-0.5">{section.items.map(renderLink)}</div>
            )}
          </div>
        );
      })}
    </nav>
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
          className="pointer-events-none absolute -end-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-accent-600 px-1 text-[10px] leading-4 font-semibold text-text-white ring-2 ring-background-primary-default"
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
  const preview = useTenantPreview();
  const isOperator = Boolean(user && isPlatformWorkspace(user.tenantSlug) && user.roles.includes("super_admin"));
  const organizations = usePlatformOrganizations(isOperator && !preview.grantId);
  const [tenantId, setTenantId] = useState<string | null>(null);

  const active =
    Boolean(preview.grantId && preview.expiresAt) && new Date(preview.expiresAt ?? 0).getTime() > Date.now();

  const start = useMutation({
    mutationFn: (id: string) =>
      api.createSupportAccessGrant({
        tenant_id: id,
        scopes: ["*"],
        reason: "Admin tenant preview from sidebar",
        expires_in_minutes: 480,
      }),
    onSuccess: ({ data }) => {
      preview.start({ id: data.id, tenantId: data.tenant_id, tenantName: data.organisation, expiresAt: data.expires_at });
      queryClient.clear();
      toast.success(`Previewing ${data.organisation}. You are using your admin credentials.`);
      router.push("/");
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to start tenant preview"),
  });

  const exit = () => {
    if (preview.grantId) api.revokeSupportAccessGrant(preview.grantId).catch(() => undefined);
    preview.exit();
    queryClient.clear();
    router.push("/platform");
  };

  if (!isOperator || collapsed) return null;

  if (active) {
    return (
      <div className="mx-2 mb-3 flex flex-col gap-2 rounded-xl border border-border-button-default bg-background-secondary-default p-3">
        <p className="text-caption-1-semibold text-text-tertiary">Tenant preview</p>
        <p className="truncate text-body-2-medium text-text-primary" title={preview.tenantName ?? undefined}>
          {preview.tenantName}
        </p>
        <Select
          label="View as role"
          selectedKey={preview.roleId}
          onSelectionChange={(key) => preview.setRole(String(key ?? "tenant_admin"))}
        >
          {PREVIEW_ROLES.map((role) => (
            <SelectItem key={role.id} id={role.id}>
              {role.label}
            </SelectItem>
          ))}
        </Select>
        <p className="text-caption-1-regular text-text-tertiary">
          Until {preview.expiresAt ? new Date(preview.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "-"}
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
    <div className="mx-2 mb-3 flex flex-col gap-2 rounded-xl border border-dashed border-border-button-hover p-3">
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
  const platformWorkspace = isPlatformWorkspace(user?.tenantSlug);
  const workspace = workspaceName(user?.tenantSlug);
  const navFade = useScrollFade();
  const preview = useTenantPreview();
  const previewActive =
    Boolean(preview.grantId && preview.expiresAt) && new Date(preview.expiresAt ?? 0).getTime() > Date.now();
  const sections = visibleSectionsForWorkspace(
    user?.permissions ?? [],
    user?.roles ?? [],
    user?.tenantSlug,
    previewActive ? previewRolePermissions(preview.roleId) : undefined,
  );
  const allItems = sections.flatMap((section) => section.items);
  // Bottom bar holds the four most-used destinations; everything else lives in
  // the sheet, so the bar never needs to scroll sideways.
  const quickHrefs = isPlatformWorkspace(user?.tenantSlug)
    ? ["/platform", "/platform/organizations", "/platform/billing", "/platform/monitoring"]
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

  useEffect(() => {
    const stored = localStorage.getItem("dorcos-sidebar");
    if (stored) {
      setCollapsed(stored === "collapsed");
    } else {
      // Laptops/tablets start compact; large desktops start expanded.
      setCollapsed(window.innerWidth < 1280);
    }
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
    api
      .me()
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
    <div className="flex min-h-screen bg-background-full">
      <aside
        className={cx(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-e border-separator-border bg-background-primary-default p-4 transition-[width] duration-200 ease-out lg:flex",
          collapsed ? "w-20" : "w-64",
        )}
      >
        <div
          className={cx(
            "flex items-center gap-3 pb-4",
            collapsed ? "flex-col" : "justify-between px-1",
          )}
        >
          <div className={cx("flex min-w-0 items-center gap-3", collapsed && "justify-center")}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-950 text-body-medium text-text-white">
              {workspace.charAt(0)}
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-title-3-semibold text-text-primary">{workspace}</p>
                <p className="truncate text-caption-1-regular text-text-tertiary">
                  {platformWorkspace ? "Workforce platform" : "HR workspace"}
                </p>
              </div>
            )}
          </div>
          <TooltipTrigger>
            <Button
              variant="secondary"
              size="xs"
              iconOnly
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              leadingIcon={collapsed ? RiMenuUnfoldLine : RiMenuFoldLine}
              onClick={toggleSidebar}
            />
            <Tooltip placement="right">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</Tooltip>
          </TooltipTrigger>
        </div>

        <TenantPreviewSwitcher collapsed={collapsed} />

        <div className="relative mt-2 min-h-0 flex-1">
          <div
            onScroll={navFade.onScroll}
            className="h-full overflow-y-auto overflow-x-hidden overscroll-contain pb-2"
          >
            <NavList pathname={pathname} sections={sections} collapsed={collapsed} />
          </div>
          <ScrollFade progress={navFade.progress} surfaceClassName="from-background-primary-default" />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-separator-border bg-background-primary-default/95 backdrop-blur">
          <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-950 text-body-2-medium text-text-white lg:hidden">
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
                  aria-label="Open user menu"
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  className="flex items-center gap-2 rounded-lg px-1.5 py-1 outline-none transition-colors hover:bg-background-secondary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                >
                  <Avatar size="md" color="blue" initials={initials(user?.fullName ?? "User")} />
                  <span className="hidden items-center gap-1 sm:flex">
                    <span className="text-body-2-medium text-text-primary">{user?.fullName}</span>
                    <RiArrowDownSLine aria-hidden className="size-4 text-text-tertiary" />
                  </span>
                </button>
                <Popover placement="bottom end" className="w-72" aria-label="User menu">
                  <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-3 pt-1">
                      <Avatar size="md" color="blue" initials={initials(user?.fullName ?? "User")} />
                      <div className="min-w-0">
                        <p className="truncate text-body-2-medium text-text-primary">{user?.fullName}</p>
                        <p className="truncate text-caption-1-regular text-text-secondary">{user?.email ?? "Signed in"}</p>
                        {(user?.roles.length ?? 0) > 0 ? (
                          <p className="truncate text-caption-1-regular text-text-tertiary">
                            {(user?.roles ?? []).map((role) => role.replaceAll("_", " ")).join(", ")}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    <div aria-hidden className="border-t border-separator-border" />
                    <Link
                      href="/settings"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-body-2-medium text-text-primary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    >
                      <RiSettings3Line aria-hidden className="size-4 shrink-0 text-text-tertiary" />
                      Account settings
                    </Link>
                    <div aria-hidden className="border-t border-separator-border" />
                    <button
                      type="button"
                      onClick={signOut}
                      className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-body-2-medium text-text-primary outline-none transition-colors hover:bg-background-secondary-hover focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                    >
                      <RiLogoutBoxRLine aria-hidden className="size-4 shrink-0 text-text-tertiary" />
                      Sign out
                    </button>
                  </div>
                </Popover>
              </PopoverTrigger>
            </div>
          </div>
        </header>
        <main className={cx("flex-1 p-4 sm:p-6 lg:p-8", "pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-8")}>
          <div className="mx-auto w-full max-w-7xl">
            <AnnouncementBanner />
            {children}
          </div>
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="mx-auto flex w-full max-w-md items-center gap-2">
          {mobileItemCount > 0 && (
            <div className="relative flex flex-1 items-stretch rounded-full bg-accent-950 p-1 shadow-lg">
              {/* One sliding pill: transform only, on the compositor. Equal
                  min-w-0 flex items make the index arithmetic exact. */}
              <span
                aria-hidden
                className={cx(
                  "absolute inset-y-1 start-1 rounded-full bg-text-white shadow-sm transition-transform duration-200 will-change-transform motion-reduce:transition-none",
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
                    aria-label={label}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      // Fixed height for both states: the bar never jumps when
                      // the label appears inside the active pill.
                      "relative z-10 flex h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-1 text-caption-2-medium outline-none",
                      "transition-[color,scale] duration-150 ease-out active:scale-[0.97] motion-reduce:transition-colors",
                      "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                      active ? "text-accent-950" : "text-text-white/65",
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
          <TenantPreviewSwitcher />
          <NavList pathname={pathname} sections={sections} />
        </DrawerBody>
      </Drawer>

      <Toaster />
    </div>
  );
}

