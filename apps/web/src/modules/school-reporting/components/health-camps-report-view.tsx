"use client";

import { RiTentLine } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { formatDate } from "@workspace/shared/format";
import { useReportHealthCamps } from "@workspace/api-client/hooks";

const STATUS_TONE: Record<string, StatusTone> = {
  scheduled: "info",
  in_progress: "warning",
  completed: "success",
  cancelled: "neutral",
};

const STATUS_LABEL: Record<string, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  completed: "Completed",
  cancelled: "Cancelled",
};

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <SectionCard bodyClassName="p-4 sm:p-5">
      <p className="text-caption-1-medium text-text-secondary">{label}</p>
      <p className="mt-1 text-title-1-semibold tabular-nums text-text-primary">{value}</p>
    </SectionCard>
  );
}

export function HealthCampsReportView() {
  const { data, isLoading, isError, refetch } = useReportHealthCamps();

  const rows = data?.data ?? [];
  const totals = rows.reduce<{ participants: number; screened: number; referred: number }>(
    (sum, row: any) => ({
      participants: sum.participants + Number(row.total_participants ?? 0),
      screened: sum.screened + Number(row.screened ?? 0),
      referred: sum.referred + Number(row.referred ?? 0),
    }),
    { participants: 0, screened: 0, referred: 0 },
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Health camps report"
        description="Participation, screening and referral totals for every camp."
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Camps" value={rows.length.toLocaleString()} />
        <Metric label="Participants" value={totals.participants.toLocaleString()} />
        <Metric label="Screened" value={totals.screened.toLocaleString()} />
        <Metric label="Referred" value={totals.referred.toLocaleString()} />
      </div>

      <DataTable
        aria-label="Health camp report"
        columns={[
          {
            id: "camp_name",
            isRowHeader: true,
            header: "Camp",
            cell: (row: any) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-text-primary">{row.camp_name}</p>
                {row.camp_code ? (
                  <p className="truncate font-mono text-caption-1-regular text-text-tertiary">
                    {row.camp_code}
                  </p>
                ) : null}
              </div>
            ),
          },
          { id: "camp_date", header: "Date", cell: (row: any) => formatDate(row.camp_date) },
          {
            id: "total_participants",
            header: "Participants",
            cell: (row: any) => <span className="tabular-nums">{row.total_participants}</span>,
          },
          {
            id: "screened",
            header: "Screened",
            cell: (row: any) => <span className="tabular-nums">{row.screened}</span>,
          },
          {
            id: "referred",
            header: "Referred",
            cell: (row: any) => <span className="tabular-nums">{row.referred}</span>,
          },
          {
            id: "status",
            header: "Status",
            cell: (row: any) => (
              <StatusBadge tone={STATUS_TONE[row.status] ?? "neutral"}>
                {STATUS_LABEL[row.status] ?? row.status}
              </StatusBadge>
            ),
          },
        ]}
        rows={rows}
        rowId={(row: any) => row.camp_id}
        isLoading={isLoading}
        error={
          isError ? (
            <ErrorState
              title="Could not load health camp report"
              message="The health camp report request failed. Check your connection and try again."
              retry={
                <Button variant="secondary" size="small" onClick={() => void refetch()}>
                  Try again
                </Button>
              }
            />
          ) : undefined
        }
        empty={
          <EmptyState
            icon={RiTentLine}
            title="No camp data yet"
            body="Numbers appear here once health camps have participants and screenings."
          />
        }
      />
    </div>
  );
}
