#!/usr/bin/env node
/**
 * Repository link checker.
 *
 * Validates, without any third-party dependency:
 *   1. Internal links referenced from source (href / href: / router.push /
 *      redirect / location.href) against the real Next.js App Router route tree.
 *   2. Markdown inline links: relative file targets must exist, root-absolute
 *      targets must be an app route or a public asset.
 *   3. Public asset references (/icon.svg, /avatars/...).
 *   4. Optionally, external http(s) URLs for reachability.
 *
 * Dynamic route segments ([id], [...slug]) are matched as patterns. API paths
 * are left to the OpenAPI drift check. See docs/LINK_VALIDATION.md.
 *
 * Usage:
 *   node scripts/check-links.mjs                 # internal checks
 *   node scripts/check-links.mjs --external      # internal + external
 *   node scripts/check-links.mjs --external-only # external checks only
 *   node scripts/check-links.mjs --root <dir>    # scan another tree (fixtures)
 *   node scripts/check-links.mjs --json          # machine-readable report
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const ROOT = path.resolve(opt("--root") ?? path.join(SCRIPT_DIR, ".."));
const JSON_OUT = has("--json");
const RUN_INTERNAL = !has("--external-only");
const RUN_EXTERNAL = has("--external") || has("--external-only");
const EXTERNAL_TIMEOUT_MS = Number(opt("--timeout-ms") ?? 15_000);
const EXTERNAL_RETRIES = Number(opt("--retries") ?? 2);
const EXTERNAL_CONCURRENCY = Number(opt("--concurrency") ?? 6);

/** Dependency / VCS directories that are never part of the scanned tree. */
const SKIP_ANYWHERE = new Set([".git", ".next", ".yarn", "node_modules", ".agents"]);
/** Generated or local-only subtrees, matched on the path relative to ROOT so a
 *  real route such as /platform/infrastructure/backups is never skipped. */
const SKIP_REL_PREFIXES = [
  "backend/target",
  "backend/backups",
  "backend/release",
  ".bla-hardened",
  "apps/web/test-results",
  "apps/web/playwright-report",
  "coverage",
];

const APP_DIR = path.join(ROOT, "apps", "web", "src", "app");
const PUBLIC_DIR = path.join(ROOT, "apps", "web", "public");
const SRC_DIR = path.join(ROOT, "apps", "web", "src");

const API_PREFIXES = ["/api/", "/openapi", "/healthz", "/readyz", "/metrics"];

/** Domains that are placeholders or only meaningful on a developer machine. */
const EXTERNAL_EXCLUSIONS = [
  { re: /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])([:/]|$)/i, reason: "local development URL" },
  { re: /^https?:\/\/([^/]+\.)?example\.(com|org|net)([/:]|$)/i, reason: "RFC 2606 placeholder domain" },
  { re: /^https?:\/\/[^/]+\.(invalid|test|local)([/:]|$)/i, reason: "reserved / non-routable TLD" },
];

const failures = [];
const summary = {
  routes: 0,
  internalLinks: 0,
  externalLinks: 0,
  externalChecked: 0,
  externalRestricted: 0,
  excludedExternal: 0,
  apiReferences: 0,
  skippedAnchors: 0,
};

function fail(file, line, target, reason) {
  failures.push({ file: path.relative(ROOT, file), line, target, reason });
}

async function walk(dir, out = []) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_ANYWHERE.has(entry.name)) continue;
      const rel = path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join("/");
      if (SKIP_REL_PREFIXES.some((prefix) => rel === prefix || rel.startsWith(prefix + "/"))) continue;
      await walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const allFiles = await walk(ROOT);
const byExt = (exts) => allFiles.filter((f) => exts.includes(path.extname(f).toLowerCase()));

// ---------------------------------------------------------------------------
// 1. Route discovery from the Next.js App Router tree
// ---------------------------------------------------------------------------
function normalizeSegment(segment) {
  if (/^\(.+\)$/.test(segment)) return null; // route group
  if (segment.startsWith("@")) return null; // parallel route slot
  if (/^\[\[\.\.\..+\]\]$/.test(segment)) return "*?"; // optional catch-all
  if (/^\[\.\.\..+\]$/.test(segment)) return "*"; // catch-all
  if (/^\[.+\]$/.test(segment)) return ":"; // dynamic segment
  return segment;
}

