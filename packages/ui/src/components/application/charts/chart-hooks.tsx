"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { downloadCsv, toCsv } from "@workspace/shared/format";

import type { ChartPeriod } from "./chart-types";

/* ------------------------------------------------------------------ */
/* Visibility / filters                                                */
/* ------------------------------------------------------------------ */

export function useSeriesVisibility(keys: string[], initiallyHidden: string[] = []) {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set(initiallyHidden));

  const toggle = useCallback((key: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const visible = useMemo(() => keys.filter((key) => !hidden.has(key)), [keys, hidden]);

  return { hidden, toggle, visible, isVisible: (key: string) => !hidden.has(key) };
}

export function useChartFilters<T extends string>(categories: T[], initial?: T) {
  const [active, setActive] = useState<T | "all">(initial ?? "all");
  const [sort, setSort] = useState<"value" | "label">("value");
  return { active, setActive, sort, setSort, categories };
}

export function useChartPeriod(initial: ChartPeriod = "month") {
  const [period, setPeriod] = useState<ChartPeriod>(initial);
  return { period, setPeriod };
}

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */

/** Tracks the app's `.dark` class without duplicating color values. */
export function useChartTheme(): "light" | "dark" {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setTheme(root.classList.contains("dark") ? "dark" : "light");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return theme;
}

/* ------------------------------------------------------------------ */
/* Dimensions                                                          */
/* ------------------------------------------------------------------ */

/** Width of a container, for charts drawn with plain SVG instead of Recharts. */
export function useChartDimensions(ref: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [ref]);

  return width;
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export interface ChartExportOptions {
  /** File name without extension. */
  filename: string;
  /** Rows to write as CSV; header row included when `csvHeader` is set. */
  csvRows?: unknown[][];
  csvHeader?: string[];
  /** Container holding the chart's <svg>, for PNG export. */
  containerRef?: RefObject<HTMLElement | null>;
}

function inlineCssVars(markup: string): string {
  const rootStyle = getComputedStyle(document.documentElement);
  return markup.replaceAll(/var\((--[a-z0-9-]+)\)/gi, (_, name: string) => {
    return rootStyle.getPropertyValue(name).trim() || "transparent";
  });
}

function saveDataUrl(filename: string, url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
}

/** CSV and (vector-derived) PNG export shared by every chart. */
export function useChartExport({ filename, csvRows, csvHeader, containerRef }: ChartExportOptions) {
  const exportCsv = useCallback(() => {
    if (!csvRows?.length || !csvHeader?.length) return false;
    downloadCsv(`${filename}.csv`, toCsv(csvHeader, csvRows));
    return true;
  }, [csvRows, csvHeader, filename]);

  const exportPng = useCallback(async () => {
    const container = containerRef?.current;
    const svg = container?.querySelector("svg");
    if (!svg) return false;

    const rect = svg.getBoundingClientRect();
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const clone = svg.cloneNode(true) as SVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", String(width));
    clone.setAttribute("height", String(height));

    const markup = inlineCssVars(new XMLSerializer().serializeToString(clone));
    const image = new Image();
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;

    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Unable to render chart image"));
      image.src = svgUrl;
    });

    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const context = canvas.getContext("2d");
    if (!context) return false;
    context.scale(scale, scale);
    const surface = getComputedStyle(document.documentElement)
      .getPropertyValue("--color-background-primary-default")
      .trim();
    if (surface) {
      context.fillStyle = surface;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    saveDataUrl(`${filename}.png`, canvas.toDataURL("image/png"));
    return true;
  }, [containerRef, filename]);

  return { exportCsv, exportPng };
}

/** Container ref plus a stable id, used by charts that export themselves. */
export function useChartContainerRef() {
  return useRef<HTMLDivElement | null>(null);
}
