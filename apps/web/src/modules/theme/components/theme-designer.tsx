"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RiCheckLine, RiClipboardLine, RiRefreshLine } from "@/lib/icons";

import { Accordion, AccordionItem } from "@workspace/ui/components/base/accordion/accordion";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { ColorWell } from "@workspace/ui/components/base/color-picker/color-picker";
import { Slider } from "@workspace/ui/components/base/slider/slider";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { cx } from "@workspace/ui/utils/cx";

import { ComponentGallery } from "./component-gallery";
import { BlocksGallery } from "./blocks-gallery";
import { ChartsGallery } from "./charts-gallery";

interface Token {
  key: string;
  label: string;
  fallback: string;
  kind: "color" | "radius";
}

const GROUPS: { title: string; tokens: Token[] }[] = [
  {
    title: "Brand",
    tokens: [
      { key: "--color-accent-500", label: "Accent 500", fallback: "#3b82f6", kind: "color" },
      { key: "--color-accent-600", label: "Accent 600", fallback: "#2563eb", kind: "color" },
      { key: "--color-accent-950", label: "Brand deep", fallback: "#172554", kind: "color" },
      { key: "--color-button-primary", label: "Primary action", fallback: "#3b82f6", kind: "color" },
    ],
  },
  {
    title: "Surfaces",
    tokens: [
      { key: "--color-background-full", label: "Page ground", fallback: "#f8fafc", kind: "color" },
      { key: "--color-background-primary-default", label: "Surface", fallback: "#ffffff", kind: "color" },
      { key: "--color-background-secondary-default", label: "Subtle surface", fallback: "#f1f5f9", kind: "color" },
    ],
  },
  {
    title: "Text & borders",
    tokens: [
      { key: "--color-text-primary", label: "Text primary", fallback: "#0f172a", kind: "color" },
      { key: "--color-text-secondary", label: "Text secondary", fallback: "#64748b", kind: "color" },
      { key: "--color-border-button-default", label: "Border", fallback: "#e2e8f0", kind: "color" },
    ],
  },
  {
    title: "Charts",
    tokens: [
      { key: "--color-chart-1-active", label: "Series 1", fallback: "#2dd4bf", kind: "color" },
      { key: "--color-chart-2-active", label: "Series 2", fallback: "#84cc16", kind: "color" },
      { key: "--color-chart-3-active", label: "Series 3", fallback: "#ec4899", kind: "color" },
      { key: "--color-chart-4-active", label: "Series 4", fallback: "#38bdf8", kind: "color" },
      { key: "--color-chart-5-active", label: "Series 5", fallback: "#a855f7", kind: "color" },
      { key: "--color-chart-track", label: "Track", fallback: "#e5e5e5", kind: "color" },
    ],
  },
  {
    title: "Shape",
    tokens: [
      { key: "--radius-lg", label: "Controls", fallback: "8px", kind: "radius" },
      { key: "--radius-xl", label: "Inputs & menus", fallback: "12px", kind: "radius" },
      { key: "--radius-2xl", label: "Panels", fallback: "16px", kind: "radius" },
      { key: "--radius-3xl", label: "Sections", fallback: "24px", kind: "radius" },
    ],
  },
];

const ALL_TOKENS = GROUPS.flatMap((group) => group.tokens);
const STORAGE_KEY = "dorcos-theme-designer";

type PreviewTab = "components" | "charts" | "output";

/**
 * Tokens each preview can actually exercise. The rail is hidden on the CSS tab
 * because the export already lists every token, so the page never repeats them.
 */
const TAB_TOKENS: Record<PreviewTab, string[] | "all" | "none"> = {
  components: "all",
  charts: [
    "--color-chart-1-active",
    "--color-chart-2-active",
    "--color-chart-3-active",
    "--color-chart-4-active",
    "--color-chart-5-active",
    "--color-chart-track",
    "--color-background-primary-default",
    "--color-text-secondary",
    "--color-border-button-default",
  ],
  output: "none",
};

type Overrides = Record<string, string>;

/** Resolve any CSS colour (oklch, lab, var chain, name) to #rrggbb for <input type=color>. */
function toHexColor(color: string): string | null {
  if (typeof document === "undefined") return null;
  const trimmed = color.trim();
  if (!trimmed) return null;
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) return trimmed;
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }

  // Let the renderer rasterize the colour: modern spaces (oklch/lab) are
  // preserved by getComputedStyle, but the canvas converts them to pixels.
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.fillStyle = "#000000";
  context.fillStyle = trimmed;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue, alpha] = context.getImageData(0, 0, 1, 1).data;
  if (alpha === 0) return null;
  const hex = (value: number) => value.toString(16).padStart(2, "0");
  return `#${hex(red)}${hex(green)}${hex(blue)}`;
}

function readComputed(token: Token): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token.key).trim();
  if (!raw) return token.fallback;
  if (token.kind === "radius") return raw;
  return toHexColor(raw) ?? token.fallback;
}

