import type { ReactNode } from "react";

import { Chip, type ChipColor } from "@workspace/ui/components/base/badges/chip";

/** The five meanings a status can carry across the product. */
export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE_COLOR: Record<StatusTone, ChipColor> = {
  success: "lime",
  warning: "yellow",
  danger: "rose",
  info: "blue",
  neutral: "neutral",
};

/** One status pill everywhere: modules map their own statuses to a tone. */
export function StatusBadge({ tone, children }: { tone: StatusTone; children: ReactNode }) {
  return (
    <Chip variant="subtle" color={TONE_COLOR[tone]}>
      {children}
    </Chip>
  );
}
