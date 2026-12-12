import pathlib

html = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>MyHRMSAdmin — Core Architecture</title>
<style>
:root {
  color-scheme: light;
  --color-paper:   oklch(98.5% 0.004 250);
  --color-paper-2: oklch(96.5% 0.005 252);
  --color-rule:    oklch(93% 0.007 255);
  --color-rule-2:  oklch(83% 0.011 255);
  --color-muted:   oklch(56% 0.013 255);
  --color-neutral: oklch(46% 0.015 255);
  --color-ink-2:   oklch(34% 0.018 257);
  --color-ink:     oklch(24% 0.020 258);
  --color-accent:  oklch(58% 0.20 256);
  --color-graphite:oklch(24% 0.018 260);
  --color-g1:      oklch(68% 0.15 55);
  --color-g1-soft: oklch(78% 0.12 55);
  --color-g1-ink:  oklch(52% 0.14 50);
  --color-g1-tint: oklch(96.5% 0.015 60 / .5);
  --color-accent-soft: oklch(58% 0.20 256 / .45);
  --color-accent-tint: oklch(97% 0.012 256 / .5);
  --font-display: "Geist", "Hiragino Sans", "Yu Gothic UI", "Noto Sans CJK JP", "Noto Sans JP", ui-sans-serif, system-ui, sans-serif;
  --font-body: "Hiragino Sans", "Yu Gothic UI", "Noto Sans CJK JP", "Noto Sans JP", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --space-xs: 4px; --space-sm: 8px; --space-md: 16px; --space-lg: 24px; --space-xl: 40px; --space-2xl: 64px;
  --radius-card: 10px; --radius-tile: 12px;
  --color-veil: oklch(98.5% 0.004 250 / .78);
}
[data-theme="dark"] {
  color-scheme: dark;
  --color-paper:   oklch(18% 0.012 255);
  --color-paper-2: oklch(22% 0.014 255);
  --color-rule:    oklch(24% 0.013 255);
  --color-rule-2:  oklch(38% 0.018 255);
  --color-muted:   oklch(65% 0.014 255);
  --color-neutral: oklch(72% 0.012 255);
  --color-ink-2:   oklch(85% 0.010 255);
  --color-ink:     oklch(94% 0.008 255);
  --color-accent:  oklch(70% 0.16 256);
  --color-graphite:oklch(31% 0.020 260);
  --color-g1:      oklch(70% 0.14 55);
  --color-g1-soft: oklch(58% 0.11 55);
  --color-g1-ink:  oklch(78% 0.12 55);
  --color-g1-tint: oklch(26% 0.030 60 / .40);
  --color-accent-soft: oklch(70% 0.16 256 / .5);
  --color-accent-tint: oklch(28% 0.045 256 / .35);
  --color-veil: oklch(18% 0.012 255 / .78);
}
@font-face { font-family:"Geist"; font-style:normal; font-weight:100 900; font-display:swap; src:url(data:font/woff2;base64,%%FONT_DISPLAY%%) format("woff2"); }
@font-face { font-family:"JetBrains Mono"; font-style:normal; font-weight:100 800; font-display:swap; src:url(data:font/woff2;base64,%%FONT_JBM%%) format("woff2"); }
.kicker, .node .role, .el, .legend, .foot { letter-spacing: 0.04em; }
* { margin:0; padding:0; box-sizing:border-box; }
html, body { overflow-x: clip; }
body { background: var(--color-paper); color: var(--color-ink); font-family: var(--font-body); padding: var(--space-xl) var(--space-lg) var(--space-2xl); }
.page { width: fit-content; max-width: 100%; margin: 0 auto; }
.head { display:grid; grid-template-columns: 1fr auto; gap: var(--space-lg); align-items:end; padding-bottom: var(--space-md); border-bottom: 1px solid var(--color-rule-2); margin-bottom: var(--space-lg); }
.kicker { font-family: var(--font-mono); font-size: 11px; color: var(--color-accent); margin-bottom: var(--space-sm); }
h1 { font-family: var(--font-display); font-weight: 700; font-size: clamp(22px, 4vw, 30px); letter-spacing: -0.005em; line-height: 1.2; }
.lede { max-width: 420px; font-size: 12px; line-height: 1.7; color: var(--color-neutral); padding-bottom: 2px; }
@media (max-width: 680px) { .head { grid-template-columns: 1fr; align-items:start; } .lede { max-width:none; } }
.scroller { overflow-x: auto; border: 1px solid var(--color-rule-2); border-radius: var(--radius-card); }
.canvas { position: relative; width: 1400px; height: 900px; background: var(--color-paper); background-image: linear-gradient(var(--color-rule) 1px, transparent 1px), linear-gradient(90deg, var(--color-rule) 1px, transparent 1px); background-size: 24px 24px; background-position: -1px -1px; }
.group { position:absolute; border-radius: var(--radius-tile); }
.g-label { position:absolute; top:12px; left:12px; display:flex; align-items:center; gap:6px; font-family: var(--font-display); font-size: 12px; font-weight: 600; color: var(--color-neutral); white-space: nowrap; }
.g-label img { width: 14px; height: 14px; }
.g-label img.dk, .tile img.dk { display:none; }
[data-theme="dark"] .g-label img.lt, [data-theme="dark"] .tile img.lt { display:none; }
[data-theme="dark"] .g-label img.dk, [data-theme="dark"] .tile img.dk { display:block; }
[data-theme="dark"] .g-label img.plate { background:#fff; border-radius:3px; padding:2px; width:18px; height:18px; }
.group.ga { border:1.5px solid var(--color-g1); background: var(--color-g1-tint); }
.group.ga-nested { border:1.5px dashed var(--color-g1-soft); }
.group.gb { border:1.5px solid var(--color-accent-soft); background: var(--color-accent-tint); }
.group.ga > .g-label, .group.ga-nested > .g-label { color: var(--color-g1-ink); }
.group.gb > .g-label { color: var(--color-accent); }
.node { position:absolute; width:110px; text-align:center; }
.node .tile { width:110px; height:110px; border-radius: var(--radius-tile); background:#fff; border:1px solid var(--color-rule-2); box-shadow: 0 1px 0 rgba(0,0,0,.03), 0 4px 10px rgba(0,0,0,.04); display:flex; align-items:center; justify-content:center; margin:0 auto 10px; }
.node .tile img { width:72px; height:72px; object-fit:contain; }
.node .tile.dark { background: var(--color-graphite); border-color: oklch(32% 0.02 260); }
.node .tile.dark img { width:66px; height:66px; }
.node .tile.bare { background:transparent; border:none; box-shadow:none; }
.node .tile.bare img { width:80px; height:80px; }
.node .tile.bare.res img { width:64px; height:64px; }
.node .name { font-family: var(--font-display); font-size: 13px; font-weight: 600; color: var(--color-ink); line-height: 1.25; }
.node .role { font-family: var(--font-mono); font-size: 9.5px; color: var(--color-neutral); margin-top: 4px; line-height: 1.4; }
svg.edges { position:absolute; inset:0; width:1400px; height:900px; overflow:visible; pointer-events:none; }
svg.edges path { fill:none; stroke-linecap:round; stroke-linejoin:round; }
svg.edges path.accent { stroke: var(--color-accent); stroke-width:2; }
svg.edges path.neutral { stroke: var(--color-neutral); stroke-width:1.5; }
svg.edges path.dash { stroke-dasharray:5 4; }
svg.edges .el { font-family: var(--font-mono); font-size:9px; fill: var(--color-neutral); }
svg.edges .el.bg { fill: var(--color-paper); }
.foot { margin-top: var(--space-md); font-family: var(--font-mono); font-size: 10px; line-height: 1.6; color: var(--color-muted); }
.foot a { color: inherit; }
</style>
</head>
<body>
<div class="page">
  <header class="head">
    <div>
      <div class="kicker">Enterprise HRMS</div>
      <h1>MyHRMSAdmin</h1>
    </div>
    <p class="lede">Core runtime: Next.js web app calls the Rust/Axum API gateway (JWT). Domain services use PostgreSQL; the gateway uses Redis for rate limiting. Orchestrated by Docker Compose.</p>
  </header>
  <div class="scroller">
  <div class="canvas">
"""
pathlib.Path("hrms-overview.html").write_text(html, encoding="utf-8")
print("done header")
