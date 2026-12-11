"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { RiAddLine, RiDownloadLine, RiTeamLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { FormField } from "@workspace/ui/components/patterns/form-field";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { PermissionGate } from "@workspace/ui/components/patterns/permission-gate";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { downloadCsv, humanize, toCsv } from "@workspace/shared/format";
import type { Employee } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useCompanies, useDepartments, useEmployees } from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";

const PER_PAGE = 20;

const STATUSES = ["active", "probation", "suspended", "terminated"] as const;

const STATUS_TONE: Record<Employee["status"], StatusTone> = {
  active: "success",
  probation: "warning",
  suspended: "danger",
  terminated: "neutral",
};

const employeeSchema = z
  .object({
    employee_number: z.string().trim().min(1, "Employee number is required"),
    first_name: z.string().trim().min(1, "First name is required"),
    last_name: z.string().trim().min(1, "Last name is required"),
    designation: z.string().trim().min(1, "Designation is required"),
    joining_date: z.string().min(1, "Joining date is required"),
    company_id: z.string().min(1, "Company is required"),
    department_id: z.string(),
    account_email: z.string(),
    account_password: z.string(),
    account_role: z.string(),
  })
  .refine((values) => !values.account_email || z.string().email().safeParse(values.account_email).success, {
    message: "Enter a valid email",
    path: ["account_email"],
  })
  .refine((values) => !values.account_email || values.account_password.length >= 12, {
    message: "Password must be at least 12 characters when creating a login",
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

export function EmployeesView() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState("all");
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

  const companies = useCompanies();
  const departments = useDepartments();
  const employees = useEmployees({
    page,
    per_page: PER_PAGE,
    status: status === "all" ? undefined : status,
    department_id: departmentId === "all" ? undefined : departmentId,
    search: debouncedSearch || undefined,
  });

  const rows = employees.data?.data ?? [];
  const hasNext = rows.length === PER_PAGE;

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<EmployeeForm>({ resolver: zodResolver(employeeSchema), defaultValues: EMPTY_FORM });

  const selectedCompany = watch("company_id");
  const formDepartments = useDepartments(selectedCompany || undefined);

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

  const departmentName = useMemo(() => {
    const map = new Map((departments.data?.data ?? []).map((d) => [d.id, d.name]));
    return (id: string | null) => (id ? map.get(id) ?? "—" : "Unassigned");
  }, [departments.data]);

  const exportCsv = () => {
    downloadCsv(
      `employees-page-${page}.csv`,
      toCsv(
        ["employee_number", "first_name", "last_name", "designation", "status", "department", "joining_date"],
        rows.map((e) => [
          e.employee_number,
          e.first_name,
          e.last_name,
          e.designation,
          e.status,
          departmentName(e.department_id),
          e.joining_date,
        ]),
      ),
    );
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
    { id: "number", header: "Number", cell: (e) => e.employee_number },
    { id: "designation", header: "Designation", cell: (e) => e.designation },
    { id: "department", header: "Department", cell: (e) => departmentName(e.department_id) },
    {
      id: "status",
      header: "Status",
      cell: (e) => <StatusBadge tone={STATUS_TONE[e.status]}>{e.status}</StatusBadge>,
    },
    { id: "joined", header: "Joined", cell: (e) => e.joining_date },
  ];

  const companyItems = companies.data?.data ?? [];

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
              onClick={exportCsv}
              disabled={rows.length === 0}
            >
              Export CSV
            </Button>
            <PermissionGate permissions={user?.permissions ?? []} require={PERMISSIONS.employeeCreate}>
              <ModalTrigger isOpen={open} onOpenChange={setOpen}>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>
                  Add employee
                </Button>
                <Modal size="md" aria-label="Add employee">
                  <ModalHeader
                    title="Add employee"
                    description="Creates the employee record, optional login account and an employment history entry."
                  />
                  <form
                    onSubmit={handleSubmit((values) => createEmployee.mutate(values))}
                    className="flex min-h-0 flex-1 flex-col"
                  >
                    <ModalBody className="flex flex-col gap-4 py-2">
                      {companyItems.length === 0 && (
                        <p className="rounded-xl border border-border-error-default bg-background-primary-default px-3 py-2 text-body-2-medium text-text-error-primary">
                          No company exists yet. Create one from the Overview page before adding employees.
                        </p>
                      )}
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <FormField control={control} name="employee_number" label="Employee number" placeholder="EMP-0001" />
                        <FormField control={control} name="designation" label="Designation" placeholder="Software Engineer" />
                        <FormField control={control} name="first_name" label="First name" />
                        <FormField control={control} name="last_name" label="Last name" />
                      </div>

                      <Controller
                        name="joining_date"
                        control={control}
                        render={({ field, fieldState }) => (
                          <div className="flex flex-col gap-1">
                            <span className="text-body-2-medium text-text-secondary">Joining date</span>
                            <DatePicker
                              aria-label="Joining date"
                              maxValue={parseDate(new Date().toISOString().slice(0, 10))}
                              value={field.value ? parseDate(field.value) : null}
                              onChange={(value: CalendarDate | null) => field.onChange(value?.toString() ?? "")}
                            />
                            {fieldState.error?.message && (
                              <span className="text-caption-1-regular text-text-error-primary">
                                {fieldState.error.message}
                              </span>
                            )}
                          </div>
                        )}
                      />

                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Controller
                          name="company_id"
                          control={control}
                          render={({ field }) => (
                            <Select
                              label="Company"
                              selectedKey={field.value || null}
                              onSelectionChange={(key) => {
                                field.onChange(key ? String(key) : "");
                                setValue("department_id", "");
                              }}
                            >
                              {companyItems.map((company) => (
                                <SelectItem key={company.id} id={company.id}>{company.name}</SelectItem>
                              ))}
                            </Select>
                          )}
                        />
                        <Controller
                          name="department_id"
                          control={control}
                          render={({ field }) => (
                            <Select
                              label="Department"
                              selectedKey={field.value || null}
                              onSelectionChange={(key) => field.onChange(key ? String(key) : "")}
                            >
                              {(formDepartments.data?.data ?? []).map((department) => (
                                <SelectItem key={department.id} id={department.id}>{department.name}</SelectItem>
                              ))}
                            </Select>
                          )}
                        />
                      </div>

                      <div className="rounded-2xl border border-separator-border p-4">
                        <p className="text-body-2-semibold text-text-primary">Login account (optional)</p>
                        <p className="mt-1 text-caption-1-regular text-text-tertiary">
                          Provisions a user in the auth service. Leave blank to add the record without a login.
                        </p>
                        <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
                          <FormField control={control} name="account_email" label="Work email" type="email" placeholder="employee@company.com" />
                          <FormField
                            control={control}
                            name="account_password"
                            label="Temporary password"
                            type="password"
                            hint="Minimum 12 characters."
                          />
                        </div>
                        <Controller
                          name="account_role"
                          control={control}
                          render={({ field }) => (
                            <Select
                              label="Role"
                              className="mt-4"
                              selectedKey={field.value}
                              onSelectionChange={(key) => field.onChange(key ? String(key) : "employee")}
                            >
                              <SelectItem id="employee">Employee</SelectItem>
                              <SelectItem id="manager">Manager</SelectItem>
                              <SelectItem id="hr_manager">HR Manager</SelectItem>
                            </Select>
                          )}
                        />
                      </div>

                      {formError && (
                        <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>
                      )}
                    </ModalBody>
                    <ModalFooter>
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={isSubmitting || createEmployee.isPending || companyItems.length === 0}
                      >
                        {createEmployee.isPending ? "Creating…" : "Create employee"}
                      </Button>
                    </ModalFooter>
                  </form>
                </Modal>
              </ModalTrigger>
            </PermissionGate>
          </>
        }
      />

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
            title="No employees match these filters"
            body="Clear the filters, or add the first employee to this workspace."
          />
        }
        toolbar={
          <>
            <SearchField
              aria-label="Search employees"
              placeholder="Search name or employee number"
              value={search}
              onChange={setSearch}
              className="w-full sm:w-72"
            />
            <Select
              aria-label="Employment status"
              className="w-40"
              selectedKey={status}
              onSelectionChange={(key) => {
                setStatus(key ? String(key) : "all");
                setPage(1);
              }}
            >
              <SelectItem id="all">All statuses</SelectItem>
              {STATUSES.map((value) => (
                <SelectItem key={value} id={value}>{value}</SelectItem>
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
              {(departments.data?.data ?? []).map((department) => (
                <SelectItem key={department.id} id={department.id}>{department.name}</SelectItem>
              ))}
            </Select>
          </>
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            <p className="text-caption-1-regular text-text-tertiary">Page {page}</p>
            <div className="flex gap-2">
              <Button variant="secondary" size="small" disabled={page === 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button variant="secondary" size="small" disabled={!hasNext} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        }
      />
    </div>
  );
}
