"use client";

import { useMemo, useState } from "react";
import { RiCloseLine } from "@remixicon/react";

import {
  BarList,
  FunnelChart,
  StageBars,
} from "@workspace/ui/components/application/charts/charts/traffic-charts";
import { AreaChart } from "@workspace/ui/components/application/charts/charts/revenue-charts";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";
import {
  useApplications,
  useCandidates,
  useRecruitmentStages,
  useRequisitions,
} from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";
import { aggregateRecruitment } from "../lib/aggregate";
import { AnalyticsSectionHeader } from "./section-header";

export function RecruitmentAnalytics() {
  const user = useAuth((state) => state.user);
  const canView = Boolean(user && hasPermission(user.permissions, PERMISSIONS.recruitmentView));
  if (!canView) return null;
  return <RecruitmentAnalyticsBody />;
}

function RecruitmentAnalyticsBody() {
  const stages = useRecruitmentStages();
  const requisitions = useRequisitions();
  const applications = useApplications({ page: 1, per_page: 200 });
  const candidates = useCandidates();
  const [selectedStage, setSelectedStage] = useState<string | null>(null);

  const stageList = stages.data?.data ?? [];
  const requisitionList = requisitions.data?.data ?? [];
  const applicationList = applications.data?.data ?? [];
  const candidateList = candidates.data?.data ?? [];

  const analytics = useMemo(
    () => aggregateRecruitment(stageList, applicationList, requisitionList),
    [stageList, applicationList, requisitionList],
  );

  const monthly = useMemo(
    () => analytics.monthly.map((month) => ({ label: month.label, applications: month.applications })),
    [analytics.monthly],
  );

  const requisitionStatus = useMemo(() => {
    const counts = new Map<string, number>();
    for (const requisition of requisitionList) {
      counts.set(requisition.status, (counts.get(requisition.status) ?? 0) + 1);
    }
    return [...counts.entries()].map(([label, value]) => ({ label, value }));
  }, [requisitionList]);

  const stageLabel = useMemo(
    () => new Map(stageList.map((stage) => [stage.key, stage.label])),
    [stageList],
  );

  const candidateName = useMemo(
    () =>
      new Map(
        candidateList.map((candidate) => [
          candidate.id,
          `${candidate.first_name} ${candidate.last_name}`.trim(),
        ]),
      ),
    [candidateList],
  );

  const drilled = useMemo(
    () => (selectedStage ? applicationList.filter((application) => application.stage === selectedStage) : []),
    [applicationList, selectedStage],
  );

  const error = (stages.error ?? requisitions.error ?? applications.error) as Error | null;
  const loading = stages.isLoading || requisitions.isLoading || applications.isLoading;

  const toggleStage = (key: string) =>
    setSelectedStage((current) => (current === key ? null : key));

  return (
    <section aria-label="Recruitment analytics" className="flex flex-col gap-4">
      <AnalyticsSectionHeader
        title="Recruitment analytics"
        description={`${analytics.openPositions} open positions across ${analytics.openRequisitions} requisitions · ${analytics.totalApplications} applications`}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <FunnelChart
          title="Hiring funnel"
          description="Candidates reaching each pipeline stage; applications move forward only."
          data={analytics.funnel}
          loading={loading}
          error={error}
          onStageClick={(stage) => toggleStage(stage.id ?? stage.label)}
        />
        <StageBars
          title="Applications by stage"
          description="Current pipeline distribution. Select a stage for candidates."
          data={analytics.stageBars}
          loading={loading}
          error={error}
          onStageClick={(stage) => toggleStage(stage.id ?? stage.label)}
        />
      </div>
      {selectedStage && (
        <div className="rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-body-medium text-text-primary">
              {stageLabel.get(selectedStage) ?? selectedStage}
              <span className="ms-2 text-text-tertiary">({drilled.length})</span>
            </p>
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              aria-label="Close stage details"
              leadingIcon={RiCloseLine}
              onClick={() => setSelectedStage(null)}
            />
          </div>
          {drilled.length === 0 ? (
            <p className="py-4 text-center text-body-2-regular text-text-tertiary">
              No applications in this stage.
            </p>
          ) : (
            <ul className="flex max-h-64 flex-col divide-y divide-separator-border overflow-y-auto">
              {drilled.map((application) => (
                <li key={application.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-body-2-medium text-text-primary">
                      {candidateName.get(application.candidate_id) ?? "Candidate"}
                    </p>
                    <p className="truncate text-caption-1-regular text-text-tertiary">
                      Applied {formatDate(application.created_at)}
                    </p>
                  </div>
                  <StatusBadge tone="info">{stageLabel.get(application.stage) ?? application.stage}</StatusBadge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.5fr_1fr]">
        <AreaChart
          title="Applications per month"
          description="Twelve-month application volume."
          data={monthly}
          variant="overlap"
          series={[{ key: "applications", label: "Applications" }]}
          loading={loading}
          error={error}
          height={220}
        />
        <BarList
          title="Requisitions by status"
          description="Open, draft, on hold and closed requisitions."
          data={requisitionStatus}
          formatValue={(value) => `${value} requisitions`}
          loading={loading}
          error={error}
        />
      </div>
    </section>
  );
}
