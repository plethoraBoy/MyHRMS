"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  RiAddLine,
  RiCheckLine,
  RiFileList3Line,
  RiInformationLine,
  RiLockLine,
  RiMoneyRupeeCircleLine,
  RiPlayLine,
} from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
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

const RUN_FLOW: { status: PayrollRunRow["status"]; label: string; description: string }[] = [
  { status: "draft", label: "Draft", description: "Run created for a period. Review before processing." },
  { status: "processed", label: "Processed", description: "Payslips calculated from salaries and components." },
  { status: "approved", label: "Approved", description: "Reviewed and approved for payout." },
  { status: "finalized", label: "Finalized", description: "Locked. Payslips are final for this period." },
];

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

function monthLabel(year: number, month: number): string {
  return `${MONTHS[month - 1] ?? month} ${year}`;
}

function amount(value: string | null | undefined, currency = "INR"): string {
  if (value === null || value === undefined) return "—";
  return `${currency} ${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function TotalsStrip({ earnings, deductions, net, currency = "INR" }: { earnings: string; deductions: string; net: string; currency?: string }) {
  return (
    <dl className="grid grid-cols-3 gap-3 rounded-2xl border border-separator-border bg-background-secondary-default p-4">
      {[
        { label: "Earnings", value: amount(earnings, currency) },
        { label: "Deductions", value: amount(deductions, currency) },
        { label: "Net", value: amount(net, currency) },
      ].map((item) => (
        <div key={item.label}>
          <dt className="text-caption-1-medium text-text-tertiary">{item.label}</dt>
          <dd className="mt-0.5 truncate text-body-2-semibold text-text-primary tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RunFlowIndicator({ status }: { status: PayrollRunRow["status"] }) {
  const currentIndex = RUN_FLOW.findIndex((step) => step.status === status);
  const isReversed = status === "reversed";

  if (isReversed) {
    return (
      <div className="rounded-xl border border-border-error-default bg-background-primary-default px-4 py-3">
        <p className="text-body-2-medium text-text-error-primary">This run was reversed.</p>
        <p className="mt-1 text-caption-1-regular text-text-secondary">Create a new run for the period if you need to reprocess payroll.</p>
      </div>
    );
  }

  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Payroll run progress">
      {RUN_FLOW.map((step, index) => {
        const done = currentIndex > index;
        const current = currentIndex === index;
        return (
          <li
            key={step.status}
            className={[
              "rounded-xl border px-3 py-2",
              current
                ? "border-border-brand-default bg-background-primary-default"
                : done
                  ? "border-separator-border bg-background-secondary-default"
                  : "border-separator-border bg-background-primary-default",
            ].join(" ")}
            aria-current={current ? "step" : undefined}
          >
            <div className="flex items-center gap-2">
              <span
                className={[
                  "flex size-5 items-center justify-center rounded-full text-caption-2-semibold",
                  current
                    ? "bg-background-brand-default text-text-primary-onbrand"
                    : done
                      ? "bg-background-secondary-default text-text-primary"
                      : "bg-background-tertiary-default text-text-tertiary",
                ].join(" ")}
              >
                {done ? <RiCheckLine className="size-3" aria-hidden /> : index + 1}
              </span>
              <span className={current ? "text-caption-1-semibold text-text-primary" : "text-caption-1-medium text-text-secondary"}>
                {step.label}
              </span>
            </div>
            <p className="mt-1 text-caption-2-regular text-text-tertiary">{step.description}</p>
          </li>
        );
      })}
    </ol>
  );
}

function runNextAction(status: PayrollRunRow["status"]): { label: string; hint: string } | null {
  switch (status) {
    case "draft":
      return { label: "Process run", hint: "Processing calculates payslips for active employees using their effective salary and active components." };
    case "processed":
      return { label: "Approve run", hint: "Review the payslips below, then approve when the numbers look right." };
    case "approved":
      return { label: "Finalize run", hint: "Finalizing locks the run and marks payslips as final for this period." };
    default:
      return null;
  }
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
  const [pageError, setPageError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const salaryFileRef = useRef<HTMLInputElement>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const clearErrors = () => { setPageError(null); setFormError(null); };

  const createRun = useMutation({
    mutationFn: () => api.createPayrollRun({ year: Number(runYear), month: Number(runMonth) }),
    onSuccess: (result) => {
      clearErrors();
      toast.success("Payroll run created successfully.");
      refresh();
      setViewRunId(result.data.id);
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "Unable to create run"),
  });

  const processRun = useMutation({
    mutationFn: (id: string) => api.processPayrollRun(id),
    onSuccess: () => {
      clearErrors();
      toast.success("Payroll processed successfully. Review payslips, then approve.");
      refresh();
    },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to process run"),
  });

  const approveRun = useMutation({
    mutationFn: (id: string) => api.approvePayrollRun(id),
    onSuccess: () => {
      clearErrors();
      toast.success("Payroll run approved. You can now finalize it.");
      refresh();
    },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to approve run"),
  });

  const finalizeRun = useMutation({
    mutationFn: (id: string) => api.finalizePayrollRun(id),
    onSuccess: () => {
      clearErrors();
      toast.success("Payroll run finalized. Payslips are now locked.");
      refresh();
    },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to finalize run"),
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

  const isTenantAdmin = (user?.roles ?? []).some((r) => r === "tenant_admin" || r === "super_admin");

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
      clearErrors();
      refresh();
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "Unable to create component"),
  });

  const seedComponents = useMutation({
    mutationFn: () => api.seedDefaultPayrollComponents(),
    onSuccess: (res) => { toast.success(`Default components added (${(res as any).data?.created ?? 0} new).`); refresh(); },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to load default components"),
  });

  const deleteComponent = useMutation({
    mutationFn: (id: string) => api.deletePayrollComponent(id),
    onSuccess: () => { toast.success("Component deleted."); refresh(); },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to delete component"),
  });

  const [editingComponent, setEditingComponent] = useState<SalaryComponentRow | null>(null);
  const [editCompName, setEditCompName] = useState("");
  const [editCompKind, setEditCompKind] = useState<"earning" | "deduction">("earning");
  const [editCompCalc, setEditCompCalc] = useState<"fixed" | "percent_of_basic">("fixed");
  const [editCompValue, setEditCompValue] = useState("");

  const updateComponent = useMutation({
    mutationFn: () => api.updatePayrollComponent(editingComponent!.id, {
      name: editCompName,
      kind: editCompKind,
      calc_type: editCompCalc,
      amount: editCompCalc === "fixed" ? editCompValue : null,
      percent: editCompCalc === "percent_of_basic" ? editCompValue : null,
    }),
    onSuccess: () => { toast.success("Component updated."); setEditingComponent(null); clearErrors(); refresh(); },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "Unable to update component"),
  });

  const deletePayslip = useMutation({
    mutationFn: (id: string) => api.deletePayslip(id),
    onSuccess: () => { toast.success("Payslip deleted."); setViewSlipId(null); refresh(); },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to delete payslip"),
  });

  const resetRun = useMutation({
    mutationFn: (id: string) => api.resetPayrollRun(id),
    onSuccess: () => { toast.success("Run reset to draft. You can edit and reprocess."); refresh(); },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to reset run"),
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
      clearErrors();
      refresh();
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "Unable to assign salary"),
  });

  const importSalaries = useMutation({
    mutationFn: (csv: string) => api.importSalariesCsv({ csv }),
    onSuccess: (res) => {
      const d = (res as any).data ?? res;
      const errs = d.errors?.length ?? 0;
      toast.success(errs ? `Imported ${d.created}/${d.total} salaries (${errs} row errors)` : `Imported ${d.created} salaries.`);
      if (errs) setPageError(`Import completed with ${errs} row error(s). First: ${d.errors?.[0]?.error ?? ""}`);
      else clearErrors();
      refresh();
    },
    onError: (err) => setPageError(err instanceof ApiError ? err.message : "Unable to import salaries"),
  });

  const handleSalaryFile = async (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setPageError("Please upload a .csv file (from Excel: Save As > CSV).");
      return;
    }
    const csv = await file.text();
    importSalaries.mutate(csv);
  };

  const employeeName = (id: string) => {
    const employee = (employees.data?.data ?? []).find((e) => e.id === id);
    return employee ? `${employee.first_name} ${employee.last_name}` : id.slice(0, 8);
  };

  const runColumns: DataTableColumn<PayrollRunRow>[] = [
    {
      id: "period",
      header: "Period",
      isRowHeader: true,
      cell: (run) => (
        <div className="min-w-0">
          <p className="text-body-2-medium text-text-primary">{monthLabel(run.year, run.month)}</p>
          {run.processed_at && (
            <p className="text-caption-1-regular text-text-tertiary">Processed {formatDate(run.processed_at)}</p>
          )}
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (run) => <StatusBadge tone={RUN_TONE[run.status]}>{sentence(run.status)}</StatusBadge>,
    },
    { id: "gross", header: "Earnings", cell: (run) => amount(run.totals_earnings) },
    { id: "deductions", header: "Deductions", cell: (run) => amount(run.totals_deductions) },
    { id: "net", header: "Net", cell: (run) => amount(run.totals_net) },
    {
      id: "actions",
      header: "",
      cell: (run) => (
        <div className="flex justify-end gap-1">
          <Button variant="secondary" size="xs" onClick={() => { clearErrors(); setViewRunId(run.id); }}>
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
    {
      id: "code",
      header: "Component",
      isRowHeader: true,
      cell: (row) => (
        <div className="min-w-0">
          <p className="truncate text-body-2-medium text-text-primary">{row.name}</p>
          <p className="text-caption-1-regular text-text-tertiary">{row.code}</p>
        </div>
      ),
    },
    {
      id: "kind",
      header: "Kind",
      cell: (row) => <StatusBadge tone={row.kind === "earning" ? "success" : "danger"}>{sentence(row.kind)}</StatusBadge>,
    },
    {
      id: "calc",
      header: "Calculation",
      cell: (row) => (row.calc_type === "fixed" ? amount(row.amount) : `${row.percent}% of basic`),
    },
    { id: "from", header: "Effective", cell: (row) => formatDate(row.effective_from) },
    {
      id: "actions",
      header: "",
      cell: (row) => isTenantAdmin ? (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="xs" onClick={() => { clearErrors(); setEditingComponent(row); setEditCompName(row.name); setEditCompKind(row.kind as "earning" | "deduction"); setEditCompCalc(row.calc_type as "fixed" | "percent_of_basic"); setEditCompValue(String(row.amount ?? row.percent ?? "")); }}>
            Edit
          </Button>
          <Button
            variant="danger"
            size="xs"
            disabled={deleteComponent.isPending}
            onClick={() => {
              if (window.confirm(`Delete salary component "${row.name}" (${row.code})?`)) deleteComponent.mutate(row.id);
            }}
          >
            Delete
          </Button>
        </div>
      ) : null,
    },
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
        <div className="flex justify-end">
          <Button variant="secondary" size="xs" onClick={() => { clearErrors(); setViewSlipId(row.id); }}>
            View
          </Button>
        </div>
      ),
    },
  ];

  const salaryRows = salaries.data?.data ?? [];
  const runPayslips = runDetail.data?.data.payslips ?? [];
  const selectedRun = runDetail.data?.data.run ?? null;
  const nextAction = selectedRun ? runNextAction(selectedRun.status) : null;

  const runActionButton = (run: PayrollRunRow, size: "xs" | "small" = "small") => {
    if (canProcess && run.status === "draft") {
      return (
        <Button variant="primary" size={size} leadingIcon={RiPlayLine} disabled={processRun.isPending} onClick={() => processRun.mutate(run.id)}>
          {processRun.isPending ? "Processing..." : "Process run"}
        </Button>
      );
    }
    if (canApprove && run.status === "processed") {
      return (
        <Button variant="primary" size={size} leadingIcon={RiCheckLine} disabled={approveRun.isPending} onClick={() => approveRun.mutate(run.id)}>
          {approveRun.isPending ? "Approving..." : "Approve run"}
        </Button>
      );
    }
    if (canApprove && run.status === "approved") {
      return (
        <Button variant="primary" size={size} leadingIcon={RiLockLine} disabled={finalizeRun.isPending} onClick={() => finalizeRun.mutate(run.id)}>
          {finalizeRun.isPending ? "Finalizing..." : "Finalize run"}
        </Button>
      );
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Payroll"
        description="Configure salary structure, run payroll for a period, then process, approve and finalize payslips."
        actions={
          <PermissionGate permissions={permissions} require={PERMISSIONS.payrollProcess}>
            <DrawerTrigger>
              <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={clearErrors}>
                New payroll run
              </Button>
              <Drawer placement="end" size="md" aria-label="New payroll run">
                <DrawerHeader title="New payroll run" description="Create a draft run for a pay period. You can process it after salaries and components are configured." />
                <DrawerBody className="flex flex-col gap-4 py-2">
                  <div className="rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3">
                    <p className="text-caption-1-medium text-text-primary">Before processing</p>
                    <p className="mt-1 text-caption-1-regular text-text-secondary">
                      Make sure salary components and employee salaries are set in the Configuration tab. Processing calculates payslips for active employees.
                    </p>
                  </div>
                  <Input label="Year" value={runYear} onChange={setRunYear} inputMode="numeric" />
                  <Select label="Month" selectedKey={runMonth} onSelectionChange={(key) => setRunMonth(String(key ?? "1"))}>
                    {MONTHS.map((month, index) => (
                      <SelectItem key={String(index + 1)} id={String(index + 1)}>{month}</SelectItem>
                    ))}
                  </Select>
                  {formError && <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>}
                </DrawerBody>
                <DrawerFooter>
                  <Button variant="primary" disabled={createRun.isPending} onClick={() => createRun.mutate()}>
                    {createRun.isPending ? "Creating…" : "Create draft run"}
                  </Button>
                </DrawerFooter>
              </Drawer>
            </DrawerTrigger>
          </PermissionGate>
        }
      />

      <PayrollAnalytics />

      {pageError && (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-border-error-default bg-background-primary-default px-4 py-3">
          <RiInformationLine className="mt-0.5 size-4 shrink-0 text-text-error-primary" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-body-2-medium text-text-error-primary">{pageError}</p>
            {/process|salary|component|payroll data|no active/i.test(pageError) && (
              <p className="mt-1 text-caption-1-regular text-text-secondary">
                Check Configuration: salary components must exist and each active employee needs an effective basic salary for the period.
              </p>
            )}
          </div>
        </div>
      )}

      <Tabs
        aria-label="Payroll views"
        selectedKey={payrollTab}
        onSelectionChange={(key) => { clearErrors(); setPayrollTab(String(key)); }}
      >
        <TabList>
          <Tab id="runs">Runs</Tab>
          {canManage && <Tab id="configuration">Configuration</Tab>}
          <Tab id="payslips">My payslips</Tab>
        </TabList>

        <TabPanel id="runs">
          <div className="flex flex-col gap-4">
            <SectionCard
              title="How payroll works"
              description="Follow these steps in order for each pay period."
            >
              <div className="grid gap-3 px-6 pb-5 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  { title: "1. Configure", body: "Add salary components (earnings/deductions) and assign each employee a basic salary." },
                  { title: "2. Create run", body: "Create a draft payroll run for the month you want to pay." },
                  { title: "3. Process", body: "Process the draft run to calculate payslips for active employees." },
                  { title: "4. Approve & finalize", body: "Review totals, approve, then finalize to lock the payslips." },
                ].map((step) => (
                  <div key={step.title} className="rounded-xl border border-separator-border bg-background-secondary-default p-4">
                    <p className="text-body-2-semibold text-text-primary">{step.title}</p>
                    <p className="mt-1 text-caption-1-regular text-text-secondary">{step.body}</p>
                  </div>
                ))}
              </div>
            </SectionCard>

            <DataTable
              aria-label="Payroll runs"
              columns={runColumns}
              rows={runs.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={runs.isLoading}
              error={
                runs.isError ? (
                  <ErrorState
                    message="Unable to load payroll runs"
                    retry={<Button variant="secondary" size="small" onClick={() => runs.refetch()}>Try again</Button>}
                  />
                ) : undefined
              }
              empty={
                <EmptyState
                  icon={RiMoneyRupeeCircleLine}
                  title="No payroll runs yet"
                  body={
                    canManage
                      ? "Start in Configuration: add salary components and employee salaries. Then create a draft run for the pay period and process it."
                      : "Runs appear here once payroll is processed. Your payslips are available under My payslips."
                  }
                  action={
                    canManage ? (
                      <Button variant="secondary" size="small" onClick={() => setPayrollTab("configuration")}>
                        Go to Configuration
                      </Button>
                    ) : undefined
                  }
                />
              }
            />
          </div>
        </TabPanel>

        {canManage && (
          <TabPanel id="configuration">
            <div className="flex flex-col gap-6">
              <div className="rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3">
                <p className="text-body-2-medium text-text-primary">Setup checklist</p>
                <ul className="mt-2 space-y-1 text-caption-1-regular text-text-secondary">
                  <li>1. Create salary components (earnings and deductions used in every payslip).</li>
                  <li>2. Assign a basic salary to each employee (effective from a date).</li>
                  <li>3. Go to Runs, create a draft run for the month, then process it.</li>
                </ul>
              </div>

              <SectionCard
                title="Salary components"
                description="Earnings and deductions applied when a run is processed."
                action={
                  <div className="flex items-center gap-2">
                    {isTenantAdmin && (
                      <Button variant="ghost" size="small" disabled={seedComponents.isPending} onClick={() => seedComponents.mutate()}>
                        {seedComponents.isPending ? "Loading..." : "Load defaults"}
                      </Button>
                    )}
                    <DrawerTrigger>
                      <Button variant="secondary" size="small" leadingIcon={RiAddLine} onClick={clearErrors}>Add component</Button>
                      <Drawer placement="end" size="md" aria-label="Add salary component">
                        <DrawerHeader title="Add salary component" description="Fixed amount or a percentage of basic salary." />
                        <DrawerBody className="flex flex-col gap-4 py-2">
                          <Input label="Code" isRequired value={componentCode} onChange={(v) => setComponentCode(v.toUpperCase())} placeholder="HRA" />
                          <Input label="Name" isRequired value={componentName} onChange={setComponentName} placeholder="House rent allowance" />
                          <Select label="Kind" isRequired selectedKey={componentKind} onSelectionChange={(key) => setComponentKind((key as "earning" | "deduction") ?? "earning")}>
                            <SelectItem id="earning">Earning</SelectItem>
                            <SelectItem id="deduction">Deduction</SelectItem>
                          </Select>
                          <Select label="Calculation" isRequired selectedKey={componentCalc} onSelectionChange={(key) => setComponentCalc((key as "fixed" | "percent_of_basic") ?? "fixed")}>
                            <SelectItem id="fixed">Fixed amount</SelectItem>
                            <SelectItem id="percent_of_basic">Percent of basic</SelectItem>
                          </Select>
                          <Input
                            label={componentCalc === "fixed" ? "Amount" : "Percent"}
                            value={componentValue}
                            onChange={setComponentValue}
                            inputMode="decimal"
                            hint={componentCalc === "fixed" ? "e.g. 25000.00" : "e.g. 40 for 40% of basic"}
                          />
                          {formError && <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>}
                        </DrawerBody>
                        <DrawerFooter>
                          <Button variant="primary" disabled={!componentCode.trim() || !componentName.trim() || !componentValue || createComponent.isPending} onClick={() => createComponent.mutate()}>
                            {createComponent.isPending ? "Creating…" : "Create component"}
                          </Button>
                        </DrawerFooter>
                      </Drawer>
                    </DrawerTrigger>
                  </div>
                }
              >
                <DataTable
                  flush
                  aria-label="Salary components"
                  columns={componentColumns}
                  rows={components.data?.data ?? []}
                  rowId={(row) => row.id}
                  isLoading={components.isLoading}
                  error={
                    components.isError ? (
                      <ErrorState
                        message="Unable to load salary components"
                        retry={<Button variant="secondary" size="small" onClick={() => components.refetch()}>Try again</Button>}
                      />
                    ) : undefined
                  }
                  empty={<EmptyState icon={RiFileList3Line} title="No components configured" body="Add at least the earnings/deductions you need (or use Load defaults). Components are applied when a run is processed." />}
                />
              </SectionCard>

              <SectionCard
                title="Employee salaries"
                description="Each employee needs an effective basic salary before processing payroll. Import CSV columns: employee_id,basic_amount,effective_from,currency"
                action={
                  <div className="flex items-center gap-2">
                    <input ref={salaryFileRef} type="file" accept=".csv" className="hidden" onChange={(e) => { void handleSalaryFile(e.target.files?.[0] ?? null); e.currentTarget.value = ""; }} />
                    <Button variant="ghost" size="small" onClick={() => downloadCsv("salary-import-template.csv", "employee_id,basic_amount,effective_from,currency\n00000000-0000-0000-0000-000000000000,25000.00,2026-04-01,INR\n")}>
                      Template
                    </Button>
                    <Button variant="secondary" size="small" disabled={importSalaries.isPending} onClick={() => salaryFileRef.current?.click()}>
                      {importSalaries.isPending ? "Importing..." : "Import CSV"}
                    </Button>
                    <DrawerTrigger>
                      <Button variant="secondary" size="small" leadingIcon={RiAddLine} onClick={clearErrors}>Assign salary</Button>
                      <Drawer placement="end" size="md" aria-label="Assign salary">
                        <DrawerHeader title="Assign salary" description="The latest effective salary on or before the run period is used when processing." />
                        <DrawerBody className="flex flex-col gap-4 py-2">
                          <Select label="Employee" selectedKey={salaryEmployee || null} onSelectionChange={(key) => setSalaryEmployee(String(key ?? ""))}>
                            {(employees.data?.data ?? []).map((employee) => (
                              <SelectItem key={employee.id} id={employee.id}>
                                {employee.first_name} {employee.last_name} · {employee.employee_number}
                              </SelectItem>
                            ))}
                          </Select>
                          <Input label="Basic amount" value={salaryAmount} onChange={setSalaryAmount} inputMode="decimal" placeholder="50000.00" />
                          <Input label="Effective from" type="date" value={salaryFrom} onChange={setSalaryFrom} />
                          {formError && <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>}
                        </DrawerBody>
                        <DrawerFooter>
                          <Button variant="primary" disabled={!salaryEmployee || !salaryAmount || createSalary.isPending} onClick={() => createSalary.mutate()}>
                            {createSalary.isPending ? "Saving…" : "Assign salary"}
                          </Button>
                        </DrawerFooter>
                      </Drawer>
                    </DrawerTrigger>
                  </div>
                }
              >
                {salaries.isLoading ? (
                  <p className="p-5 text-body-2-regular text-text-secondary">Loading…</p>
                ) : salaries.isError ? (
                  <ErrorState
                    message="Unable to load salaries"
                    retry={<Button variant="secondary" size="small" onClick={() => salaries.refetch()}>Try again</Button>}
                  />
                ) : salaryRows.length === 0 ? (
                  <EmptyState icon={RiFileList3Line} title="No salaries assigned" body="Assign a basic salary to each employee before running payroll." />
                ) : (
                  <ul className="divide-y divide-separator-border">
                    {salaryRows.map((salary) => (
                      <li key={salary.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                        <span className="min-w-0 flex-1 truncate text-body-2-medium text-text-primary">{employeeName(salary.employee_id)}</span>
                        <span className="text-body-2-semibold text-text-primary tabular-nums">{amount(salary.basic_amount, salary.currency)}</span>
                        <span className="text-caption-1-regular text-text-tertiary">from {formatDate(salary.effective_from)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </SectionCard>
            </div>
          </TabPanel>
        )}

        <TabPanel id="payslips">
          <DataTable
            aria-label="My payslips"
            columns={slipColumns}
            rows={payslips.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={payslips.isLoading}
            error={
              payslips.isError ? (
                <ErrorState
                  message="Unable to load payslips"
                  retry={<Button variant="secondary" size="small" onClick={() => payslips.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={<EmptyState icon={RiMoneyRupeeCircleLine} title="No payslips yet" body="Your payslips appear here after a payroll run is processed for you." />}
          />
        </TabPanel>
      </Tabs>

      {/* Run detail */}
      <DrawerTrigger isOpen={viewRunId !== null} onOpenChange={(isOpen) => { if (!isOpen) { setViewRunId(null); clearErrors(); } }}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="lg" aria-label="Payroll run detail">
          <DrawerHeader
            title={selectedRun ? monthLabel(selectedRun.year, selectedRun.month) : "Payroll run"}
            description={selectedRun ? "Review the run status, totals and payslips." : undefined}
          />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {runDetail.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading…</p>
            ) : runDetail.isError ? (
              <ErrorState
                message="Unable to load this run"
                retry={<Button variant="secondary" size="small" onClick={() => runDetail.refetch()}>Try again</Button>}
              />
            ) : selectedRun ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={RUN_TONE[selectedRun.status]}>
                    {sentence(selectedRun.status)}
                  </StatusBadge>
                  <span className="text-body-2-regular text-text-secondary">
                    {runPayslips.length} payslip{runPayslips.length === 1 ? "" : "s"}
                  </span>
                </div>

                <RunFlowIndicator status={selectedRun.status} />

                {nextAction && (canProcess || canApprove) && (
                  <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-body-2-medium text-text-primary">Next step: {nextAction.label}</p>
                      <p className="mt-1 text-caption-1-regular text-text-secondary">{nextAction.hint}</p>
                    </div>
                    <div className="shrink-0">{runActionButton(selectedRun)}</div>
                  </div>
                )}

                {selectedRun.status === "finalized" && (
                  <p className="rounded-xl border border-separator-border bg-background-secondary-default px-4 py-3 text-caption-1-regular text-text-secondary">
                    This run is finalized. Payslips are locked. If you need changes, an admin can reset it to draft before it is reversed.
                  </p>
                )}

                <TotalsStrip
                  earnings={selectedRun.totals_earnings}
                  deductions={selectedRun.totals_deductions}
                  net={selectedRun.totals_net}
                />

                <div>
                  <p className="mb-2 text-caption-1-medium text-text-tertiary">Payslips in this run</p>
                  {runPayslips.length === 0 ? (
                    <p className="rounded-xl border border-separator-border px-4 py-6 text-center text-body-2-regular text-text-tertiary">
                      No payslips in this run yet. Process the run to generate payslips.
                    </p>
                  ) : (
                    <ul className="divide-y divide-separator-border rounded-xl border border-separator-border">
                      {runPayslips.map((slip) => (
                        <li key={slip.id} className="flex items-center gap-3 px-4 py-2">
                          <span className="min-w-0 flex-1 truncate text-body-2-medium text-text-primary">{employeeName(slip.employee_id)}</span>
                          <span className="text-body-2-regular text-text-secondary tabular-nums">{amount(slip.gross, slip.currency)}</span>
                          <span className="text-body-2-medium text-text-primary tabular-nums">{amount(slip.net, slip.currency)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : null}
          </DrawerBody>
          <DrawerFooter>
            {isTenantAdmin && selectedRun && selectedRun.status !== "finalized" && selectedRun.status !== "reversed" && selectedRun.status !== "draft" && (
              <Button
                variant="danger"
                size="small"
                disabled={resetRun.isPending}
                onClick={() => {
                  if (viewRunId && window.confirm("Reset this payroll run to draft? You can process it again after reviewing configuration.")) {
                    resetRun.mutate(viewRunId);
                  }
                }}
              >
                {resetRun.isPending ? "Resetting..." : "Reset to draft"}
              </Button>
            )}
            <Button
              variant="secondary"
              size="small"
              disabled={!selectedRun || exportRun.isPending}
              onClick={() => viewRunId && exportRun.mutate(viewRunId)}
            >
              {exportRun.isPending ? "Exporting..." : "Export CSV"}
            </Button>
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      <DrawerTrigger isOpen={editingComponent !== null} onOpenChange={(isOpen) => { if (!isOpen) { setEditingComponent(null); clearErrors(); } }}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="md" aria-label="Edit salary component">
          <DrawerHeader title="Edit salary component" description={editingComponent?.code} />
          <DrawerBody className="flex flex-col gap-4 py-2">
            <Input label="Name" value={editCompName} onChange={setEditCompName} />
            <Select label="Kind" selectedKey={editCompKind} onSelectionChange={(key) => setEditCompKind((key as "earning" | "deduction") ?? "earning")}>
              <SelectItem id="earning">Earning</SelectItem>
              <SelectItem id="deduction">Deduction</SelectItem>
            </Select>
            <Select label="Calculation" selectedKey={editCompCalc} onSelectionChange={(key) => setEditCompCalc((key as "fixed" | "percent_of_basic") ?? "fixed")}>
              <SelectItem id="fixed">Fixed amount</SelectItem>
              <SelectItem id="percent_of_basic">Percent of basic</SelectItem>
            </Select>
            <Input label={editCompCalc === "fixed" ? "Amount" : "Percent"} value={editCompValue} onChange={setEditCompValue} inputMode="decimal" />
            {formError && <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>}
          </DrawerBody>
          <DrawerFooter>
            <Button variant="primary" disabled={!editCompName.trim() || !editCompValue || updateComponent.isPending} onClick={() => updateComponent.mutate()}>
              {updateComponent.isPending ? "Saving..." : "Save changes"}
            </Button>
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>

      {/* Payslip detail */}
      <DrawerTrigger isOpen={viewSlipId !== null} onOpenChange={(isOpen) => { if (!isOpen) { setViewSlipId(null); clearErrors(); } }}>
        <span className="hidden" aria-hidden />
        <Drawer placement="end" size="md" aria-label="Payslip detail">
          <DrawerHeader
            title={slipDetail.data ? monthLabel(slipDetail.data.data.payslip.period_year, slipDetail.data.data.payslip.period_month) : "Payslip"}
            description={slipDetail.data ? employeeName(slipDetail.data.data.payslip.employee_id) : undefined}
          />
          <DrawerBody className="flex flex-col gap-4 py-2">
            {slipDetail.isLoading ? (
              <p className="text-body-2-regular text-text-secondary">Loading…</p>
            ) : slipDetail.isError ? (
              <ErrorState
                message="Unable to load this payslip"
                retry={<Button variant="secondary" size="small" onClick={() => slipDetail.refetch()}>Try again</Button>}
              />
            ) : slipDetail.data ? (
              <>
                <TotalsStrip
                  earnings={slipDetail.data.data.payslip.gross}
                  deductions={slipDetail.data.data.payslip.deductions}
                  net={slipDetail.data.data.payslip.net}
                  currency={slipDetail.data.data.payslip.currency}
                />
                <ul className="divide-y divide-separator-border">
                  {(slipDetail.data.data.items ?? []).map(([code, name, kind, value]) => (
                    <li key={`${code}-${kind}`} className="flex items-center gap-3 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-body-2-medium text-text-primary">{name}</span>
                        <span className="block text-caption-1-regular text-text-tertiary">{code}</span>
                      </span>
                      <span className={kind === "deduction" ? "text-body-2-medium text-text-error-primary tabular-nums" : "text-body-2-medium text-text-primary tabular-nums"}>
                        {kind === "deduction" ? "−" : "+"} {Number(value).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </DrawerBody>
          <DrawerFooter>
            {isTenantAdmin && viewSlipId && (
              <Button
                variant="danger"
                size="small"
                disabled={deletePayslip.isPending}
                onClick={() => {
                  if (window.confirm("Delete this payslip? This action cannot be undone.")) {
                    deletePayslip.mutate(viewSlipId);
                    setViewSlipId(null);
                  }
                }}
              >
                {deletePayslip.isPending ? "Deleting..." : "Delete payslip"}
              </Button>
            )}
          </DrawerFooter>
        </Drawer>
      </DrawerTrigger>
    </div>
  );
}
