"use client";

import { useState } from "react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Switch } from "@workspace/ui/components/base/switch/switch";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { useUpdateTenantSettings } from "@workspace/api-client/hooks";

import { LinkButton } from "@/components/link-button";
import { RiCheckLine, RiFlagLine } from "@/lib/icons";

import { type SetupStepId, type SetupStepState, useSetupSteps } from "../lib/setup-steps";

function StepRow({
  step,
  index,
  onToggleReviewed,
  saving,
}: {
  step: SetupStepState;
  index: number;
  onToggleReviewed: (id: SetupStepId, value: boolean) => void;
  saving: boolean;
}) {
  const Icon = step.icon;
  return (
    <li className="flex flex-wrap items-center gap-3 py-4">
      <span
        className={
          step.done
            ? "flex size-9 shrink-0 items-center justify-center rounded-full bg-text-primary text-body-2-medium text-background-primary-default"
            : "flex size-9 shrink-0 items-center justify-center rounded-full border border-border-button-default text-body-2-medium text-text-secondary"
        }
        aria-hidden
      >
        {step.done ? <RiCheckLine className="size-4" /> : index}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body-2-medium text-text-primary">{step.title}</p>
          {step.done ? (
            <Chip variant="subtle" color="lime">
              {step.detected ? "Configured" : "Reviewed"}
            </Chip>
          ) : (
            <Chip variant="subtle" color="neutral">
              To do
            </Chip>
          )}
        </div>
        <p className="text-caption-1-regular text-text-tertiary">{step.description}</p>
      </div>
      <div className="flex items-center gap-3">
        {step.manual && step.id !== "review" && (
          <Switch
            size="sm"
            aria-label={`Mark ${step.title} as reviewed`}
            isSelected={step.reviewed}
            isDisabled={saving}
            onChange={(value) => onToggleReviewed(step.id, value)}
          />
        )}
        {step.href && step.linkLabel && (
          <LinkButton href={step.href} variant="secondary" size="small">
            {step.linkLabel}
          </LinkButton>
        )}
      </div>
    </li>
  );
}

export function SetupView() {
  const { steps, completed, total, isLoading, isError } = useSetupSteps();
  const update = useUpdateTenantSettings();
  const [error, setError] = useState<string | null>(null);

  const toggleReviewed = (id: SetupStepId, value: boolean) => {
    update.mutate(
      { [`setup.reviewed.${id}`]: value ? "1" : "0" },
      {
        onSuccess: () => {
          setError(null);
          toast.success(value ? "Marked as reviewed." : "Review flag cleared.");
        },
        onError: () => setError("Unable to save setup progress. Try again."),
      },
    );
  };

  const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
  const remaining = steps.filter((step) => !step.done && step.id !== "review");

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Setup"
        description="Guided configuration for this workspace. Progress is saved and can be resumed any time."
      />
      {error && (
        <p role="alert" className="text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <SectionCard title="Progress" description={`${completed} of ${total} steps complete.`}>
        <div className="flex flex-col gap-3 p-5">
          <div
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Setup progress"
            className="h-2 w-full overflow-hidden rounded-full bg-background-tertiary-default"
          >
            <div
              className="h-full rounded-full bg-accent-500 transition-[width] duration-300"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-caption-1-regular text-text-tertiary">
            Steps with a live signal complete automatically. Leave, payroll and import are
            marked reviewed because there is no reliable automatic check yet.
          </p>
        </div>
      </SectionCard>

      {isError ? (
        <SectionCard title="Setup checklist">
          <div className="p-5">
            <ErrorState
              title="Unable to load setup progress"
              message="Some configuration data could not be read. Reload the page to retry."
            />
          </div>
        </SectionCard>
      ) : (
        <SectionCard title="Setup checklist" description="Open a step, configure it, come back.">
          {isLoading ? (
            <div className="flex flex-col gap-3 p-5" aria-busy="true" aria-label="Loading setup checklist">
              <Skeleton shape="text" className="h-10 w-full" />
              <Skeleton shape="text" className="h-10 w-full" />
              <Skeleton shape="text" className="h-10 w-2/3" />
            </div>
          ) : (
            <ul className="divide-y divide-separator-border px-5">
              {steps.map((step, index) => (
                <StepRow
                  key={step.id}
                  step={step}
                  index={index + 1}
                  onToggleReviewed={toggleReviewed}
                  saving={update.isPending}
                />
              ))}
            </ul>
          )}
        </SectionCard>
      )}

      <SectionCard title="Final review" description="What is left before the workspace is fully configured.">
        <div className="flex flex-col gap-4 p-5">
          {isLoading ? (
            <p className="text-body-2-regular text-text-secondary">Checking configuration…</p>
          ) : remaining.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <RiFlagLine className="size-5 text-text-tertiary" aria-hidden />
                <p className="text-body-2-medium text-text-primary">
                  Every setup step is complete. Head to the dashboard.
                </p>
              </div>
              <LinkButton href="/" variant="primary" size="small">
                Go to dashboard
              </LinkButton>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <p className="text-body-2-medium text-text-primary">
                  {remaining.length} {remaining.length === 1 ? "step" : "steps"} still open
                </p>
                <ul className="flex flex-wrap gap-2">
                  {remaining.map((step) => (
                    <li key={step.id}>
                      <Chip variant="caption" color="neutral">
                        {step.title}
                      </Chip>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="small"
                  disabled={update.isPending}
                  onClick={() => {
                    const values: Record<string, string> = {};
                    for (const step of remaining) values[`setup.reviewed.${step.id}`] = "1";
                    update.mutate(values, {
                      onSuccess: () => toast.success("All remaining steps marked as reviewed."),
                      onError: () => setError("Unable to save setup progress. Try again."),
                    });
                  }}
                >
                  Mark remaining as reviewed
                </Button>
              </div>
            </>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
