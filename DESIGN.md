# myHRMS Design Direction

The visual world for myHRMS, built on the in-house Daylight design system (`packages/ui`).

## Concept: Soft daylight workspace

Enterprise HR software people use all day should feel calm, not corporate.
The interface is a light, airy workspace: a warm-grey canvas, soft lavender
panels, white cards floating on them, thin hairline outlines, and near-black
ink for the few things that matter. Color is used as data, not decoration:
periwinkle for what is alive, coral for what needs attention.

Reference: Sugarcrm CRM shot (Ron Design) supplied by the user.

## Palette

| Token | Value | Use |
|---|---|---|
| Canvas | `#E7E7EA` | Page ground behind everything |
| Panel | `#E4E7F2` | Sidebar, grouped panels, stat surfaces |
| Panel deep | `#D8DCEA` | Nested groups, tracks, hover on panel |
| Card | `#FFFFFF` | Content surfaces |
| Ink | `#10141A` | Primary text, active pills, primary CTA |
| Ink hover | `#262A33` | Hover/active of ink surfaces |
| Periwinkle | `#83A2DB` | Primary accent, charts, selection |
| Coral | `#CE6969` | Attention, negative deltas, second chart series |
| Hairline | `#D8DAE2` | Borders and separators |

Ramps: periwinkle 50-950 and coral 50-950, mapped to the existing
`accent-*` scale so every component re-tints through the same tokens.

Text on light surfaces: primary Ink, secondary `#5C5F69`, tertiary `#7E818C`.
White text only sits on Ink or saturated fills.

## Typography

Reference face: Lufga (geometric sans, Adam Ladd). Lufga is a commercial font
licensed for personal use only, so it is NOT shipped here. Substitute:
**Urbanist** (open source, geometric, rounded, variable 100-900), loaded with
`next/font/google`. Keep the existing type ramp; large sizes carry
tight tracking (-0.02em), body stays neutral.

## Shape and elevation

- Pills for anything interactive: nav rows, buttons, tabs, search fields.
- Cards: `rounded-3xl` (24px); grouped panels: `rounded-[28px]`; inner tiles
  `rounded-2xl`.
- Icon buttons are perfect circles with a 1px hairline outline.
- Shadows are barely there: a white card on lavender already separates.
  Keep one soft ambient shadow for floating menus only.

## Layout language

- A rounded lavender app frame inset from the canvas, holding a left rail and
  the workspace.
- Navigation: pill rows; the active destination is a solid Ink pill with
  white text (never a colored bar or a left stripe).
- Section headers: small titles on the panel, content in white cards below.
- Dense data stays in white cards with hairline row separators.

## Components

- Primary button: Ink pill, white label; hover lifts to Ink hover.
- Secondary button: white pill with hairline border; hover panel tint.
- Ghost: transparent with panel tint on hover.
- Icon buttons: circular, hairline outline, white surface.
- Inputs: white, pill or large radius, hairline border, periwinkle focus ring.
- Status: periwinkle = active/info, coral = attention/danger, lime = success.

## Motion

Quiet and physical: 150-250ms ease-out for color and position, springless.
Press states scale to 0.98. No looping decoration. Respect
`prefers-reduced-motion`.

## Modes

Light is the canonical world. Dark is a faithful night version: Ink-lavender
surfaces (`#15161C` ground, `#1C1E27` panels, `#23252F` cards), the same
periwinkle and coral accents, white text. Never raw colors in components: use
semantic tokens so both modes follow.
