import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Regression guard for the 2027-01-01 theme audit: the semantic token pairs
// that were failing WCAG contrast must stay above threshold in both modes.
// Parses theme.css directly so token drift fails this test, not production.

const css = readFileSync(new URL("../../../../packages/ui/src/styles/theme.css", import.meta.url), "utf8");

function block(selector: string): string {
  const marker = "\n" + selector.replace(/ \{$/, "") + " {";
  const start = css.indexOf(marker);
  assert.ok(start >= 0, "block not found: " + selector);
  let depth = 0;
  for (let i = start; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}") { depth--; if (depth === 0) return css.slice(start, i); }
  }
  throw new Error("unterminated block " + selector);
}

function token(map: string, name: string): string {
  const m = map.match(new RegExp("--color-" + name + "\\s*:\\s*([^;]+);"));
  assert.ok(m, "token missing: " + name);
  return m[1].trim();
}

const primitives = block("@theme {");
const light = block(":root");
const dark = block(".dark");

const HEX = /^#([0-9a-f]{6})$/i;

// Tailwind v4 default palette values for steps this file does not redefine.
const TAILWIND_DEFAULTS: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  "red-300": "#fca5a5", "red-400": "#f87171", "red-500": "#ef4444", "red-600": "#dc2626",
  "yellow-400": "#facc15", "yellow-500": "#eab308", "yellow-600": "#ca8a04", "yellow-700": "#a16207",
};

function tokenAnywhere(name: string): string {
  if (TAILWIND_DEFAULTS[name]) return TAILWIND_DEFAULTS[name];
  const m = css.match(new RegExp("--color-" + name + "\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;"));
  assert.ok(m, "primitive missing: " + name);
  return m[1];
}

function resolve(map: string, name: string, seen: Set<string> = new Set()): string {
  const value = token(map, name);
  const ref = value.match(/^var\(--color-(.+)\)$/);
  if (ref) {
    if (seen.has(ref[1])) throw new Error("cycle at " + ref[1]);
    seen.add(ref[1]);
    try { return resolve(primitives, ref[1], seen); } catch { return tokenAnywhere(ref[1]); }
  }
  return value;
}

function luminance(hex: string): number {
  const m = hex.match(HEX);
  assert.ok(m, "not a hex color: " + hex);
  const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const PAIRS: Array<[string, () => number, number]> = [
  ["dark table hairline vs card surface", () => ratio(resolve(dark, "border-table"), resolve(dark, "background-primary-default")), 1.5],
  ["dark separator vs card surface", () => ratio(resolve(dark, "separator-border"), resolve(dark, "background-primary-default")), 1.5],
  ["dark button border vs card surface", () => ratio(resolve(dark, "border-button-default"), resolve(dark, "background-primary-default")), 1.5],
  ["dark primary text vs card surface", () => ratio(resolve(dark, "text-primary"), resolve(dark, "background-primary-default")), 4.5],
  ["dark secondary text vs card surface", () => ratio(resolve(dark, "text-secondary"), resolve(dark, "background-primary-default")), 4.5],
  ["dark tertiary text vs card surface", () => ratio(resolve(dark, "text-tertiary"), resolve(dark, "background-primary-default")), 4.5],
  ["light primary text vs card surface", () => ratio(resolve(light, "text-primary"), resolve(light, "background-primary-default")), 4.5],
  ["light secondary text vs card surface", () => ratio(resolve(light, "text-secondary"), resolve(light, "background-primary-default")), 4.5],
  ["light tertiary text vs card surface", () => ratio(resolve(light, "text-tertiary"), resolve(light, "background-primary-default")), 4.5],
  ["inverse pair (light)", () => ratio(resolve(light, "text-inverse"), resolve(light, "background-inverse-default")), 4.5],
  ["inverse pair (dark)", () => ratio(resolve(dark, "text-inverse"), resolve(dark, "background-inverse-default")), 4.5],
  ["chart-8 on light card is a visible series", () => ratio(resolve(light, "chart-8"), resolve(light, "background-primary-default")), 3.0],
  ["error placeholder (light) readable", () => ratio(resolve(light, "text-error-placeholder"), resolve(light, "background-primary-default")), 3.0],
  ["error placeholder (dark) readable", () => ratio(resolve(dark, "text-error-placeholder"), resolve(dark, "background-primary-default")), 3.0],
  ["focus ring (light) visible", () => ratio(resolve(light, "border-focus-ring"), resolve(light, "background-primary-default")), 3.0],
  ["focus ring (dark) visible", () => ratio(resolve(dark, "border-focus-ring"), resolve(dark, "background-primary-default")), 3.0],
  ["text-on-accent on accent-800 (light)", () => ratio(resolve(light, "text-on-accent"), tokenAnywhere("periwinkle-800")), 4.5],
  ["text-on-accent on accent-800 (dark)", () => ratio(resolve(dark, "text-on-accent"), tokenAnywhere("periwinkle-800")), 4.5],
  ["checkerboard pair differs (light)", () => ratio(resolve(light, "checkerboard-a"), resolve(light, "checkerboard-b")), 1.1],
  ["checkerboard pair differs (dark)", () => ratio(resolve(dark, "checkerboard-a"), resolve(dark, "checkerboard-b")), 1.1],
];

for (const [name, fn, min] of PAIRS) {
  test(name + " >= " + min + ":1", () => {
    const r = fn();
    assert.ok(r >= min, name + " = " + r.toFixed(2) + ":1 < " + min + ":1");
  });
}

