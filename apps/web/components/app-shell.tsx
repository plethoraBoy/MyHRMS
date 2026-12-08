"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  RiCalendarCheckLine,
  RiDashboardLine,
  RiLogoutBoxRLine,
  RiMoonLine,
  RiSunLine,
  RiTeamLine,
} from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { cx } from "@workspace/ui/utils/cx";

import { useAuth } from "@/lib/auth-store";

const NAV = [
  { href: "/", label: "Overview", icon: RiDashboardLine },
  { href: "/employees", label: "Employees", icon: RiTeamLine },
  { href: "/leave", label: "Leave", icon: RiCalendarCheckLine },
];

function titleFor(pathname: string): string {
  if (pathname.startsWith("/employees")) return "Employees";
  if (pathname.startsWith("/leave")) return "Leave";
  return "Overview";
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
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

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const user = useAuth((state) => state.user);
  const clear = useAuth((state) => state.clear);

  const signOut = () => {
    clear();
    router.replace("/login");
  };

  const nav = (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex items-center gap-3 rounded-xl px-3 py-2 text-body-medium transition-colors outline-none",
              "focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              active
                ? "bg-background-secondary-hover text-text-primary"
                : "text-text-secondary hover:bg-background-secondary-default hover:text-text-primary",
            )}
          >
            <Icon className="size-5 shrink-0" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-background-full">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-e border-separator-border bg-background-primary-default p-4 lg:flex">
        <div className="flex items-center gap-3 px-2 py-3">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent-950 text-body-medium text-text-white">
            D
          </span>
          <div className="min-w-0">
            <p className="truncate text-title-3-semibold text-text-primary">Dorcos HR</p>
            <p className="truncate text-caption-1-regular text-text-tertiary">
              Workforce platform
            </p>
          </div>
        </div>
        <div className="mt-4 flex-1">{nav}</div>
        <div className="border-t border-separator-border pt-3">
          <div className="flex items-center gap-3 px-2 py-2">
            <Avatar size="sm" initials={initials(user?.fullName ?? "User")} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-body-2-medium text-text-primary">{user?.fullName}</p>
              <p className="truncate text-caption-1-regular text-text-tertiary">
                {user?.roles[0]?.replaceAll("_", " ") ?? "member"}
              </p>
            </div>
          </div>
          <Button
            variant="ghost"
            size="small"
            className="w-full justify-start"
            leadingIcon={RiLogoutBoxRLine}
            onClick={signOut}
          >
            Sign out
          </Button>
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
            <div className="flex items-center gap-1 overflow-x-auto">{nav}</div>
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