export function ThemeDesigner() {
  const [values, setValues] = useState<Overrides>({});
  // Computed defaults captured at mount, before any override touches the DOM:
  // comparing against live computed style would read back what we just set.
  const defaults = useRef<Overrides>({});
  const [tab, setTab] = useState<PreviewTab>("components");
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Clear the "copied" flash timer when the designer unmounts mid-flash.
  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const visibleGroups = useMemo(() => {
    const filter = TAB_TOKENS[tab];
    if (filter === "all") return GROUPS;
    if (filter === "none") return [];
    const allowed = new Set(filter);
    return GROUPS.map((group) => ({
      ...group,
      tokens: group.tokens.filter((token) => allowed.has(token.key)),
    })).filter((group) => group.tokens.length > 0);
  }, [tab]);

  const showRail = visibleGroups.length > 0;

  // Load saved overrides and the current computed defaults after mount only
  // (the server has no DOM and no resolved tokens).
  useEffect(() => {
    const saved: Overrides = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    const base: Overrides = {};
    for (const token of ALL_TOKENS) {
      defaults.current[token.key] = readComputed(token);
      base[token.key] = saved[token.key] ?? defaults.current[token.key];
    }
    setValues(base);
    for (const [key, value] of Object.entries(saved)) {
      document.documentElement.style.setProperty(key, value);
    }
    setLoaded(true);
  }, []);

  const apply = useCallback((key: string, value: string) => {
    setValues((previous) => {
      const next = { ...previous, [key]: value };
      document.documentElement.style.setProperty(key, value);
      const persisted: Overrides = {};
      for (const token of ALL_TOKENS) {
        if (next[token.key] !== defaults.current[token.key]) {
          persisted[token.key] = next[token.key];
        }
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
      return next;
    });
  }, []);

  const reset = () => {
    for (const token of ALL_TOKENS) document.documentElement.style.removeProperty(token.key);
    localStorage.removeItem(STORAGE_KEY);
    const fresh: Overrides = {};
    for (const token of ALL_TOKENS) fresh[token.key] = readComputed(token);
    setValues(fresh);
  };

  const exportCss = useMemo(() => {
    const entries = ALL_TOKENS.filter((token) => values[token.key]).map(
      (token) => `  ${token.key}: ${values[token.key]};`,
    );
    return `:root {\n${entries.join("\n")}\n}`;
  }, [values]);

  const flashCopied = () => {
    setCopied(true);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 1600);
  };

  const copyCss = async () => {
    await navigator.clipboard.writeText(exportCss);
    flashCopied();
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Theme designer"
        description="Change the design tokens and watch every component update. Saved in this browser."
        actions={
          <>
            <Button variant="secondary" size="small" leadingIcon={RiRefreshLine} onClick={reset}>
              Reset
            </Button>
            <Button
              variant="primary"
              size="small"
              leadingIcon={copied ? RiCheckLine : RiClipboardLine}
              onClick={copyCss}
            >
              {copied ? "Copied" : "Copy CSS"}
            </Button>
          </>
        }
      />

      <div className={cx("grid grid-cols-1 gap-6", showRail && "xl:grid-cols-[360px_1fr]")}>
        {showRail && (
          <div className="order-2 flex min-w-0 flex-col gap-4 xl:order-1">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <p className="text-caption-1-semibold text-text-tertiary">Tokens for this preview</p>
              <p className="text-caption-1-regular text-text-placeholder">{visibleGroups.reduce((total, group) => total + group.tokens.length, 0)}</p>
            </div>
            <Accordion
              key={tab}
              variant="separated"
              allowsMultipleExpanded
              defaultExpandedKeys={
                visibleGroups.length > 3
                  ? visibleGroups.slice(0, 2).map((group) => group.title)
                  : visibleGroups.map((group) => group.title)
              }
              aria-label="Theme tokens"
            >
              {visibleGroups.map((group) => (
                <AccordionItem key={group.title} id={group.title} title={group.title}>
                  <div className="flex flex-col gap-3">
                    {group.tokens.map((token) => (
                      <div key={token.key} className="flex items-center gap-3">
                        {token.kind === "color" ? (
                          <ColorWell
                            aria-label={`${token.label} color`}
                            value={values[token.key] ?? token.fallback}
                            onChange={(color) => apply(token.key, color.toString("hex"))}
                          />
                        ) : (
                          <Slider
                            aria-label={`${token.label} radius`}
                            thumbLabel={`${token.label} radius`}
                            minValue={0}
                            maxValue={40}
                            step={1}
                            showTooltip={false}
                            className="w-28"
                            value={parseFloat(values[token.key] ?? token.fallback)}
                            onChange={(value) => apply(token.key, `${value}px`)}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-body-2-medium text-text-primary">{token.label}</p>
                          <p className="truncate font-mono text-caption-1-regular text-text-tertiary">{token.key}</p>
                        </div>
                        <span className="shrink-0 text-caption-1-regular tabular-nums text-text-secondary">
                          {values[token.key] ?? token.fallback}
                        </span>
                      </div>
                    ))}
                  </div>
                </AccordionItem>
              ))}
            </Accordion>
          </div>
        )}

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className={cx(
            "order-1 flex min-w-0 flex-col gap-6 xl:order-2",
            "[&_*]:transition-[background-color,border-color,color,box-shadow,border-radius] [&_*]:duration-300",
          )}
        >
          <Tabs
            selectedKey={tab}
            onSelectionChange={(key) => setTab(key as PreviewTab)}
            aria-label="Theme preview sections"
          >
            <TabList className="gap-0">
              <Tab id="components" className="px-2 sm:px-2.5">Components</Tab>
              <Tab id="charts" className="px-2 sm:px-2.5">Charts</Tab>
              <Tab id="output" className="px-2 sm:px-2.5">CSS</Tab>
            </TabList>

            <TabPanel id="components" className="flex flex-col gap-6">
              <ComponentGallery />

              <BlocksGallery />
            </TabPanel>

            <TabPanel id="charts" className="flex flex-col gap-6">
              <ChartsGallery />
            </TabPanel>

            <TabPanel id="output" className="flex flex-col gap-6">
              <SectionCard title="Generated CSS" description="Paste into your app stylesheet to keep this theme.">
                <pre className="overflow-x-auto p-5 font-mono text-body-2-regular text-text-secondary">
                  {exportCss}
                </pre>
              </SectionCard>
            </TabPanel>
          </Tabs>
        </motion.div>
      </div>

      <AnimatePresence>
        {!loaded && (
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="text-caption-1-regular text-text-tertiary"
          >
            Loading saved theme…
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}
