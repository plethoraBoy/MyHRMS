"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiTeamLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { ContractorRow, PositionRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useCompanies, useContractors, useEmployees, useWorkforcePositions } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const PLANNED_TONE: Record<PositionRow["status"], StatusTone> = {
  active: "success",
  frozen: "warning",
  closed: "neutral",
};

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

  const positionColumns: DataTableColumn<PositionRow>[] = [
    { id: "title", header: "Position", isRowHeader: true, cell: (row) => row.title },
    { id: "company", header: "Company", cell: (row) => companyName.get(row.company_id) ?? row.company_id.slice(0, 8) },
    {
      id: "headcount",
      header: "Filled / planned",
      cell: (row) => `${row.filled_count} / ${row.headcount_planned}`,
    },
    { id: "budget", header: "Annual budget", cell: (row) => (row.annual_budget ? `${row.currency} ${row.annual_budget}` : "—") },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={PLANNED_TONE[row.status]}>{row.status}</StatusBadge> },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: PositionRow) => (
              <div className="flex gap-1">
                {row.status === "active" && (
                  <Button variant="danger" size="xs" disabled={freeze.isPending} onClick={() => freeze.mutate({ id: row.id, status: "frozen" })}>
                    Freeze
                  </Button>
                )}
                {row.status !== "closed" && (
                  <Button variant="danger" size="xs" disabled={freeze.isPending} onClick={() => freeze.mutate({ id: row.id, status: "closed" })}>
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
    { id: "worker", header: "Worker", isRowHeader: true, cell: (row) => row.worker_name },
    { id: "vendor", header: "Vendor", cell: (row) => row.vendor_name },
    { id: "role", header: "Role", cell: (row) => row.role_title },
    { id: "period", header: "Period", cell: (row) => `${row.start_date} → ${row.end_date}` },
    { id: "rate", header: "Daily rate", cell: (row) => `${row.currency} ${row.daily_rate}` },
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
      cell: (row) => (
        <StatusBadge tone={row.status === "active" ? "success" : row.status === "ended" ? "neutral" : "danger"}>
          {row.status}
        </StatusBadge>
      ),
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: ContractorRow) =>
              row.status === "active" ? (
                <Button variant="danger" size="xs" disabled={endContractor.isPending} onClick={() => endContractor.mutate(row.id)}>
                  End
                </Button>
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

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Workforce planning"
        description="Plan positions and budgets against actual headcount, and track contractor engagements."
      />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Workforce views">
        <TabList>
          <Tab id="positions">Positions</Tab>
          <Tab id="contractors">Contractors</Tab>
        </TabList>

        <TabPanel id="positions" className="mt-4">
          {canManage && (
            <div className="mb-4 flex justify-end">
              <ModalTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>Plan position</Button>
                <Modal size="md" aria-label="Plan position">
                  <ModalHeader title="Plan position" description="Filled count tracks employees with this designation." />
                  <ModalBody className="flex flex-col gap-4 py-2">
                    {companySelect}
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Title" value={title} onChange={setTitle} placeholder="Engineer" />
                      <Input label="Planned headcount" value={headcount} onChange={setHeadcount} inputMode="numeric" placeholder="3" />
                    </div>
                    <Input label="Annual budget" value={budget} onChange={setBudget} inputMode="decimal" placeholder="3000000.00" />
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </ModalBody>
                  <ModalFooter>
                    <Button variant="primary" disabled={!companyId || !title.trim() || createPosition.isPending} onClick={() => createPosition.mutate()}>
                      {createPosition.isPending ? "Saving…" : "Plan position"}
                    </Button>
                  </ModalFooter>
                </Modal>
              </ModalTrigger>
            </div>
          )}
          <DataTable
            aria-label="Positions"
            columns={positionColumns}
            rows={positions.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={positions.isLoading}
            error={positions.isError ? <ErrorState title="Could not load positions" message="The planned positions request failed. Try again." /> : undefined}
            empty={<EmptyState icon={RiTeamLine} title="No positions planned" body="Add planned positions to compare budget and headcount." />}
          />
        </TabPanel>

        <TabPanel id="contractors" className="mt-4">
          {canManage && (
            <div className="mb-4 flex justify-end">
              <ModalTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>Add contractor</Button>
                <Modal size="md" aria-label="Add contractor">
                  <ModalHeader title="Contractor engagement" description="Contingent workers supplied by a vendor." />
                  <ModalBody className="flex flex-col gap-4 py-2">
                    {companySelect}
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Vendor" value={vendor} onChange={setVendor} />
                      <Input label="Worker name" value={worker} onChange={setWorker} />
                    </div>
                    <Input label="Role" value={role} onChange={setRole} placeholder="Designer" />
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Start date" value={startDate} onChange={setStartDate} placeholder="2026-02-01" />
                      <Input label="End date" value={endDate} onChange={setEndDate} placeholder="2026-08-01" />
                    </div>
                    <Input label="Daily rate" value={dailyRate} onChange={setDailyRate} inputMode="decimal" placeholder="5000.00" />
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </ModalBody>
                  <ModalFooter>
                    <Button
                      variant="primary"
                      disabled={!companyId || !vendor.trim() || !worker.trim() || !role.trim() || !startDate || !endDate || !dailyRate || createContractor.isPending}
                      onClick={() => createContractor.mutate()}
                    >
                      {createContractor.isPending ? "Saving…" : "Record engagement"}
                    </Button>
                  </ModalFooter>
                </Modal>
              </ModalTrigger>
            </div>
          )}
          <DataTable
            aria-label="Contractor engagements"
            columns={contractorColumns}
            rows={contractors.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={contractors.isLoading}
            error={contractors.isError ? <ErrorState title="Could not load contractors" message="The contractor engagements request failed. Try again." /> : undefined}
            empty={<EmptyState icon={RiTeamLine} title="No contractor engagements" body="Vendor-supplied contingent workers will appear here." />}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
