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
import type { PayrollRunRow, PayslipRow, SalaryComponentRow, StatutorySettingRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useEmployees,
  usePayrollComponents,
  usePayrollRun,
  usePayrollRuns,
  usePayrollSalaries,
  usePayrollStatutorySettings,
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

const STATUTORY_QUICK_KEYS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "pf_employee_percent", value: "12" },
  { key: "pf_employer_percent", value: "12" },
  { key: "eps_percent", value: "8.33" },
  { key: "esi_employee_percent", value: "0.75" },
  { key: "esi_employer_percent", value: "3.25" },
  { key: "pt_threshold", value: "25000" },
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
  const canSettings = permissions.includes(PERMISSIONS.payrollSettings) || permissions.includes("*");
  const canProcess = permissions.includes(PERMISSIONS.payrollProcess) || permissions.includes("*");
  const canApprove = permissions.includes(PERMISSIONS.payrollApprove) || permissions.includes("*");

  // Only load a tab's data once that tab is opened: the payroll page mounts
  // runs, configuration and payslips queries together otherwise.
  const [payrollTab, setPayrollTab] = useState("runs");
  const runs = usePayrollRuns();
  const components = usePayrollComponents(canManage && payrollTab === "configuration");
  const salaries = usePayrollSalaries(canManage && payrollTab === "configuration");
  const payslips = usePayslips({ page: 1, per_page: 50 }, payrollTab === "payslips");
  const statutory = usePayrollStatutorySettings(canSettings && payrollTab === "tax");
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
  const [taxCountry, setTaxCountry] = useState("IN");
  const [taxKey, setTaxKey] = useState("pf_employee_percent");
  const [taxValue, setTaxValue] = useState("12");
  const [taxEffectiveFrom, setTaxEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [taxPreviewGross, setTaxPreviewGross] = useState("");
  const [taxPreviewBasic, setTaxPreviewBasic] = useState("");
  const [taxPreview, setTaxPreview] = useState<import("@workspace/shared/types").StatutoryPreviewBreakdown | null>(null);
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


  const exportJournal = useMutation({
    mutationFn: (id: string) => api.exportPayrollRunJournalCsv(id),
    onSuccess: (result) => {
      const run = runDetail.data?.data.run;
      downloadCsv(run ? `payroll-journal-${run.year}-${run.month}.csv` : "payroll-journal.csv", result.data);
      toast.success("Payroll journal exported.");
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Journal export failed"),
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

  const saveStatutory = useMutation({
    mutationFn: () => api.upsertPayrollStatutorySetting({
      country_code: taxCountry.trim().toUpperCase(),
      key: taxKey.trim(),
      value: taxValue.trim(),
      effective_from: taxEffectiveFrom,
    }),
    onSuccess: () => {
      clearErrors();
      toast.success("Statutory setting saved.");
      setTaxValue("");
      refresh();
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : "Unable to save statutory setting"),
  });

  const previewStatutory = useMutation({
    mutationFn: () => api.previewPayrollStatutory({
      gross: taxPreviewGross.trim(),
      basic: taxPreviewBasic.trim() || null,
    }),
    onSuccess: (res) => {
      clearErrors();
      setTaxPreview(res.data);
    },
    onError: (err) => {
      setTaxPreview(null);
      setFormError(err instanceof ApiError ? err.message : "Unable to preview statutory calculation");
    },
  });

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
                      Make sure salary components and employee salaries are set in the Configuration tab. Processing calculates payslips for active employees and applies attendance automatically (Loss of Pay for absent/half-days, Overtime Pay for recorded overtime).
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
          {canSettings && <Tab id="tax">Tax & statutory</Tab>}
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
                  { title: "3. Process", body: "Process the draft run to calculate payslips for active employees. Attendance in the period is applied automatically: recorded absent/half-days become Loss-of-Pay deductions and overtime minutes become Overtime Pay lines." },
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

        <TabPanel id="tax" className="pt-5">
          <div className="flex flex-col gap-6">
            <SectionCard title="Statutory settings" description="Country-specific payroll tax/statutory values used by calculations (PF/ESI/PT/TDS parameters). Effective-dated; the latest effective value applies.">
              {formError && payrollTab === "tax" && (
                <p role="alert" className="mb-4 rounded-lg border border-border-error-default px-3 py-2 text-body-2-medium text-text-error-primary">{formError}</p>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Input label="Country" value={taxCountry} onChange={setTaxCountry} placeholder="IN" />
                <Input label="Key" value={taxKey} onChange={setTaxKey} placeholder="pf_employee_percent" />
                <Input label="Value" value={taxValue} onChange={setTaxValue} placeholder="12" inputMode="decimal" />
                <Input label="Effective from" type="date" value={taxEffectiveFrom} onChange={setTaxEffectiveFrom} />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <span className="text-caption-1-medium text-text-secondary">Quick fill</span>
                {STATUTORY_QUICK_KEYS.map((quick) => (
                  <button
                    key={quick.key}
                    type="button"
                    onClick={() => { setTaxKey(quick.key); setTaxValue(quick.value); }}
                    className="rounded-full border border-separator-border bg-background-primary-default px-3 py-1 font-mono text-caption-1-regular text-text-secondary transition-colors hover:border-border-button-hover hover:text-text-primary"
                  >
                    {quick.key}
                  </button>
                ))}
              </div>

              <div className="mt-5 flex flex-col gap-3 border-t border-separator-border pt-4 lg:flex-row lg:items-center lg:justify-between">
                <p className="max-w-3xl text-caption-1-regular leading-5 text-text-tertiary">
                  Values are tenant-level overrides for the built-in India rules. Saving the same key with a new effective date creates a new effective-dated row; previous rows are kept for history.
                </p>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setTaxCountry("IN");
                      setTaxKey("pf_employee_percent");
                      setTaxValue("12");
                      setTaxEffectiveFrom(new Date().toISOString().slice(0, 10));
                      clearErrors();
                    }}
                  >
                    Reset form
                  </Button>
                  <Button
                    variant="primary"
                    disabled={saveStatutory.isPending || !taxCountry.trim() || !taxKey.trim() || !taxValue.trim() || !taxEffectiveFrom}
                    onClick={() => {
                      if (saveStatutory.isPending) return;
                      clearErrors();
                      if (!/^[A-Za-z]{2}$/.test(taxCountry.trim())) { setFormError("Country code must be 2 letters (e.g. IN)."); return; }
                      if (Number.isNaN(Number(taxValue))) { setFormError("Value must be a number."); return; }
                      saveStatutory.mutate();
                    }}
                  >
                    {saveStatutory.isPending ? "Saving..." : "Save setting"}
                  </Button>
                </div>
              </div>

              <div className="mt-6">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h3 className="text-body-2-semibold text-text-primary">Saved overrides</h3>
                  <span className="text-caption-1-regular text-text-tertiary">
                    {statutory.isLoading ? "Loading…" : `${(statutory.data?.data ?? []).length} row(s)`}
                  </span>
                </div>

                {statutory.isLoading ? (
                  <div className="rounded-xl border border-separator-border px-4 py-10 text-center text-body-2-regular text-text-tertiary">
                    Loading statutory settings…
                  </div>
                ) : statutory.isError ? (
                  <div className="flex flex-col items-center gap-3 rounded-xl border border-separator-border px-4 py-10 text-center">
                    <p className="text-body-2-medium text-text-error-primary">Statutory settings could not be loaded.</p>
                    <Button variant="secondary" size="xs" onClick={() => void statutory.refetch()}>Retry</Button>
                  </div>
                ) : (statutory.data?.data ?? []).length === 0 ? (
                  <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-separator-border px-6 py-10 text-center">
                    <RiMoneyRupeeCircleLine className="size-8 text-text-tertiary" aria-hidden />
                    <p className="text-body-2-semibold text-text-primary">No statutory settings yet</p>
                    <p className="max-w-md text-body-2-regular leading-5 text-text-secondary">
                      Pick a quick-fill key or enter one above, set its value and effective date, then save to override the default PF / ESI / PT / TDS values.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-separator-border">
                    <table className="w-full min-w-[760px] border-collapse text-left">
                      <thead>
                        <tr className="bg-background-primary-default">
                          <th className="px-4 py-3 text-caption-1-medium text-text-secondary">Country</th>
                          <th className="px-4 py-3 text-caption-1-medium text-text-secondary">Key</th>
                          <th className="px-4 py-3 text-caption-1-medium text-text-secondary">Value</th>
                          <th className="px-4 py-3 text-caption-1-medium text-text-secondary">Effective from</th>
                          <th className="px-4 py-3 text-caption-1-medium text-text-secondary">Effective to</th>
                        </tr>
                      </thead>
                      <tbody>
                        {statutory.data?.data.map((row) => (
                          <tr key={row.id} className="border-t border-separator-border">
                            <td className="whitespace-nowrap px-4 py-3 text-body-2-regular text-text-primary">{row.country_code}</td>
                            <td className="px-4 py-3 font-mono text-caption-1-regular text-text-secondary">{row.key}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-body-2-medium tabular-nums text-text-primary">{row.value}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-body-2-regular text-text-secondary">{formatDate(row.effective_from)}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-body-2-regular text-text-secondary">{row.effective_to ? formatDate(row.effective_to) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Tax calculation preview" description="Estimate employee/employer statutory deductions for a gross (and optional basic) amount. Preview only — not a filing.">
              <div className="grid max-w-3xl grid-cols-1 gap-4 md:grid-cols-2">
                <Input label="Gross amount" value={taxPreviewGross} onChange={setTaxPreviewGross} placeholder="50000" inputMode="decimal" />
                <Input label="Basic amount (optional)" value={taxPreviewBasic} onChange={setTaxPreviewBasic} placeholder="25000" inputMode="decimal" />
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  disabled={previewStatutory.isPending || !taxPreviewGross.trim()}
                  onClick={() => {
                    if (previewStatutory.isPending) return;
                    clearErrors();
                    const gross = Number(taxPreviewGross);
                    if (Number.isNaN(gross) || gross < 0) { setFormError("Gross amount must be a non-negative number."); return; }
                    if (taxPreviewBasic.trim() && (Number.isNaN(Number(taxPreviewBasic)) || Number(taxPreviewBasic) < 0)) { setFormError("Basic amount must be a non-negative number."); return; }
                    previewStatutory.mutate();
                  }}
                >
                  {previewStatutory.isPending ? "Calculating..." : "Calculate preview"}
                </Button>
                <Button
                  variant="secondary"
                  disabled={previewStatutory.isPending}
                  onClick={() => { setTaxPreviewGross(""); setTaxPreviewBasic(""); setTaxPreview(null); clearErrors(); }}
                >
                  Reset
                </Button>
              </div>

              {taxPreview && (
                <div className="mt-6 border-t border-separator-border pt-5">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {[
                      { label: "Gross", value: taxPreview.gross },
                      { label: "Basic (used)", value: taxPreview.basic },
                      { label: "Employee deductions", value: taxPreview.employee_deductions },
                      { label: "Net pay (preview)", value: taxPreview.net_pay_preview },
                      { label: "PF employee", value: taxPreview.epf.employee },
                      { label: "PF employer", value: taxPreview.epf.employer },
                      { label: "ESI employee", value: taxPreview.esi.employee },
                      { label: "ESI employer", value: taxPreview.esi.employer },
                      { label: "Professional tax", value: taxPreview.professional_tax },
                      { label: "TDS (monthly est.)", value: taxPreview.tds.monthly },
                      { label: "Employer contributions", value: taxPreview.employer_contributions },
                      { label: "Rules version", value: taxPreview.rules_version },
                    ].map((item) => (
                      <div key={item.label} className="flex min-h-[76px] flex-col justify-between rounded-xl border border-separator-border bg-background-primary-default px-4 py-3">
                        <p className="text-caption-1-medium text-text-tertiary">{item.label}</p>
                        <p className="mt-2 break-words text-body-2-semibold tabular-nums text-text-primary">{String(item.value)}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-4 text-caption-1-regular leading-5 text-text-tertiary">{taxPreview.disclaimer}</p>
                </div>
              )}
            </SectionCard>
          </div>
        </TabPanel>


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
            <Button
              variant="secondary"
              size="small"
              disabled={!selectedRun || exportJournal.isPending}
              onClick={() => viewRunId && exportJournal.mutate(viewRunId)}
            >
              {exportJournal.isPending ? "Exporting..." : "Export journal CSV"}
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
