"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { RiAddLine, RiCloseLine, RiDownloadLine, RiTeamLine, RiUploadLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { FileUpload } from "@workspace/ui/components/base/file-upload/file-upload";
import { Input } from "@workspace/ui/components/base/input/input";
import { Pagination } from "@workspace/ui/components/base/pagination/pagination";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { FormField } from "@workspace/ui/components/patterns/form-field";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { downloadCsv, formatDate, humanize } from "@workspace/shared/format";
import type { Employee } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useCompanies, useCustomFieldDefinitions, useDepartments, useEmployees } from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";
import { isPlatformWorkspace } from "@/lib/navigation";

const PER_PAGE = 20;

const STATUSES = ["active", "probation", "suspended", "terminated"] as const;

const STATUS_TONE: Record<Employee["status"], StatusTone> = {
  active: "success",
  probation: "warning",
  suspended: "danger",
  terminated: "neutral",
};

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

const employeeSchema = z
  .object({
    employee_number: z.string().trim().min(1, "Employee number is required"),
    first_name: z.string().trim().min(1, "First name is required"),
    last_name: z.string().trim().min(1, "Last name is required"),
    designation: z.string().trim().min(1, "Designation is required"),
    joining_date: z.string().min(1, "Joining date is required"),
    company_id: z.string().min(1, "Company is required"),
    department_id: z.string().min(1, "Department is required"),
    account_email: z.string(),
    account_password: z.string(),
    account_role: z.string(),
  })
  .refine((values) => z.string().email().safeParse(values.account_email).success, {
    message: "Enter a valid work email",
    path: ["account_email"],
  })
  .refine((values) => values.account_password.length >= 12, {
    message: "Password must be at least 12 characters",
    path: ["account_password"],
  });

type EmployeeForm = z.infer<typeof employeeSchema>;

const EMPTY_FORM: EmployeeForm = {
  employee_number: "",
  first_name: "",
  last_name: "",
  designation: "",
  joining_date: "",
  company_id: "",
  department_id: "",
  account_email: "",
  account_password: "",
  account_role: "employee",
};


