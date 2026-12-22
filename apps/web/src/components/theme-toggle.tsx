"use client";

import { useEffect, useState } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { RiMoonLine, RiSunLine } from "@/lib/icons";

/**
 * Light/dark switch. The preference persists under `myhrms-theme` (with the
 * legacy key as a fallback) and the first visit follows the OS preference.
 * The root layout applies the class before paint, so there is no flash.
 */
export function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("myhrms-theme") ?? localStorage.getItem("dorcos-theme");
    const isDark = stored
      ? stored === "dark"
      : window.matchMedia("(prefers-color-scheme: dark)").matches;
    setDark(isDark);
    document.documentElement.classList.toggle("dark", isDark);
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("myhrms-theme", next ? "dark" : "light");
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
