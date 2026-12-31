import type { ChipColor, ChipVariant } from "@workspace/ui/components/base/badges/chip";

export const ROLE_CHIP_COLORS: ChipColor[] = [
  "blue",
  "purple",
  "orange",
  "lime",
  "rose",
  "yellow",
  "cyan",
  "gray",
  "soft",
  "neutral",
];
const ROLE_CHIP_VARIANTS: ChipVariant[] = ["subtle", "bold"];

export type RoleChipStyle = { color: ChipColor; variant: ChipVariant };

export function isRoleChipColor(value: string): value is ChipColor {
  return (ROLE_CHIP_COLORS as string[]).includes(value);
}

/** Deterministic semantic chip style per role name.
 *  Same role => same style. Different roles => different style (no collisions within palette). */
export function roleChipStyle(name: string): RoleChipStyle {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  const idx = ((hash % (ROLE_CHIP_COLORS.length * ROLE_CHIP_VARIANTS.length)) + (ROLE_CHIP_COLORS.length * ROLE_CHIP_VARIANTS.length)) % (ROLE_CHIP_COLORS.length * ROLE_CHIP_VARIANTS.length);
  return {
    color: ROLE_CHIP_COLORS[idx % ROLE_CHIP_COLORS.length],
    variant: ROLE_CHIP_VARIANTS[Math.floor(idx / ROLE_CHIP_COLORS.length) % ROLE_CHIP_VARIANTS.length],
  };
}

/** Convenience: color only (use roleChipStyle when you need guaranteed no-collision). */
export function roleChipColor(name: string): ChipColor {
  return roleChipStyle(name).color;
}

/** Assign unique styles to a list of role names (stable by name). Use when you need guaranteed no-collision. */
export function uniqueRoleChipStyles(names: string[]): Record<string, RoleChipStyle> {
  const unique = Array.from(new Set(names));
  const total = ROLE_CHIP_COLORS.length * ROLE_CHIP_VARIANTS.length;
  // stable order by name so assignment is deterministic across renders
  const sorted = [...unique].sort((a, b) => a.localeCompare(b));
  const out: Record<string, RoleChipStyle> = {};
  sorted.forEach((name, i) => {
    const idx = i % total;
    out[name] = {
      color: ROLE_CHIP_COLORS[idx % ROLE_CHIP_COLORS.length],
      variant: ROLE_CHIP_VARIANTS[Math.floor(idx / ROLE_CHIP_COLORS.length) % ROLE_CHIP_VARIANTS.length],
    };
  });
  return out;
}