function routeFromPageFile(file) {
  const rel = path.relative(APP_DIR, path.dirname(file));
  if (rel === "") return "/";
  const segments = rel
    .split(path.sep)
    .filter(Boolean)
    .map(normalizeSegment)
    .filter((s) => s !== null);
  return "/" + segments.join("/");
}

const routeFiles = (await walk(APP_DIR)).filter((f) => /^page\.(t|j)sx?$/.test(path.basename(f)));
const routePatterns = [...new Set(routeFiles.map(routeFromPageFile))].sort();
summary.routes = routePatterns.length;

function routeMatches(pattern, urlPath) {
  const p = pattern.split("/").filter(Boolean);
  const u = urlPath.split("/").filter(Boolean);
  let i = 0;
  let j = 0;
  while (i < p.length) {
    const seg = p[i];
    if (seg === "*" || seg === "*?") return true;
    if (j >= u.length) return seg === "*?";
    if (seg === ":" || seg === u[j]) {
      i += 1;
      j += 1;
      continue;
    }
    return false;
  }
  return j === u.length;
}

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function isPublicAsset(urlPath) {
  const decoded = decodeURIComponent(urlPath.replace(/^\//, ""));
  const candidate = path.join(PUBLIC_DIR, decoded);
  if (!candidate.startsWith(PUBLIC_DIR)) return false;
  return exists(candidate);
}

// ---------------------------------------------------------------------------
// 2. Internal link extraction
// ---------------------------------------------------------------------------
function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * Blanks out fenced code blocks and inline code spans, preserving newlines so
 * reported line numbers stay correct. URLs and Markdown links inside code are
 * examples, not navigation claims (e.g. the dead-domain fixture documented in
 * docs/LINK_VALIDATION.md).
 */
function maskCode(text) {
  return text
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/`[^`\n]*`/g, (span) => " ".repeat(span.length));
}

/** `${id}` -> `x`, so template literals match dynamic route patterns. */
function normalizeTemplate(target) {
  return target.replace(/\$\{[^}]*\}/g, "x");
}

const SOURCE_PATTERNS = [
  /href\s*[:=]\s*["'`](\/[^"'`]*)["'`]/g,
  /(?:router\.(?:push|replace)|redirect|permanentRedirect)\(\s*["'`](\/[^"'`]*)["'`]/g,
  /location(?:\.href)?\s*=\s*["'`](\/[^"'`]*)["'`]/g,
];

async function validateInternal(target, file, line, { fromMarkdown = false } = {}) {
  const cleaned = normalizeTemplate(target);
  const [withoutHash] = cleaned.split("#");
  const urlPath = withoutHash.split("?")[0];
  if (urlPath === "") {
    summary.skippedAnchors += 1;
    return;
  }
  if (API_PREFIXES.some((p) => urlPath.startsWith(p))) {
    summary.apiReferences += 1;
    return;
  }
  summary.internalLinks += 1;
  if (routePatterns.some((pattern) => routeMatches(pattern, urlPath))) return;
  if (await isPublicAsset(urlPath)) return;
  // A trailing slash is equivalent for Next.js.
  const trimmed = urlPath.replace(/\/+$/, "") || "/";
  if (trimmed !== urlPath && routePatterns.some((pattern) => routeMatches(pattern, trimmed))) return;
  fail(file, line, target, fromMarkdown ? "Markdown link has no matching route or public asset" : "href has no matching route or public asset");
}

if (RUN_INTERNAL) {
  // Only application source owns routes. Design-system components receive href
  // values from callers, so their literal examples are not route claims.
  const appSourceFiles = (await walk(SRC_DIR)).filter((f) =>
    [".ts", ".tsx", ".js", ".jsx", ".mts"].includes(path.extname(f).toLowerCase()),
  );
  for (const file of appSourceFiles) {
    const text = await readFile(file, "utf8");
    for (const pattern of SOURCE_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        await validateInternal(match[1], file, lineOf(text, match.index));
      }
    }
  }

  for (const file of byExt([".md", ".mdx"])) {
    const text = maskCode(await readFile(file, "utf8"));
    const linkPattern = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    for (const match of text.matchAll(linkPattern)) {
      const target = match[1].trim();
      const line = lineOf(text, match.index);
      if (target.startsWith("#") || /^(mailto|tel|data):/i.test(target)) continue;
      if (/^https?:\/\//i.test(target)) continue; // external pass
      if (target.startsWith("/")) {
        await validateInternal(target, file, line, { fromMarkdown: true });
        continue;
      }
      const clean = target.split("#")[0].split("?")[0];
      if (clean === "") continue;
      const resolved = path.resolve(path.dirname(file), decodeURIComponent(clean));
      if (!(await exists(resolved))) {
        fail(file, line, target, "relative Markdown link target does not exist");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. External URL checks
// ---------------------------------------------------------------------------
function excludedReason(url) {
  return EXTERNAL_EXCLUSIONS.find((e) => e.re.test(url))?.reason;
}

function collectExternal(url, file, line, seen) {
  const normalized = url.replace(/[.,;:]+$/, "");
  if (seen.has(normalized)) return;
  const reason = excludedReason(normalized);
  if (reason) {
    seen.add(normalized);
    summary.excludedExternal += 1;
    return;
  }
  seen.add(normalized);
  externalTargets.push({ url: normalized, file, line });
}

const externalTargets = [];
const seenExternal = new Set();

for (const file of byExt([".md", ".mdx"])) {
  const text = maskCode(await readFile(file, "utf8"));
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)) {
    collectExternal(match[0], file, lineOf(text, match.index), seenExternal);
  }
}

const USER_AGENT = "MyHRMS-link-check/1.0 (+https://github.com/plethoraBoy/MyHRMS)";

async function requestOnce(url, method) {
  const response = await fetch(url, {
    method,
    redirect: "follow",
    signal: AbortSignal.timeout(EXTERNAL_TIMEOUT_MS),
    headers: { "user-agent": USER_AGENT, accept: "text/html,application/json,*/*" },
  });
  return response;
}

async function checkExternal({ url }) {
  let last = null;
  for (let attempt = 0; attempt <= EXTERNAL_RETRIES; attempt += 1) {
    try {
      let response = await requestOnce(url, "HEAD");
      if ([400, 403, 405, 501].includes(response.status)) {
        response = await requestOnce(url, "GET");
      }
      const status = response.status;
      if (status < 400) return { url, kind: "ok", detail: String(status) };
      if ([401, 403, 429].includes(status)) return { url, kind: "restricted", detail: String(status) };
      last = { url, kind: "fail", detail: `HTTP ${status}` };
      if (status < 500) return last; // 404/410 are not transient
    } catch (error) {
      last = { url, kind: "fail", detail: error?.cause?.code ?? error?.name ?? "network error" };
    }
    if (attempt < EXTERNAL_RETRIES) await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
  }
  return last;
}

async function checkExternalAll(targets) {
  const queue = [...targets];
  const results = [];
  const workers = Array.from({ length: Math.min(EXTERNAL_CONCURRENCY, queue.length) }, async () => {
    while (queue.length) {
      const target = queue.shift();
      results.push(await checkExternal(target));
    }
  });
  await Promise.all(workers);
  return results;
}

if (RUN_EXTERNAL) {
  summary.externalLinks = externalTargets.length;
  const results = await checkExternalAll(externalTargets);
  for (const result of results) {
    const target = externalTargets.find((t) => t.url === result.url);
    summary.externalChecked += 1;
    if (result.kind === "ok") continue;
    if (result.kind === "restricted") {
      // 401/403/429: the server is alive but refuses automated clients.
      summary.externalRestricted += 1;
      if (!JSON_OUT) console.log(`restricted ${result.url} (HTTP ${result.detail}) — documented policy, not a failure`);
      continue;
    }
    fail(target.file, target.line, result.url, `external URL failed: ${result.detail}`);
  }
}

// ---------------------------------------------------------------------------
// 4. Report
// ---------------------------------------------------------------------------
if (JSON_OUT) {
  console.log(JSON.stringify({ summary, failures }, null, 2));
} else {
  console.log(`root: ${ROOT}`);
  console.log(
    `routes: ${summary.routes} · internal refs: ${summary.internalLinks} · api refs skipped: ${summary.apiReferences} · anchors skipped: ${summary.skippedAnchors}`,
  );
  if (RUN_EXTERNAL) {
    console.log(
      `external: ${summary.externalChecked} checked (${summary.externalRestricted} restricted) · ${summary.excludedExternal} excluded`,
    );
  }
  for (const f of failures) console.log(`FAIL ${f.file}:${f.line} ${f.target} — ${f.reason}`);
  console.log(failures.length ? `${failures.length} broken link(s)` : "OK: no broken links");
}

process.exit(failures.length ? 1 : 0);
