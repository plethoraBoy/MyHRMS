"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  RiBookOpenLine,
  RiBriefcaseLine,
  RiCalendarCheckLine,
  RiDashboardLine,
  RiLogoutBoxRLine,
  RiMenuFoldLine,
  RiMenuUnfoldLine,
  RiMoneyDollarCircleLine,
  RiMoneyRupeeCircleLine,
  RiMoonLine,
  RiNotification3Line,
  RiPaletteLine,
  RiQuestionAnswerLine,
  RiSettings3Line,
  RiUserAddLine,
  RiSunLine,
  RiTeamLine,
  RiTimeLine,
  RiUserStarLine,
} from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { Toaster } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";
import { initials } from "@workspace/shared/format";
import { useUnreadNotificationCount } from "@workspace/api-client/hooks";

import { useAuth } from "@/lib/auth-store";
import { LinkButton } from "@/components/link-button";

// Hick's Law / Miller's Law: navigable in chunks of <=4, most-used first
// (Serial Position Effect puts Overview first and system settings last).
const NAV_SECTIONS: { label: string; items: { href: string; label: string; icon: typeof RiDashboardLine }[] }[] = [
  {
    label: "People",
    items: [
      { href: "/", label: "Overview", icon: RiDashboardLine },
      { href: "/employees", label: "Employees", icon: RiTeamLine },
      { href: "/onboarding", label: "Onboarding", icon: RiUserAddLine },
      { href: "/recruitment", label: "Recruitment", icon: RiBriefcaseLine },
    ],
  },
  {
    label: "Work",
    items: [
      { href: "/attendance", label: "Attendance", icon: RiTimeLine },
      { href: "/leave", label: "Leave", icon: RiCalendarCheckLine },
      { href: "/performance", label: "Performance", icon: RiUserStarLine },
      { href: "/learning", label: "Learning", icon: RiBookOpenLine },
    ],
  },
  {
    label: "Finance",
    items: [
      { href: "/payroll", label: "Payroll", icon: RiMoneyRupeeCircleLine },
      { href: "/expenses", label: "Expenses", icon: RiMoneyDollarCircleLine },
    ],
  },
  {
    label: "Workspace",
    items: [
      { href: "/servicedesk", label: "Service desk", icon: RiQuestionAnswerLine },
      { href: "/theme", label: "Theme", icon: RiPaletteLine },
      { href: "/settings", label: "Security", icon: RiSettings3Line },
    ],
  },
];

const NAV = NAV_SECTIONS.flatMap((section) => section.items);

