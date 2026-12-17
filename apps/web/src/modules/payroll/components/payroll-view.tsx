"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  RiAddLine,
  RiCheckLine,
  RiFileList3Line,
  RiLockLine,
  RiMoneyRupeeCircleLine,
  RiPlayLine,
} from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { downloadCsv, formatDate } from "@workspace/shared/format";
import type { PayrollRunRow, PayslipRow, SalaryComponentRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useEmployees,
  usePayrollComponents,
  usePayrollRun,
  usePayrollRuns,
  usePayrollSalaries,
  usePayslip,
  usePayslips,
} from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { PayrollAnalytics } from "@/modules/analytics/components/payroll-analytics";

const RUN_TONE: Record<PayrollRunRow["status"], StatusTone> = {
  draft: "neutral",
  processed: "warning",
  approved: "info",
  finalized: "success",
  reversed: "danger",
};

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function monthLabel(year: number, month: number): string {
  return `${MONTHS[month - 1] ?? month} ${year}`;
}

function amount(value: string | null | undefined, currency = "INR"): string {
  if (value === null || value === undefined) return "—";
  return `${currency} ${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function PayrollView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const queryClient = useQueryClient();
  const canManage = permissions.includes(PERMISSIONS.payrollManage) || permissions.includes("*");
  const canProcess = permissions.includes(PERMISSIONS.payrollProcess) || permissions.includes("*");
  const canApprove = permissions.includes(PERMISSIONS.payrollApprove) || permissions.includes("*");

  // Only load a tab's data once that tab is opened: the payroll page mounts
  // runs, configuration and payslips queries together otherwise.
  const [payrollTab, setPayrollTab] = useState("runs");
  const runs = usePayrollRuns();
  const components = usePayrollComponents(canManage && payrollTab === "configuration");
  const salaries = usePayrollSalaries(canManage && payrollTab === "configuration");
  const payslips = usePayslips({ page: 1, per_page: 50 }, payrollTab === "payslips");
  const employees = useEmployees({ page: 1, per_page: 200 });

  const [viewRunId, setViewRunId] = useState<string | null>(null);
  const [viewSlipId, setViewSlipId] = useState<string | null>(null);
  const runDetail = usePayrollRun(viewRunId);
  const slipDetail = usePayslip(viewSlipId);

  const [runYear, setRunYear] = useState(String(new Date().getFullYear()));
  const [runMonth, setRunMonth] = useState(String(new Date().getMonth() + 1));
  const [componentCode, setComponentCode] = useState("");
  const [componentName, setComponentName] = useState("");
  const [componentKind, setComponentKind] = useState<"earning" | "deduction">("earning");
  const [componentCalc, setComponentCalc] = useState<"fixed" | "percent_of_basic">("fixed");
  const [componentValue, setComponentValue] = useState("");
  const [salaryEmployee, setSalaryEmployee] = useState("");
  const [salaryAmount, setSalaryAmount] = useState("");
  const [salaryFrom, setSalaryFrom] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });

  const createRun = useMutation({
    mutationFn: () => api.createPayrollRun({ year: Number(runYear), month: Number(runMonth) }),
    onSuccess: (result) => {
      setError(null);
      toast.success("Payroll run created successfully.");
      refresh();
      setViewRunId(result.data.id);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create run"),
  });

  const processRun = useMutation({
    mutationFn: (id: string) => api.processPayrollRun(id),
    onSuccess: () => {
      toast.success("Payroll processed successfully.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to process run"),
  });

  const approveRun = useMutation({
    mutationFn: (id: string) => api.approvePayrollRun(id),
    onSuccess: () => {
      toast.success("Payroll run approved successfully.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to approve run"),
  });

  const finalizeRun = useMutation({
    mutationFn: (id: string) => api.finalizePayrollRun(id),
    onSuccess: () => {
      toast.success("Payroll run finalized successfully.");
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to finalize run"),
  });

  const exportRun = useMutation({
    mutationFn: (id: string) => api.exportPayrollRunCsv(id),
    onSuccess: (result) => {
      const run = runDetail.data?.data.run;
      downloadCsv(run ? `payroll-${run.year}-${run.month}.csv` : "payroll-register.csv", result.data);
      toast.success("Payroll register exported.");
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Export failed"),
  });

  const createComponent = useMutation({
    mutationFn: () =>
      api.createPayrollComponent({
        code: componentCode,
        name: componentName,
        kind: componentKind,
        calc_type: componentCalc,
        amount: componentCalc === "fixed" ? componentValue : undefined,
        percent: componentCalc === "percent_of_basic" ? componentValue : undefined,
      }),
    onSuccess: () => {
      setComponentCode("");
      setComponentName("");
      setComponentValue("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create component"),
  });

  const createSalary = useMutation({
    mutationFn: () =>
      api.createPayrollSalary({
        employee_id: salaryEmployee,
        basic_amount: salaryAmount,
        effective_from: salaryFrom,
      }),
    onSuccess: () => {
      setSalaryEmployee("");
      setSalaryAmount("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to assign salary"),
  });

  const employeeName = (id: string) => {
    const employee = (employees.data?.data ?? []).find((e) => e.id === id);
    return employee ? `${employee.first_name} ${employee.last_name}` : id.slice(0, 8);
  };

  const runColumns: DataTableColumn<PayrollRunRow>[] = [
    { id: "period", header: "Period", isRowHeader: true, cell: (run) => monthLabel(run.year, run.month) },
    {
      id: "status",
      header: "Status",
      cell: (run) => <StatusBadge tone={RUN_TONE[run.status]}>{run.status}</StatusBadge>,
    },
    { id: "gross", header: "Earnings", cell: (run) => amount(run.totals_earnings) },
    { id: "deductions", header: "Deductions", cell: (run) => amount(run.totals_deductions) },
    { id: "net", header: "Net", cell: (run) => amount(run.totals_net) },
    {
      id: "actions",
      header: "",
      cell: (run) => (
        <div className="flex gap-1">
          <Button variant="secondary" size="xs" onClick={() => setViewRunId(run.id)}>
            View
          </Button>
          {canProcess && run.status === "draft" && (
            <Button variant="ghost" size="xs" leadingIcon={RiPlayLine} disabled={processRun.isPending} onClick={() => processRun.mutate(run.id)}>
              Process
            </Button>
          )}
          {canApprove && run.status === "processed" && (
            <Button variant="ghost" size="xs" leadingIcon={RiCheckLine} disabled={approveRun.isPending} onClick={() => approveRun.mutate(run.id)}>
              Approve
            </Button>
          )}
          {canApprove && run.status === "approved" && (
            <Button variant="ghost" size="xs" leadingIcon={RiLockLine} disabled={finalizeRun.isPending} onClick={() => finalizeRun.mutate(run.id)}>
              Finalize
            </Button>
          )}
        </div>
      ),
    },
  ];

  const componentColumns: DataTableColumn<SalaryComponentRow>[] = [
    { id: "code", header: "Code", isRowHeader: true, cell: (row) => row.code },
    { id: "name", header: "Name", cell: (row) => row.name },
    { id: "kind", header: "Kind", cell: (row) => <StatusBadge tone={row.kind === "earning" ? "success" : "danger"}>{row.kind}</StatusBadge> },
    { id: "calc", header: "Calculation", cell: (row) => row.calc_type === "fixed" ? amount(row.amount) : `${row.percent}% of basic` },
    { id: "from", header: "Effective", cell: (row) => formatDate(row.effective_from) },
  ];

  const slipColumns: DataTableColumn<PayslipRow>[] = [
    { id: "period", header: "Period", isRowHeader: true, cell: (row) => monthLabel(row.period_year, row.period_month) },
    { id: "employee", header: "Employee", cell: (row) => employeeName(row.employee_id) },
    { id: "gross", header: "Gross", cell: (row) => amount(row.gross, row.currency) },
    { id: "deductions", header: "Deductions", cell: (row) => amount(row.deductions, row.currency) },
    { id: "net", header: "Net", cell: (row) => amount(row.net, row.currency) },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="secondary" size="xs" onClick={() => setViewSlipId(row.id)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payroll"
        description="Salary components, payroll runs and payslips."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.payrollProcess}>
            <ModalTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine}>
                New payroll run
              </Button>
              <Modal size="sm" aria-label="New payroll run">
                <ModalHeader title="New payroll run" description="One live run per period." />
                <ModalBody className="flex flex-col gap-4 py-2">
                  <Input label="Year" value={runYear} onChange={setRunYear} inputMode="numeric" />
                  <Select label="Month" selectedKey={runMonth} onSelectionChange={(key) => setRunMonth(String(key ?? "1"))}>
                    {MONTHS.map((month, index) => (
                      <SelectItem key={String(index + 1)} id={String(index + 1)}>{month}</SelectItem>
                    ))}
                  </Select>
                  {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                </ModalBody>
                <ModalFooter>
                  <Button variant="primary" disabled={createRun.isPending} onClick={() => createRun.mutate()}>
                    {createRun.isPending ? "Creating…" : "Create draft run"}
                  </Button>
                </ModalFooter>
              </Modal>
            </ModalTrigger>
          </PermissionGate>
        }
      />

      <PayrollAnalytics />

      {error && !createRun.isPending && (
        <p role="alert" className="rounded-xl border border-border-error-default px-3 py-2 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs
        aria-label="Payroll views"
        selectedKey={payrollTab}
        onSelectionChange={(key) => setPayrollTab(String(key))}
      >
        <TabList>
          <Tab id="runs">Runs</Tab>
          {canManage && <Tab id="configuration">Configuration</Tab>}
          <Tab id="payslips">My payslips</Tab>
        </TabList>

        <TabPanel id="runs" className="mt-4">
          <DataTable
            aria-label="Payroll runs"
            columns={runColumns}
            rows={runs.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={runs.isLoading}
            empty={
              <EmptyState
                icon={RiMoneyRupeeCircleLine}
                title="No payroll runs yet"
                body="Create a run for a period once salary components and salaries are configured."
              />
            }
          />
        </TabPanel>

        {canManage && (
          <TabPanel id="configuration" className="mt-4">
            <div className="flex flex-col gap-6">
              <SectionCard
                title="Salary components"
                description="Earnings and deductions applied to every payslip."
                action={
                  <ModalTrigger>
                    <Button variant="secondary" size="small" leadingIcon={RiAddLine}>Add component</Button>
                    <Modal size="sm" aria-label="Add salary component">
                      <ModalHeader title="Add salary component" />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Input label="Code" value={componentCode} onChange={(v) => setComponentCode(v.toUpperCase())} placeholder="HRA" />
                        <Input label="Name" value={componentName} onChange={setComponentName} placeholder="House rent allowance" />
                        <Select label="Kind" selectedKey={componentKind} onSelectionChange={(key) => setComponentKind((key as "earning" | "deduction") ?? "earning")}>
                          <SelectItem id="earning">Earning</SelectItem>
                          <SelectItem id="deduction">Deduction</SelectItem>
                        </Select>
                        <Select label="Calculation" selectedKey={componentCalc} onSelectionChange={(key) => setComponentCalc((key as "fixed" | "percent_of_basic") ?? "fixed")}>
                          <SelectItem id="fixed">Fixed amount</SelectItem>
                          <SelectItem id="percent_of_basic">Percent of basic</SelectItem>
                        </Select>
                        <Input
                          label={componentCalc === "fixed" ? "Amount" : "Percent"}
                          value={componentValue}
                          onChange={setComponentValue}
                          inputMode="decimal"
                          hint={componentCalc === "fixed" ? "e.g. 25000.00" : "e.g. 40 for 40%"}
                        />
                        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!componentCode.trim() || !componentName.trim() || !componentValue || createComponent.isPending} onClick={() => createComponent.mutate()}>
                          {createComponent.isPending ? "Creating…" : "Create component"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>
                }
              >
                <DataTable
                  flush
                  aria-label="Salary components"
                  columns={componentColumns}
                  rows={components.data?.data ?? []}
                  rowId={(row) => row.id}
                  isLoading={components.isLoading}
                  empty={<EmptyState icon={RiFileList3Line} title="No components configured" body="Add earnings and deductions before processing payroll." />}
                />
              </SectionCard>

              <SectionCard
                title="Employee salaries"
                description="Effective-dated basic salary per employee."
                action={
                  <ModalTrigger>
                    <Button variant="secondary" size="small" leadingIcon={RiAddLine}>Assign salary</Button>
                    <Modal size="sm" aria-label="Assign salary">
                      <ModalHeader title="Assign salary" description="The latest effective salary is used for a run." />
                      <ModalBody className="flex flex-col gap-4 py-2">
                        <Select label="Employee" selectedKey={salaryEmployee || null} onSelectionChange={(key) => setSalaryEmployee(String(key ?? ""))}>
                          {(employees.data?.data ?? []).map((employee) => (
                            <SelectItem key={employee.id} id={employee.id}>
                              {employee.first_name} {employee.last_name} · {employee.employee_number}
                            </SelectItem>
                          ))}
                        </Select>
                        <Input label="Basic amount" value={salaryAmount} onChange={setSalaryAmount} inputMode="decimal" placeholder="50000.00" />
                        <Input label="Effective from" type="date" value={salaryFrom} onChange={setSalaryFrom} />
                      </ModalBody>
                      <ModalFooter>
                        <Button variant="primary" disabled={!salaryEmployee || !salaryAmount || createSalary.isPending} onClick={() => createSalary.mutate()}>
                          {createSalary.isPending ? "Saving…" : "Assign salary"}
                        </Button>
                      </ModalFooter>
                    </Modal>
                  </ModalTrigger>
                }
              >
                <ul className="divide-y divide-separator-border">
                  {(salaries.data?.data ?? []).map((salary) => (
                    <li key={salary.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                      <span className="min-w-0 flex-1 truncate text-body-2-medium text-text-primary">{employeeName(salary.employee_id)}</span>
                      <span className="text-body-2-medium text-text-primary">{amount(salary.basic_amount, salary.currency)}</span>
                      <span className="text-caption-1-regular text-text-tertiary">from {formatDate(salary.effective_from)}</span>
                    </li>
                  ))}
                  {(salaries.data?.data ?? []).length === 0 && (
                    <li className="px-5 py-8 text-center text-body-2-regular text-text-tertiary">No salaries assigned yet.</li>
                  )}
                </ul>
              </SectionCard>
            </div>
          </TabPanel>
        )}

        <TabPanel id="payslips" className="mt-4">
          <DataTable
            aria-label="My payslips"
            columns={slipColumns}
            rows={payslips.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={payslips.isLoading}
            empty={<EmptyState icon={RiMoneyRupeeCircleLine} title="No payslips yet" body="Payslips appear here once a payroll run is processed." />}
          />
        </TabPanel>
      </Tabs>

      {/* Run detail */}
      <ModalTrigger isOpen={viewRunId !== null} onOpenChange={(isOpen) => !isOpen && setViewRunId(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="md" aria-label="Payroll run detail">
          <ModalHeader
            title={runDetail.data ? monthLabel(runDetail.data.data.run.year, runDetail.data.data.run.month) : "Payroll run"}
            description={runDetail.data ? `Status: ${runDetail.data.data.run.status}` : undefined}
          />
          <ModalBody className="py-2">
            {runDetail.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading…</p>
            ) : (
              <BorderedList>
                {(runDetail.data?.data.payslips ?? []).map((slip) => (
                  <li key={slip.id} className="flex items-center gap-3 py-2">
                    <span className="min-w-0 flex-1 truncate text-body-2-medium text-text-primary">{employeeName(slip.employee_id)}</span>
                    <span className="text-body-2-regular text-text-secondary">{amount(slip.gross, slip.currency)}</span>
                    <span className="text-body-2-medium text-text-primary">{amount(slip.net, slip.currency)}</span>
                  </li>
                ))}
              </BorderedList>
            )}
          </ModalBody>
          <ModalFooter>
            <Button
              variant="secondary"
              size="small"
              disabled={!runDetail.data || exportRun.isPending}
              onClick={() => viewRunId && exportRun.mutate(viewRunId)}
            >
              {exportRun.isPending ? "Exporting…" : "Export CSV"}
            </Button>
          </ModalFooter>
        </Modal>
      </ModalTrigger>

      {/* Payslip detail */}
      <ModalTrigger isOpen={viewSlipId !== null} onOpenChange={(isOpen) => !isOpen && setViewSlipId(null)}>
        <span className="hidden" aria-hidden />
        <Modal size="sm" aria-label="Payslip detail">
          <ModalHeader
            title={slipDetail.data ? monthLabel(slipDetail.data.data.payslip.period_year, slipDetail.data.data.payslip.period_month) : "Payslip"}
            description={slipDetail.data ? `Net ${amount(slipDetail.data.data.payslip.net, slipDetail.data.data.payslip.currency)}` : undefined}
          />
          <ModalBody className="py-2">
            <ul className="divide-y divide-separator-border">
              {(slipDetail.data?.data.items ?? []).map(([code, name, kind, value]) => (
                <li key={`${code}-${kind}`} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-2-medium text-text-primary">{name}</span>
                    <span className="block text-caption-1-regular text-text-tertiary">{code}</span>
                  </span>
                  <span className={kind === "deduction" ? "text-body-2-medium text-text-error-primary" : "text-body-2-medium text-text-primary"}>
                    {kind === "deduction" ? "−" : "+"} {Number(value).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </li>
              ))}
            </ul>
          </ModalBody>
        </Modal>
      </ModalTrigger>
    </div>
  );
}

/** Simple bordered list used inside the run-detail modal. */
function BorderedList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-separator-border">{children}</ul>;
}
