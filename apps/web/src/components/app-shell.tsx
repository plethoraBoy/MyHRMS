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
          "flex items-center gap-3 rounded-xl px-3 py-2 text-body-medium transition-colors outline-none",
          "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
          collapsed && "justify-center px-0",
          active
            ? "bg-background-secondary-hover text-text-primary"
            : "text-text-secondary hover:bg-background-secondary-default hover:text-text-primary",
        )}
      >
        <Icon className="size-5 shrink-0" aria-hidden />
        {!collapsed && label}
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
    <nav aria-label="Main navigation" className="flex flex-col gap-4">
      {sections.map((section, index) => {
        const sectionActive = section.items.some((item) => isActive(item.href));
        const open = sectionActive || !closedGroups.includes(section.label);
        return (
          <div key={section.label} className="flex flex-col gap-1">
            {collapsed ? (
              index > 0 && <div className="mx-3 mb-1 border-t border-separator-border" aria-hidden />
            ) : (
              <button
                type="button"
                onClick={() => toggleGroup(section.label)}
                aria-expanded={open}
                className="flex items-center justify-between gap-2 rounded-lg px-3 py-1 text-caption-1-semibold text-text-tertiary outline-none transition-colors hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
              >
                {section.label}
                <RiArrowDownSLine
                  className={cx("size-4 shrink-0 transition-transform", !open && "-rotate-90")}
                  aria-hidden
                />
              </button>
            )}
            {open && section.items.map(renderLink)}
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
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const platformWorkspace = isPlatformWorkspace(user?.tenantSlug);
  const workspace = workspaceName(user?.tenantSlug);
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
  const currentIsQuick = quickItems.some(({ href }) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href),
  );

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
        <div className={cx("flex items-center gap-2 px-2 py-2", collapsed ? "justify-center px-0" : "justify-end")}>
          <TooltipTrigger>
            <Button
              variant="secondary"
              size="small"
              iconOnly
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              leadingIcon={collapsed ? RiMenuUnfoldLine : RiMenuFoldLine}
              onClick={toggleSidebar}
            />
            <Tooltip placement="right">{collapsed ? "Expand sidebar" : "Collapse sidebar"}</Tooltip>
          </TooltipTrigger>
        </div>

        <div className={cx("flex items-center gap-3 px-2 pb-3", collapsed && "justify-center px-0")}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-950 text-body-medium text-text-white">
            {workspace.charAt(0)}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-title-3-semibold text-text-primary">{workspace}</p>
              <p className="truncate text-caption-1-regular text-text-tertiary">
                {platformWorkspace ? "Workforce platform" : "HR workspace"}
              </p>
            </div>
          )}
        </div>

        <TenantPreviewSwitcher collapsed={collapsed} />

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-2">
          <NavList pathname={pathname} sections={sections} collapsed={collapsed} />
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
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>

      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-20 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
      >
        <div className="mx-auto flex w-full max-w-md items-stretch gap-0.5 rounded-2xl border border-border-button-default bg-background-primary-default/85 p-1.5 shadow-lg backdrop-blur-xl">
          {quickItems.map(({ href, label, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-caption-2-medium outline-none transition-colors duration-150",
                  "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
                  active
                    ? "bg-button-primary text-text-white shadow-xs"
                    : "text-text-tertiary hover:bg-background-secondary-default hover:text-text-secondary",
                )}
              >
                <Icon className="size-5 shrink-0" aria-hidden />
                <span className="w-full truncate text-center">{label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            className={cx(
              "flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-caption-2-medium outline-none transition-colors duration-150",
              "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              currentIsQuick
                ? "text-text-tertiary hover:bg-background-secondary-default hover:text-text-secondary"
                : "bg-button-primary text-text-white shadow-xs",
            )}
          >
            <RiMenuLine className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate text-center">Menu</span>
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