function SidePanel({
  title,
  description,
  onClose,
  children,
  footer,
  width = "lg",
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "md" | "lg";
}) {
  return (
    <aside
      aria-label={title}
      className={[
        "sticky top-20 flex max-h-[calc(100dvh-6rem)] shrink-0 flex-col self-start rounded-2xl border border-separator-border bg-background-primary-default",
        width === "lg" ? "w-full xl:w-[520px]" : "w-full xl:w-[420px]",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3 border-b border-separator-border px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-body-1-semibold text-text-primary">{title}</h2>
          {description ? <p className="mt-1 text-caption-1-regular text-text-secondary">{description}</p> : null}
        </div>
        <Button variant="ghost" size="xs" iconOnly leadingIcon={RiCloseLine} aria-label="Close panel" onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">{children}</div>
      {footer ? <div className="border-t border-separator-border px-5 py-4">{footer}</div> : null}
    </aside>
  );
}
export function EmployeesView() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("current");
  const [departmentId, setDepartmentId] = useState("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const isPlatform = isPlatformWorkspace(user?.tenantSlug);
  const companies = useCompanies();
  const departments = useDepartments();
  // One extra row tells us if a next page exists; an exact multiple would
  // otherwise enable Next on the last page and show a phantom empty page.
  const employees = useEmployees({
    page,
    per_page: PER_PAGE + 1,
    status: status === "all" || status === "current" ? undefined : status,
    department_id: departmentId === "all" ? undefined : departmentId,
    search: debouncedSearch || undefined,
  });

  const fetched = employees.data?.data ?? [];
  const hasNext = fetched.length > PER_PAGE;
  const pageRows = fetched.slice(0, PER_PAGE);
  const rows = status === "current" ? pageRows.filter((e) => e.status !== "terminated") : pageRows;

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { isSubmitting },
  } = useForm<EmployeeForm>({ resolver: zodResolver(employeeSchema), defaultValues: EMPTY_FORM });

  const selectedCompany = watch("company_id");
  const formDepartments = useDepartments(selectedCompany || undefined);

  useEffect(() => {
    const list = companies.data?.data ?? [];
    if (open && !selectedCompany && list.length > 0) {
      setValue("company_id", list[0].id, { shouldValidate: true });
    }
  }, [open, selectedCompany, companies.data, setValue]);

  const isTenantAdmin = (user?.roles ?? []).some((r) => r === "tenant_admin" || r === "super_admin");
  const [editing, setEditing] = useState<Employee | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ first_name: "", last_name: "", designation: "", employment_type: "permanent" });

  const createEmployee = useMutation({
    mutationFn: (values: EmployeeForm) =>
      api.createEmployee({
        employee_number: values.employee_number,
        first_name: values.first_name,
        last_name: values.last_name,
        joining_date: values.joining_date,
        designation: values.designation,
        company_id: values.company_id,
        department_id: values.department_id || undefined,
        account_email: values.account_email || undefined,
        account_password: values.account_password || undefined,
        account_roles: values.account_email ? [values.account_role] : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      reset(EMPTY_FORM);
      setFormError(null);
      setOpen(false);
      toast.success("Employee created successfully.");
    },
    onError: (error) =>
      setFormError(error instanceof ApiError ? error.message : "Unable to create employee"),
  });

  const updateEmployee = useMutation({
    mutationFn: () => api.updateEmployee(editing!.id, {
      first_name: editForm.first_name,
      last_name: editForm.last_name,
      designation: editForm.designation,
      employment_type: editForm.employment_type,
    }),
    onSuccess: () => {
      toast.success("Employee updated.");
      setEditing(null);
      setEditError(null);
      queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (err) => setEditError(err instanceof ApiError ? err.message : "Unable to update employee"),
  });

  const deleteEmployee = useMutation({
    mutationFn: (id: string) => api.deleteEmployee(id),
    onSuccess: () => { toast.success("Employee deleted."); queryClient.invalidateQueries({ queryKey: ["employees"] }); },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to delete employee"),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "probation" | "suspended" | "terminated" }) =>
      api.updateEmployeeStatus(id, { status }),
    onSuccess: (_data, variables) => {
      toast.success(`Employee status updated to ${variables.status}.`);
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Unable to update employee status"),
  });

  const departmentName = useMemo(() => {
    const map = new Map((departments.data?.data ?? []).map((d) => [d.id, d.name]));
    return (id: string | null) => (id ? map.get(id) ?? "—" : "Unassigned");
  }, [departments.data]);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<string | null>(null);

  const importCsv = useMutation({
    mutationFn: async () => api.importEmployeesCsv({ csv: await (importFile as File).text() }),
    onSuccess: (result) => {
      const summary = `Imported ${result.data.created} of ${result.data.total} rows (${result.data.failed} failed).`;
      setImportResult(
        result.data.errors.length > 0
          ? `${summary}\n${result.data.errors.map((e) => `Row ${e.row}: ${e.error}`).join("\n")}`
          : summary,
      );
      toast.success(summary);
      void queryClient.invalidateQueries({ queryKey: ["employees"] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Import failed"),
  });

  const exportCsv = async () => {
    try {
      const result = await api.exportEmployeesCsv();
      downloadCsv("employees.csv", result.data);
      toast.success("Employee CSV exported.");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Export failed");
    }
  };

  const columns: DataTableColumn<Employee>[] = [
    {
      id: "employee",
      header: "Employee",
      isRowHeader: true,
      cell: (employee) => (
        <div className="flex items-center gap-3">
          <Avatar size="md" initials={`${employee.first_name[0] ?? ""}${employee.last_name[0] ?? ""}`} />
          <div className="min-w-0">
            <p className="truncate text-body-2-medium text-text-primary">
              {employee.first_name} {employee.last_name}
            </p>
            <p className="truncate text-caption-1-regular text-text-tertiary">
              {humanize(employee.employment_type)}
            </p>
          </div>
        </div>
      ),
    },
    { id: "number", header: "Number", cell: (e) => <span className="tabular-nums">{e.employee_number}</span> },
    { id: "designation", header: "Designation", cell: (e) => e.designation },
    { id: "department", header: "Department", cell: (e) => departmentName(e.department_id) },
    {
      id: "status",
      header: "Status",
      cell: (e) => <StatusBadge tone={STATUS_TONE[e.status]}>{sentence(e.status)}</StatusBadge>,
    },
    { id: "joined", header: "Joined", cell: (e) => <span className="whitespace-nowrap">{formatDate(e.joining_date)}</span> },
    {
      id: "actions",
      header: "",
      cell: (e) => {
        const nextStatus = e.status === "suspended" || e.status === "terminated" ? "active" : "suspended";
        const statusLabel = nextStatus === "active" ? "Activate" : "Deactivate";
        return (
          <div className="flex justify-end gap-2">
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeUpdate}>
              <Button variant="ghost" size="xs" onClick={() => { setOpen(false); setImportOpen(false); setEditing(e); setEditForm({ first_name: e.first_name, last_name: e.last_name, designation: e.designation, employment_type: e.employment_type }); setEditError(null); }}>
                Edit
              </Button>
            </PermissionGate>
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeStatusManage}>
              <Button
                variant="secondary"
                size="xs"
                disabled={updateStatus.isPending}
                onClick={() => {
                  if (window.confirm(`${statusLabel} ${e.first_name} ${e.last_name}?`)) {
                    updateStatus.mutate({ id: e.id, status: nextStatus });
                  }
                }}
              >
                {statusLabel}
              </Button>
            </PermissionGate>
            {e.status !== "terminated" && (
              <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeStatusManage}>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={updateStatus.isPending}
                  onClick={() => {
                    if (window.confirm(`Terminate ${e.first_name} ${e.last_name}? This keeps records but marks them as terminated.`)) {
                      updateStatus.mutate({ id: e.id, status: "terminated" });
                    }
                  }}
                >
                  Terminate
                </Button>
              </PermissionGate>
            )}
            {isTenantAdmin && (
              <Button variant="danger" size="xs" disabled={deleteEmployee.isPending} onClick={() => { if (window.confirm(`Delete ${e.first_name} ${e.last_name}? This cannot be undone.`)) deleteEmployee.mutate(e.id); }}>
                Delete
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const companyItems = companies.data?.data ?? [];
  const departmentItems = departments.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Employee directory"
        description="Every employee record in your workspace, scoped by tenant and role."
        actions={
          <>
            <Button
              variant="secondary"
              size="small"
              leadingIcon={RiDownloadLine}
              onClick={() => void exportCsv()}
            >
              Export CSV
            </Button>
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeCreate}>
              <Button variant="secondary" size="small" leadingIcon={RiUploadLine} onClick={() => { setEditing(null); setOpen(false); setImportOpen((v) => !v); }}>
                Import CSV
              </Button>
            </PermissionGate>
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeCreate}>
              <Button variant="primary" size="small" leadingIcon={RiAddLine} onClick={() => { setImportOpen(false); setEditing(null); setOpen((v) => !v); }}>
                Add employee
              </Button>
            </PermissionGate>
          </>
        }
      />

      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <DataTable
            aria-label="Employees"
            columns={columns}
            rows={rows}
            rowId={(row) => row.id}
            isLoading={employees.isLoading}
            error={
              employees.isError ? (
                <ErrorState
                  message={employees.error instanceof ApiError ? employees.error.message : "Unable to load employees"}
                  retry={
                    <Button variant="secondary" size="small" onClick={() => employees.refetch()}>
                      Try again
                    </Button>
                  }
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiTeamLine}
                title={search || (status !== "all" && status !== "current") || departmentId !== "all" ? "No employees match these filters" : "No employees yet"}
                body={
                  search || status !== "all" || departmentId !== "all"
                    ? "Clear the filters to see the full directory."
                    : "Add the first employee to this workspace."
                }
              />
            }
            toolbar={
              <>
                <SearchField
                  aria-label="Search employees"
                  placeholder="Search name or employee number"
                  value={search}
                  onChange={setSearch}
                  isLoading={employees.isFetching}
                  className="w-full sm:w-72"
                />
                <Select
                  aria-label="Employment status"
                  className="w-40"
                  selectedKey={status}
                  onSelectionChange={(key) => {
                    setStatus(key ? String(key) : "current");
                    setPage(1);
                  }}
                >
                  <SelectItem id="current">Current (hide terminated)</SelectItem>
                  <SelectItem id="all">All statuses</SelectItem>
                  {STATUSES.map((value) => (
                    <SelectItem key={value} id={value}>{sentence(value)}</SelectItem>
                  ))}
                </Select>
                <Select
                  aria-label="Department"
                  className="w-48"
                  selectedKey={departmentId}
                  onSelectionChange={(key) => {
                    setDepartmentId(key ? String(key) : "all");
                    setPage(1);
                  }}
                >
                  <SelectItem id="all">All departments</SelectItem>
                  {departmentItems.map((department) => (
                    <SelectItem key={department.id} id={department.id}>{department.name}</SelectItem>
                  ))}
                </Select>
              </>
            }
            onResetFilters={() => {
              setSearch("");
              setDebouncedSearch("");
              setStatus("current");
              setDepartmentId("all");
              setPage(1);
            }}
            filtersActive={search !== "" || status !== "all" || departmentId !== "all"}
            footer={
              (page > 1 || hasNext) && (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-caption-1-regular text-text-tertiary">
                    Page {page} · {PER_PAGE} per page
                  </p>
                  <Pagination
                    aria-label="Employee pages"
                    page={page}
                    totalPages={hasNext ? page + 1 : page}
                    onChange={setPage}
                    className="w-auto"
                  />
                </div>
              )
            }
          />

          <CustomFieldsPanel employees={rows} />
        </div>

        {open && (
          <SidePanel
            title="Add employee"
            description="Create the employee record and their workspace login account."
            onClose={() => setOpen(false)}
            width="lg"
            footer={
              <div className="flex items-center justify-between gap-3">
                <p className="text-caption-1-regular text-text-tertiary">Fields marked <span className="text-text-error-primary">*</span> are required.</p>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="small" onClick={() => setOpen(false)}>Cancel</Button>
                  <Button type="submit" form="add-employee-form" variant="primary" size="small" disabled={isSubmitting || createEmployee.isPending || companyItems.length === 0}>
                    {createEmployee.isPending ? "Creating..." : "Create employee"}
                  </Button>
                </div>
              </div>
            }
          >
            <form id="add-employee-form" onSubmit={handleSubmit((values) => createEmployee.mutate(values))} className="flex flex-col gap-5">
              {companyItems.length === 0 && (
                <p className="rounded-xl border border-border-error-default bg-background-primary-default px-3 py-2 text-body-2-medium text-text-error-primary">
                  No company exists yet. Create one from the Overview page before adding employees.
                </p>
              )}

              <div className="flex flex-col gap-4">
                <div>
                  <p className="text-body-2-semibold text-text-primary">Personal details</p>
                  <p className="text-caption-1-regular text-text-tertiary">Basic identity and role information.</p>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField control={control} name="first_name" label="First name" placeholder="First name" isRequired />
                  <FormField control={control} name="last_name" label="Last name" placeholder="Last name" isRequired />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FormField control={control} name="employee_number" label="Employee number" placeholder="EMP-0001" isRequired />
                  <FormField control={control} name="designation" label="Designation" placeholder="Software Engineer" isRequired />
                </div>
              </div>

              <div className="border-t border-separator-border pt-5 flex flex-col gap-4">
                <div>
                  <p className="text-body-2-semibold text-text-primary">Work details</p>
                  <p className="text-caption-1-regular text-text-tertiary">Joining date and department assignment.</p>
                </div>
                <div className={isPlatform ? "grid grid-cols-1 gap-4 sm:grid-cols-2" : "grid grid-cols-1 gap-4 sm:grid-cols-2"}>
                  <Controller
                    name="joining_date"
                    control={control}
                    render={({ field, fieldState }) => (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-body-medium text-text-primary">Joining date <span className="text-text-error-primary">*</span></span>
                        <DatePicker
                          aria-label="Joining date"
                          maxValue={parseDate(new Date().toISOString().slice(0, 10))}
                          value={field.value ? parseDate(field.value) : null}
                          onChange={(value: CalendarDate | null) => field.onChange(value?.toString() ?? "")}
                        />
                        {fieldState.error?.message ? <p className="text-caption-1-regular text-text-error-primary">{fieldState.error.message}</p> : null}
                      </div>
                    )}
                  />
                  <Controller
                    name="department_id"
                    control={control}
                    render={({ field, fieldState }) => (
                      <div className="flex flex-col gap-1.5">
                        <Select label="Department" isRequired placeholder="Select department" selectedKey={field.value || null} isInvalid={!!fieldState.error} onSelectionChange={(key) => field.onChange(key ? String(key) : "")}>
                          {(formDepartments.data?.data ?? []).map((department) => (<SelectItem key={department.id} id={department.id}>{department.name}</SelectItem>))}
                        </Select>
                        {fieldState.error?.message ? <p className="text-caption-1-regular text-text-error-primary">{fieldState.error.message}</p> : null}
                      </div>
                    )}
                  />
                  {isPlatform ? (
                    <Controller
                      name="company_id"
                      control={control}
                      render={({ field, fieldState }) => (
                        <div className="flex flex-col gap-1.5">
                          <Select label="Company" isRequired placeholder="Select company" selectedKey={field.value || null} isInvalid={!!fieldState.error} onSelectionChange={(key) => { field.onChange(key ? String(key) : ""); setValue("department_id", ""); }}>
                            {companyItems.map((company) => (<SelectItem key={company.id} id={company.id}>{company.name}</SelectItem>))}
                          </Select>
                          {fieldState.error?.message ? <p className="text-caption-1-regular text-text-error-primary">{fieldState.error.message}</p> : null}
                        </div>
                      )}
                    />
                  ) : null}
                </div>
              </div>

              <div className="border-t border-separator-border pt-5">
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="text-body-2-semibold text-text-primary">Login account</p>
                    <p className="text-caption-1-regular text-text-tertiary">Create the employee sign-in account for this workspace.</p>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField control={control} name="account_email" label="Work email" type="email" placeholder="employee@company.com" isRequired />
                    <Controller
                      name="account_role"
                      control={control}
                      render={({ field }) => (
                        <Select label="Role" isRequired selectedKey={field.value} onSelectionChange={(key) => field.onChange(key ? String(key) : "employee")}>
                          <SelectItem id="employee">Employee</SelectItem>
                          <SelectItem id="people_manager">People manager</SelectItem>
                          <SelectItem id="finance_admin">Finance admin</SelectItem>
                          <SelectItem id="tenant_admin">Tenant admin</SelectItem>
                        </Select>
                      )}
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField control={control} name="account_password" label="Temporary password" type="password" placeholder="Min. 12 characters" isRequired />
                  </div>
                </div>
              </div>

              {formError ? <p role="alert" className="rounded-xl border border-border-error-default bg-background-primary-default px-3 py-2 text-body-2-medium text-text-error-primary">{formError}</p> : null}
            </form>
          </SidePanel>
        )}

        {importOpen && (
          <SidePanel
            title="Import employees"
            description="Upload a CSV and every row is validated individually; failures are reported per row."
            onClose={() => setImportOpen(false)}
            width="md"
            footer={
              <Button
                variant="primary"
                disabled={!importFile || importCsv.isPending}
                onClick={() => importCsv.mutate()}
              >
                {importCsv.isPending ? "Importing..." : importFile ? `Import ${importFile.name}` : "Import"}
              </Button>
            }
          >
            <div className="flex flex-col gap-4">
              <FileUpload
                allowedExtensions={["csv"]}
                maxBytes={5 * 1024 * 1024}
                onUploadComplete={setImportFile}
              />
              <div className="flex flex-col gap-1">
                <p className="text-body-2-medium text-text-primary">Required columns</p>
                <p className="text-caption-1-regular text-text-tertiary">
                  employee_number, first_name, last_name, joining_date, designation, company_id.
                  Optional: department_id, manager_id, date_of_birth, employment_type, account_email,
                  account_password, account_roles (separated by ;).
                </p>
              </div>
              {importResult && (
                <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-background-secondary-default p-3 text-caption-1-regular text-text-secondary">
                  {importResult}
                </pre>
              )}
            </div>
          </SidePanel>
        )}

        {editing !== null && (
          <SidePanel
            title="Edit employee"
            description={`${editing.first_name} ${editing.last_name} (${editing.employee_number})`}
            onClose={() => setEditing(null)}
            width="md"
            footer={
              <Button variant="primary" disabled={!editForm.first_name || !editForm.last_name || !editForm.designation || updateEmployee.isPending} onClick={() => updateEmployee.mutate()}>
                {updateEmployee.isPending ? "Saving..." : "Save changes"}
              </Button>
            }
          >
            <div className="flex flex-col gap-4">
              <Input label="First name" value={editForm.first_name} onChange={(v) => setEditForm((s) => ({ ...s, first_name: v }))} />
              <Input label="Last name" value={editForm.last_name} onChange={(v) => setEditForm((s) => ({ ...s, last_name: v }))} />
              <Input label="Designation" value={editForm.designation} onChange={(v) => setEditForm((s) => ({ ...s, designation: v }))} />
              <Input label="Employment type" value={editForm.employment_type} onChange={(v) => setEditForm((s) => ({ ...s, employment_type: v }))} />
              {editError && <p role="alert" className="text-body-2-medium text-text-error-primary">{editError}</p>}
            </div>
          </SidePanel>
        )}
      </div>
    </div>
  );
}

function CustomFieldsPanel({ employees }: { employees: Employee[] }) {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canCreate = permissions.includes(PERMISSIONS.employeeCreate) || permissions.includes("*");
  const canUpdate = permissions.includes(PERMISSIONS.employeeUpdate) || permissions.includes("*");
  const queryClient = useQueryClient();
  const definitions = useCustomFieldDefinitions();

  const [employeeId, setEmployeeId] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState("text");
  const [newOptions, setNewOptions] = useState("");

  const valuesQuery = useQuery({
    queryKey: ["employees", "custom-values", employeeId],
    queryFn: () => api.employeeCustomValues(employeeId),
    enabled: employeeId !== "",
  });

  const fail = (err: unknown, fallback: string) =>
    setError(err instanceof ApiError ? err.message : fallback);

  const defineField = useMutation({
    mutationFn: () =>
      api.createCustomFieldDefinition({
        field_key: newKey.trim(),
        label: newLabel.trim(),
        field_type: newType,
        options: newType === "select" ? newOptions.split(",").map((o) => o.trim()).filter(Boolean) : undefined,
      }),
    onSuccess: () => {
      setNewKey(""); setNewLabel(""); setNewOptions(""); setError(null);
      toast.success("Custom field defined.");
      void queryClient.invalidateQueries({ queryKey: ["employees", "custom-field-definitions"] });
    },
    onError: (err) => fail(err, "Unable to define field"),
  });

  const save = useMutation({
    mutationFn: () => api.putEmployeeCustomValues(employeeId, values),
    onSuccess: () => {
      setError(null);
      toast.success("Custom fields saved.");
      void queryClient.invalidateQueries({ queryKey: ["employees", "custom-values", employeeId] });
    },
    onError: (err) => fail(err, "Unable to save custom fields"),
  });

  const defs = definitions.data?.data ?? [];
  const currentValues = valuesQuery.data?.data ?? [];

  return (
    <SectionCard
      title="Custom fields"
      description="Tenant-defined employee fields (e.g. badge number, relocation city) beyond the standard record."
    >
      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <Select
            label="Employee"
            selectedKey={employeeId || "none"}
            onSelectionChange={(key) => {
              setEmployeeId(String(key) === "none" ? "" : String(key));
              setValues({});
            }}
            className="w-full sm:w-72"
          >
            <SelectItem id="none">Select employee</SelectItem>
            {employees.map((employee) => (
              <SelectItem key={employee.id} id={employee.id}>
                {employee.first_name} {employee.last_name}
              </SelectItem>
            ))}
          </Select>
          {employeeId && defs.length > 0 && canUpdate && (
            <Button variant="primary" size="small" disabled={save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save custom fields"}
            </Button>
          )}
        </div>

        {!employeeId ? (
          <p className="text-body-2-regular text-text-secondary">
            Pick an employee to view and edit their custom field values.
          </p>
        ) : definitions.isLoading || valuesQuery.isLoading ? (
          <p className="text-body-2-regular text-text-secondary">Loading fields…</p>
        ) : defs.length === 0 ? (
          <p className="text-body-2-regular text-text-secondary">
            No custom fields defined yet{canCreate ? ". Define one below." : "."}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {defs.map((def) => {
              const existing = currentValues.find((v) => v.field_key === def.field_key)?.value ?? "";
              return (
                <Input
                  key={def.id}
                  label={def.label}
                  value={values[def.field_key] ?? existing}
                  onChange={(v) => setValues((prev) => ({ ...prev, [def.field_key]: v }))}
                  placeholder={def.field_type === "select" ? def.options.join(", ") : ""}
                  isReadOnly={!canUpdate}
                />
              );
            })}
          </div>
        )}

        {canCreate && (
          <div className="flex flex-col gap-3 border-t border-separator-border pt-5">
            <div>
              <p className="text-body-2-semibold text-text-primary">Define a new field</p>
              <p className="text-caption-1-regular text-text-tertiary">
                Available on every employee record in this workspace.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Input label="Field key" value={newKey} onChange={setNewKey} placeholder="badge_number" className="w-full sm:w-44" />
              <Input label="Label" value={newLabel} onChange={setNewLabel} placeholder="Badge number" className="w-full sm:w-48" />
              <Select label="Type" selectedKey={newType} onSelectionChange={(key) => setNewType(String(key))} className="w-36">
                <SelectItem id="text">Text</SelectItem>
                <SelectItem id="number">Number</SelectItem>
                <SelectItem id="date">Date</SelectItem>
                <SelectItem id="select">Select</SelectItem>
              </Select>
              {newType === "select" && (
                <Input label="Options (comma separated)" value={newOptions} onChange={setNewOptions} placeholder="A, B, C" className="w-full sm:w-56" />
              )}
              <Button
                variant="secondary"
                size="small"
                disabled={!newKey.trim() || !newLabel.trim() || defineField.isPending}
                onClick={() => defineField.mutate()}
              >
                {defineField.isPending ? "Defining…" : "Define field"}
              </Button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
      </div>
    </SectionCard>
  );
}
