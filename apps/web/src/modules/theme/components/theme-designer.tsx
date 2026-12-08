"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { RiCheckLine, RiClipboardLine, RiRefreshLine } from "@remixicon/react";

import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Counter } from "@workspace/ui/components/base/badges/counter";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { Tooltip, TooltipTrigger } from "@workspace/ui/components/base/tooltip/tooltip";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { cx } from "@workspace/ui/utils/cx";

import { ComponentGallery } from "./component-gallery";
import { BlocksGallery } from "./blocks-gallery";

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

type Overrides = Record<string, string>;

/** Resolve any CSS colour (oklch, var chain, name) to #rrggbb for <input type=color>. */
function toHexColor(color: string): string | null {
  if (typeof document === "undefined") return null;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return null;
  context.fillStyle = "#000000";
  context.fillStyle = color;
  const resolved = context.fillStyle;
  if (typeof resolved === "string" && resolved.startsWith("#")) return resolved;
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(resolved);
  if (!match) return null;
  const hex = (n: string) => Number(n).toString(16).padStart(2, "0");
  return `#${hex(match[1])}${hex(match[2])}${hex(match[3])}`;
}

function readComputed(token: Token): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token.key).trim();
  if (!raw) return token.fallback;
  if (token.kind === "radius") return raw;
  return toHexColor(raw) ?? token.fallback;
}

export function ThemeDesigner() {
  const [values, setValues] = useState<Overrides>({});
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load saved overrides and the current computed defaults after mount only
  // (the server has no DOM and no resolved tokens).
  useEffect(() => {
    const saved: Overrides = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    const base: Overrides = {};
    for (const token of ALL_TOKENS) base[token.key] = saved[token.key] ?? readComputed(token);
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
        if (next[token.key] !== readComputed({ ...token, fallback: token.fallback })) {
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
        description="Change BoardUI tokens and watch every component update. Saved in this browser."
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

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[360px_1fr]">
        <div className="flex flex-col gap-4">
          {GROUPS.map((group, groupIndex) => (
            <motion.div
              key={group.title}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: groupIndex * 0.05, ease: [0.22, 1, 0.36, 1] }}
            >
              <SectionCard title={group.title}>
                <div className="flex flex-col gap-3 p-4">
                  {group.tokens.map((token) => (
                    <div key={token.key} className="flex items-center gap-3">
                      {token.kind === "color" ? (
                        <input
                          type="color"
                          aria-label={`${token.label} color`}
                          className="size-8 shrink-0 cursor-pointer rounded-lg border border-border-button-default bg-transparent p-0.5"
                          value={values[token.key] ?? token.fallback}
                          onChange={(event) => apply(token.key, event.target.value)}
                        />
                      ) : (
                        <input
                          type="range"
                          aria-label={`${token.label} radius`}
                          min={0}
                          max={40}
                          step={1}
                          className="w-24 accent-accent-600"
                          value={parseFloat(values[token.key] ?? token.fallback)}
                          onChange={(event) => apply(token.key, `${event.target.value}px`)}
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
              </SectionCard>
            </motion.div>
          ))}
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className={cx(
            "flex flex-col gap-6",
            "[&_*]:transition-[background-color,border-color,color,box-shadow,border-radius] [&_*]:duration-300",
          )}
        >
          <SectionCard title="Buttons & actions" description="Every variant and size.">
            <div className="flex flex-wrap items-center gap-3 p-5">
              <Button variant="primary">Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="primary" disabled>Disabled</Button>
              <TooltipTrigger>
                <Button variant="secondary">Hover me</Button>
                <Tooltip>Tooltips use the same tokens</Tooltip>
              </TooltipTrigger>
              <ModalTrigger>
                <Button variant="secondary">Open modal</Button>
                <Modal size="sm" aria-label="Preview modal">
                  <ModalHeader title="Preview modal" description="Dialogs follow the same theme." />
                  <ModalBody className="py-2">
                    <Input label="Name" placeholder="Ada Lovelace" />
                  </ModalBody>
                  <ModalFooter>
                    <Button variant="primary">Confirm</Button>
                  </ModalFooter>
                </Modal>
              </ModalTrigger>
            </div>
          </SectionCard>

          <SectionCard title="Form controls" description="Inputs, selects and pickers.">
            <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
              <Input label="Text input" placeholder="you@company.com" />
              <Input label="With error" isInvalid errorMessage="This field is required" defaultValue="bad value" />
              <SearchField aria-label="Search" placeholder="Search employees" />
              <Select label="Select" defaultSelectedKey="one">
                <SelectItem id="one">Option one</SelectItem>
                <SelectItem id="two">Option two</SelectItem>
                <SelectItem id="three">Option three</SelectItem>
              </Select>
              <DatePicker aria-label="Date" />
              <Textarea label="Textarea" rows={2} placeholder="Notes…" />
            </div>
          </SectionCard>

          <SectionCard title="Data display" description="Tables, tabs, chips and status.">
            <div className="flex flex-col gap-4 p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Chip variant="subtle" color="lime">approved</Chip>
                <Chip variant="subtle" color="yellow">pending</Chip>
                <Chip variant="subtle" color="rose">rejected</Chip>
                <Chip variant="subtle" color="blue">info</Chip>
                <Chip variant="bold" color="neutral">neutral</Chip>
                <Avatar size="md" initials="AL" />
                <Counter>12</Counter>
              </div>

              <Tabs aria-label="Preview tabs">
                <TabList>
                  <Tab id="people">People</Tab>
                  <Tab id="history">History</Tab>
                </TabList>
                <TabPanel id="people" className="mt-3">
                  <Table size="sm" aria-label="Preview table">
                    <TableHeader>
                      <TableColumn isRowHeader>Employee</TableColumn>
                      <TableColumn>Department</TableColumn>
                      <TableColumn>Status</TableColumn>
                    </TableHeader>
                    <TableBody>
                      <TableRow id="1">
                        <TableCell>Ada Lovelace</TableCell>
                        <TableCell>Engineering</TableCell>
                        <TableCell><Chip variant="subtle" color="lime">active</Chip></TableCell>
                      </TableRow>
                      <TableRow id="2">
                        <TableCell>Grace Hopper</TableCell>
                        <TableCell>Engineering</TableCell>
                        <TableCell><Chip variant="subtle" color="yellow">probation</Chip></TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TabPanel>
                <TabPanel id="history" className="mt-3">
                  <p className="text-body-2-regular text-text-secondary">History panel content.</p>
                </TabPanel>
              </Tabs>

              <Pagination page={1} totalPages={5} onChange={() => {}} />
            </div>
          </SectionCard>

          <SectionCard title="Loading & feedback" description="Skeletons keep its own sheen animation.">
            <div className="flex flex-col gap-3 p-5">
              <Skeleton shape="text" className="w-2/3" />
              <Skeleton shape="text" className="w-1/2" />
              <Skeleton className="h-16 w-full rounded-2xl" />
            </div>
          </SectionCard>

          <ComponentGallery />

          <BlocksGallery />

          <SectionCard title="Generated CSS" description="Paste into your app stylesheet to keep this theme.">
            <pre className="overflow-x-auto p-5 font-mono text-body-2-regular text-text-secondary">
              {exportCss}
            </pre>
          </SectionCard>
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
