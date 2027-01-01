"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { RiMoonLine, RiSunLine } from "@/lib/icons";

const THEME_KEY = "myhrms-theme";
const LEGACY_THEME_KEY = "dorcos-theme";

type Theme = "light" | "dark";

function readTheme(): Theme {
  if (typeof window === "undefined") return "light";
  const stored = localStorage.getItem(THEME_KEY) ?? localStorage.getItem(LEGACY_THEME_KEY);
  if (stored === "dark" || stored === "light") return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  localStorage.setItem(THEME_KEY, theme);
}

/**
 * Light/dark switch with a View Transitions clip-path reveal (inspired by the
 * animated theme toggler pattern). Falls back to an instant toggle when the
 * View Transitions API or reduced motion is active.
 *
 * Preference persists under `myhrms-theme` (legacy `dorcos-theme` fallback).
 * The root layout applies the class before paint, so there is no flash.
 */
export function ThemeToggle() {
  // The root layout script has already applied the correct class pre-paint;
  // seed state from it so the label never flashes the wrong mode.
  const [theme, setTheme] = useState<Theme>(() =>
    typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light",
  );
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const current = readTheme();
    setTheme(current);
    // Persist only an explicit preference; an unset value means "follow the
    // OS", and writing it on mount would freeze that first value forever.
    const stored = localStorage.getItem(THEME_KEY) ?? localStorage.getItem(LEGACY_THEME_KEY);
    if (stored === "dark" || stored === "light") applyTheme(current);
  }, []);

  const toggle = useCallback(async () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Fallback: instant toggle when View Transitions are unavailable.
    if (!document.startViewTransition || prefersReducedMotion) {
      applyTheme(next);
      setTheme(next);
      return;
    }

    const rect = buttonRef.current?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );

    await document.startViewTransition(() => {
      flushSync(() => {
        applyTheme(next);
        setTheme(next);
      });
    }).ready;

    // Animate the new view expanding from the toggle button (circle reveal).
    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${maxRadius}px at ${x}px ${y}px)`,
        ],
      },
      {
        duration: 450,
        easing: "ease-in-out",
        pseudoElement: "::view-transition-new(root)",
      },
    );
  }, [theme]);

  const dark = theme === "dark";

  return (
    <Button
      ref={buttonRef}
      variant="secondary"
      size="small"
      iconOnly
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      aria-pressed={dark}
      leadingIcon={dark ? RiSunLine : RiMoonLine}
      onClick={toggle}
    />
  );
}
