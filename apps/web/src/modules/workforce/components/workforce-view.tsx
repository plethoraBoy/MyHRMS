"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiTeamLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { ProgressTrack } from "@workspace/ui/components/base/progress/progress";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate } from "@workspace/shared/format";
import type { ContractorRow, PositionRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useCompanies, useContractors, useEmployees, useWorkforcePositions } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const PLANNED_TONE: Record<PositionRow["status"], StatusTone> = {
  active: "success",
  frozen: "warning",
  closed: "neutral",
};

const CONTRACTOR_TONE: Record<ContractorRow["status"], StatusTone> = {
  active: "success",
  ended: "neutral",
  cancelled: "danger",
};

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

export function WorkforceView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.workforceManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const companies = useCompanies();
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = useMemo(
    () => new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`])),
    [employees.data],
  );
  const positions = useWorkforcePositions({ page: 1, per_page: 100 });
  const contractors = useContractors({ page: 1, per_page: 100 });

  const [tab, setTab] = useState("positions");
  const [positionFilter, setPositionFilter] = useState("all");
  const [contractorFilter, setContractorFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState("");
  const [title, setTitle] = useState("");
  const [headcount, setHeadcount] = useState("");
  const [budget, setBudget] = useState("");
  const [vendor, setVendor] = useState("");
  const [worker, setWorker] = useState("");
  const [role, setRole] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [dailyRate, setDailyRate] = useState("");

  const companyName = useMemo(
    () => new Map((companies.data?.data ?? []).map((c) => [c.id, c.name])),
    [companies.data],
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["workforce"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const createPosition = useMutation({
    mutationFn: () =>
      api.createPosition({
        company_id: companyId,
        title,
        headcount_planned: Number(headcount || 0),
        annual_budget: budget || undefined,
      }),
    onSuccess: () => {
      setTitle(""); setHeadcount(""); setBudget(""); setError(null);
      toast.success("Position planned.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to create position"),
  });

  const freeze = useMutation({
    mutationFn: (input: { id: string; status: string }) => api.updatePosition(input.id, { status: input.status }),
    onSuccess: () => { setError(null); toast.success("Position updated."); refresh(); },
    onError: (err) => fail(err, "Unable to update position"),
  });

  const createContractor = useMutation({
    mutationFn: () =>
      api.createContractor({
        company_id: companyId,
        vendor_name: vendor,
        worker_name: worker,
        role_title: role,
        start_date: startDate,
        end_date: endDate,
        daily_rate: dailyRate,
      }),
    onSuccess: () => {
      setVendor(""); setWorker(""); setRole(""); setStartDate(""); setEndDate(""); setDailyRate(""); setError(null);
      toast.success("Contractor engagement recorded.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to record contractor"),
  });

  const endContractor = useMutation({
    mutationFn: (id: string) => api.setContractorStatus(id, { status: "ended" }),
    onSuccess: () => { setError(null); toast.success("Engagement ended."); refresh(); },
    onError: (err) => fail(err, "Unable to end engagement"),
  });

  const positionRows = (positions.data?.data ?? []).filter(
    (row) => positionFilter === "all" || row.status === positionFilter,
  );
  const contractorRows = (contractors.data?.data ?? []).filter(
    (row) => contractorFilter === "all" || row.status === contractorFilter,
  );

  const positionColumns: DataTableColumn<PositionRow>[] = [
    {
      id: "title",
      header: "Position",
      isRowHeader: true,
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-body-2-medium text-text-primary">{row.title}</p>
          <p className="truncate text-caption-1-regular text-text-tertiary">
            {companyName.get(row.company_id) ?? row.company_id.slice(0, 8)}
          </p>
        </div>
      ),
    },
    {
      id: "headcount",
      header: "Filled / planned",
      cell: (row) => (
        <div className="flex w-32 flex-col gap-1.5">
          <span className="text-body-2-medium text-text-primary">
            {row.filled_count} / {row.headcount_planned}
          </span>
          <ProgressTrack
            percentage={row.headcount_planned > 0 ? (row.filled_count / row.headcount_planned) * 100 : 0}
            size="sm"
          />
        </div>
      ),
    },
    {
      id: "budget",
      header: "Annual budget",
      cell: (row) => (row.annual_budget ? `${row.currency} ${Number(row.annual_budget).toLocaleString()}` : "—"),
    },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={PLANNED_TONE[row.status]}>{sentence(row.status)}</StatusBadge> },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: PositionRow) => (
              <div className="flex justify-end gap-1">
                {row.status === "active" && (
                  <Button variant="ghost" size="xs" disabled={freeze.isPending} onClick={() => freeze.mutate({ id: row.id, status: "frozen" })}>
                    Freeze
                  </Button>
                )}
                {row.status !== "closed" && (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={freeze.isPending}
                    onClick={() => {
                      if (window.confirm(`Close position "${row.title}"?`)) freeze.mutate({ id: row.id, status: "closed" });
                    }}
                  >
                    Close
                  </Button>
                )}
              </div>
            ),
          } satisfies DataTableColumn<PositionRow>,
        ]
      : []),
  ];

  const contractorColumns: DataTableColumn<ContractorRow>[] = [
    {
      id: "worker",
      header: "Worker",
      isRowHeader: true,
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-body-2-medium text-text-primary">{row.worker_name}</p>
          <p className="truncate text-caption-1-regular text-text-tertiary">{row.role_title} · {row.vendor_name}</p>
        </div>
      ),
    },
    {
      id: "period",
      header: "Period",
      cell: (row) => `${formatDate(row.start_date)} – ${formatDate(row.end_date)}`,
    },
    { id: "rate", header: "Daily rate", cell: (row) => `${row.currency} ${Number(row.daily_rate).toLocaleString()}` },
    {
      id: "manager",
      header: "Manager",
      cell: (row) =>
        row.manager_employee_id
          ? (employeeName.get(row.manager_employee_id) ?? row.manager_employee_id.slice(0, 8))
          : "—",
    },
    {
      id: "status",
      header: "Status",
      cell: (row) => <StatusBadge tone={CONTRACTOR_TONE[row.status] ?? "neutral"}>{sentence(row.status)}</StatusBadge>,
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: ContractorRow) =>
              row.status === "active" ? (
                <div className="flex justify-end">
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={endContractor.isPending}
                    onClick={() => {
                      if (window.confirm(`End contractor assignment for "${row.worker_name}"?`)) endContractor.mutate(row.id);
                    }}
                  >
                    End
                  </Button>
                </div>
              ) : null,
          } satisfies DataTableColumn<ContractorRow>,
        ]
      : []),
  ];

  const companySelect = (
    <Select label="Company" selectedKey={companyId || "none"} onSelectionChange={(key) => setCompanyId(String(key) === "none" ? "" : String(key))}>
      <SelectItem id="none">Select company</SelectItem>
      {(companies.data?.data ?? []).map((company) => (
        <SelectItem key={company.id} id={company.id}>{company.name}</SelectItem>
      ))}
    </Select>
  );

  const planPositionAction = (
    <DrawerTrigger>
      <Button variant="primary" size="small" leadingIcon={RiAddLine}>Plan position</Button>
      <Drawer placement="end" size="lg" aria-label="Plan position">
        <DrawerHeader title="Plan position" description="Filled count tracks employees with this designation." />
        <DrawerBody className="flex flex-col gap-4 py-2">
          {companySelect}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Title" value={title} onChange={setTitle} placeholder="Engineer" />
            <Input label="Planned headcount" value={headcount} onChange={setHeadcount} inputMode="numeric" placeholder="3" />
          </div>
          <Input label="Annual budget" value={budget} onChange={setBudget} inputMode="decimal" placeholder="3000000.00" />
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        </DrawerBody>
        <DrawerFooter>
          <Button variant="primary" disabled={!companyId || !title.trim() || createPosition.isPending} onClick={() => createPosition.mutate()}>
            {createPosition.isPending ? "Saving…" : "Plan position"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </DrawerTrigger>
  );

  const addContractorAction = (
    <DrawerTrigger>
      <Button variant="primary" size="small" leadingIcon={RiAddLine}>Add contractor</Button>
      <Drawer placement="end" size="lg" aria-label="Add contractor">
        <DrawerHeader title="Contractor engagement" description="Contingent workers supplied by a vendor." />
        <DrawerBody className="flex flex-col gap-4 py-2">
          {companySelect}
          <div className="grid grid-cols-2 gap-3">
            <Input label="Vendor" value={vendor} onChange={setVendor} />
            <Input label="Worker name" value={worker} onChange={setWorker} />
          </div>
          <Input label="Role" value={role} onChange={setRole} placeholder="Designer" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Start date" type="date" value={startDate} onChange={setStartDate} />
            <Input label="End date" type="date" value={endDate} onChange={setEndDate} />
          </div>
          <Input label="Daily rate" value={dailyRate} onChange={setDailyRate} inputMode="decimal" placeholder="5000.00" />
          {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
        </DrawerBody>
        <DrawerFooter>
          <Button
            variant="primary"
            disabled={!companyId || !vendor.trim() || !worker.trim() || !role.trim() || !startDate || !endDate || !dailyRate || createContractor.isPending}
            onClick={() => createContractor.mutate()}
          >
            {createContractor.isPending ? "Saving…" : "Record engagement"}
          </Button>
        </DrawerFooter>
      </Drawer>
    </DrawerTrigger>
  );

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Workforce planning"
        description="Plan positions and budgets against actual headcount, and track contractor engagements."
        actions={canManage && (tab === "positions" ? planPositionAction : addContractorAction)}
      />

      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Workforce views" selectedKey={tab} onSelectionChange={(key) => setTab(String(key))}>
        <TabList>
          <Tab id="positions">Positions</Tab>
          <Tab id="contractors">Contractors</Tab>
        </TabList>

        <TabPanel id="positions">
          <DataTable
            aria-label="Positions"
            columns={positionColumns}
            rows={positionRows}
            rowId={(row) => row.id}
            isLoading={positions.isLoading}
            error={
              positions.isError ? (
                <ErrorState
                  title="Could not load positions"
                  message="The planned positions request failed."
                  retry={<Button variant="secondary" size="small" onClick={() => positions.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiTeamLine}
                title={positionFilter === "all" ? "No positions planned" : "No positions with this status"}
                body={positionFilter === "all" ? "Plan a position to compare budget and headcount." : "Clear the filter to see every position."}
              />
            }
            toolbar={
              <Select aria-label="Filter by status" className="w-40" selectedKey={positionFilter} onSelectionChange={(key) => setPositionFilter(String(key))}>
                <SelectItem id="all">All statuses</SelectItem>
                <SelectItem id="active">Active</SelectItem>
                <SelectItem id="frozen">Frozen</SelectItem>
                <SelectItem id="closed">Closed</SelectItem>
              </Select>
            }
            onResetFilters={() => setPositionFilter("all")}
            filtersActive={positionFilter !== "all"}
          />
        </TabPanel>

        <TabPanel id="contractors">
          <DataTable
            aria-label="Contractor engagements"
            columns={contractorColumns}
            rows={contractorRows}
            rowId={(row) => row.id}
            isLoading={contractors.isLoading}
            error={
              contractors.isError ? (
                <ErrorState
                  title="Could not load contractors"
                  message="The contractor engagements request failed."
                  retry={<Button variant="secondary" size="small" onClick={() => contractors.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiTeamLine}
                title={contractorFilter === "all" ? "No contractor engagements" : "No contractors with this status"}
                body={contractorFilter === "all" ? "Record a vendor engagement to track contingent workers here." : "Clear the filter to see every engagement."}
              />
            }
            toolbar={
              <Select aria-label="Filter by status" className="w-40" selectedKey={contractorFilter} onSelectionChange={(key) => setContractorFilter(String(key))}>
                <SelectItem id="all">All statuses</SelectItem>
                <SelectItem id="active">Active</SelectItem>
                <SelectItem id="ended">Ended</SelectItem>
                <SelectItem id="cancelled">Cancelled</SelectItem>
              </Select>
            }
            onResetFilters={() => setContractorFilter("all")}
            filtersActive={contractorFilter !== "all"}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
