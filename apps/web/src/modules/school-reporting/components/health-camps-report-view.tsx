"use client";

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { useReportHealthCamps } from "@workspace/api-client/hooks";

export function HealthCampsReportView() {
  const { data, isError, refetch } = useReportHealthCamps();

  const rows = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Health Camp Report" description="Camp participation, screening, and referral summary." />

      <SectionCard className="p-5">
        {isError ? (
          <ErrorState
            title="Could not load health camp report"
            message="The health camp report request failed. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
          />
        ) : rows.length > 0 ? (
          <DataTable
            aria-label="Health Camp Report"
            columns={[
              { id: "camp_name", header: "Camp Name", cell: (row: any) => row.camp_name },
              { id: "camp_code", header: "Code", cell: (row: any) => row.camp_code },
              { id: "camp_date", header: "Date", cell: (row: any) => row.camp_date },
              { id: "total_participants", header: "Participants", cell: (row: any) => String(row.total_participants) },
              { id: "screened", header: "Screened", cell: (row: any) => String(row.screened) },
              { id: "referred", header: "Referred", cell: (row: any) => String(row.referred) },
              { id: "status", header: "Status", cell: (row: any) => row.status },
            ]}
            rows={rows}
            rowId={(row: any) => row.camp_id}
            empty={<EmptyState title="No data" />}
          />
        ) : (
          <EmptyState title="No data" body="No health camp data available." />
        )}
      </SectionCard>
    </div>
  );
}
