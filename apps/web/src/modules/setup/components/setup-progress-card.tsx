"use client";

import { Chip } from "@workspace/ui/components/base/badges/chip";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";

import { LinkButton } from "@/components/link-button";

import { useSetupSteps } from "../lib/setup-steps";

/**
 * Compact setup completion for the tenant dashboard. Hidden once every step is
 * done (and while the data is still loading or failing - the full checklist on
 * /setup owns the error state).
 */
export function SetupProgressCard() {
  const { completed, total, isLoading, isError } = useSetupSteps();
  if (isLoading || isError || completed === total) return null;
  const percent = Math.round((completed / total) * 100);

  return (
    <SectionCard
      title="Finish setting up"
      description="Guided configuration for this workspace."
      action={
        <Chip variant="subtle" color="neutral">
          {completed} of {total}
        </Chip>
      }
    >
      <div className="flex flex-col gap-3 p-5">
        <div
          role="progressbar"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Setup progress"
          className="h-2 w-full overflow-hidden rounded-full bg-background-tertiary-default"
        >
          <div className="h-full rounded-full bg-accent-950" style={{ width: `${percent}%` }} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-caption-1-regular text-text-tertiary">
            Organization, people, leave, attendance, payroll and access - resume any time.
          </p>
          <LinkButton href="/setup" variant="primary" size="small">
            Continue setup
          </LinkButton>
        </div>
      </div>
    </SectionCard>
  );
}