function titleFor(pathname: string): string {
  if (pathname.startsWith("/employees")) return "Employees";
  if (pathname.startsWith("/onboarding")) return "Onboarding";
  if (pathname.startsWith("/recruitment")) return "Recruitment";
  if (pathname.startsWith("/attendance")) return "Attendance";
  if (pathname.startsWith("/performance")) return "Performance";
  if (pathname.startsWith("/learning")) return "Learning";
  if (pathname.startsWith("/leave")) return "Leave";
  if (pathname.startsWith("/payroll")) return "Payroll";
  if (pathname.startsWith("/expenses")) return "Expenses";
  if (pathname.startsWith("/servicedesk")) return "Service desk";
  if (pathname.startsWith("/notifications")) return "Notifications";
  if (pathname.startsWith("/theme")) return "Theme";
  if (pathname.startsWith("/settings")) return "Security";
  return "Overview";
}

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
      variant="ghost"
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
  collapsed = false,
  horizontal = false,
}: {
  pathname: string;
  collapsed?: boolean;
  horizontal?: boolean;
}) {
  const renderLink = ({ href, label, icon: Icon }: (typeof NAV)[number]) => {
    const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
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

  if (horizontal) {
    return (
      <nav aria-label="Main navigation" className="flex flex-row items-center gap-1">
        {NAV.map(renderLink)}
      </nav>
    );
  }

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-4">
      {NAV_SECTIONS.map((section, index) => (
        <div key={section.label} className="flex flex-col gap-1">
          {collapsed ? (
            index > 0 && <div className="mx-3 mb-1 border-t border-separator-border" aria-hidden />
          ) : (
            <p className="px-3 text-caption-1-semibold text-text-tertiary">{section.label}</p>
          )}
          {section.items.map(renderLink)}
        </div>
      ))}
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
        variant="ghost"
        size="small"
        iconOnly
        leadingIcon={RiNotification3Line}
        aria-label={count > 0 ? `Notifications, ${count} unread` : "Notifications"}
      />
      {count > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -end-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-accent-600 px-1 text-[10px] leading-4 font-semibold text-text-white"
        >
          {count > 9 ? "9+" : count}
        </span>
      )}
    </span>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuth((state) => state.user);
  const clear = useAuth((state) => state.clear);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem("dorcos-sidebar") === "collapsed");
  }, []);

  const toggleSidebar = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem("dorcos-sidebar", next ? "collapsed" : "expanded");
  };

  const signOut = () => {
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
        <div className={cx("flex items-center gap-3 px-2 py-3", collapsed && "justify-center px-0")}>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-950 text-body-medium text-text-white">
            D
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-title-3-semibold text-text-primary">Dorcos HR</p>
              <p className="truncate text-caption-1-regular text-text-tertiary">
                Workforce platform
              </p>
            </div>
          )}
        </div>

        <div className="mt-4 flex-1">
          <NavList pathname={pathname} collapsed={collapsed} />
        </div>

        <div className="flex flex-col gap-2 border-t border-separator-border pt-3">
          <TooltipTrigger>
            <Button
              variant={collapsed ? "ghost" : "secondary"}
              size="small"
              iconOnly={collapsed}
              className={cx(!collapsed && "w-full justify-start")}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              leadingIcon={collapsed ? RiMenuUnfoldLine : RiMenuFoldLine}
              onClick={toggleSidebar}
            >
              {!collapsed && "Collapse"}
            </Button>
            {collapsed && <Tooltip placement="right">Expand sidebar</Tooltip>}
          </TooltipTrigger>

          <div className={cx("flex items-center gap-3 px-2 py-2", collapsed && "justify-center px-0")}>
            <Avatar size="sm" initials={initials(user?.fullName ?? "User")} />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-2-medium text-text-primary">{user?.fullName}</p>
                <p className="truncate text-caption-1-regular text-text-tertiary">
                  {user?.roles[0]?.replaceAll("_", " ") ?? "member"}
                </p>
              </div>
            )}
          </div>

          <TooltipTrigger>
            <Button
              variant="ghost"
              size="small"
              iconOnly={collapsed}
              className={cx(!collapsed && "w-full justify-start")}
              aria-label="Sign out"
              leadingIcon={RiLogoutBoxRLine}
              onClick={signOut}
            >
              {!collapsed && "Sign out"}
            </Button>
            {collapsed && <Tooltip placement="right">Sign out</Tooltip>}
          </TooltipTrigger>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 border-b border-separator-border bg-background-primary-default/95 backdrop-blur">
          <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent-950 text-body-2-medium text-text-white lg:hidden">
                D
              </span>
              <div className="min-w-0">
                <p className="truncate text-caption-1-regular text-text-tertiary">Dorcos HR</p>
                <h1 className="truncate text-title-3-semibold text-text-primary">
                  {titleFor(pathname)}
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ThemeToggle />
              <NotificationBell />
              <div className="hidden items-center gap-2 sm:flex">
                <Avatar size="sm" initials={initials(user?.fullName ?? "User")} />
                <span className="text-body-2-medium text-text-secondary">{user?.fullName}</span>
              </div>
              <Button
                variant="ghost"
                size="small"
                iconOnly
                aria-label="Sign out"
                leadingIcon={RiLogoutBoxRLine}
                onClick={signOut}
                className="lg:hidden"
              />
            </div>
          </div>
          <div className="border-t border-separator-border px-2 py-2 lg:hidden">
            <div className="flex items-center gap-1 overflow-x-auto">
              <NavList pathname={pathname} horizontal />
            </div>
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
      <Toaster />
    </div>
  );
}
