"use client";

import { useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { parseDate, type CalendarDate } from "@internationalized/date";
import { RiAddLine, RiDownloadLine, RiTeamLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { DatePicker } from "@workspace/ui/components/base/date-picker/date-picker";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { SearchField } from "@workspace/ui/components/base/search-field/search-field";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";
import { Avatar } from "@workspace/ui/components/base/avatar/avatar";

import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-store";
import { useCompanies, useDepartments, useEmployees } from "@/lib/queries";
import type { Employee } from "@/lib/types";

const PER_PAGE = 20;

const STATUSES = ["active", "probation", "suspended", "terminated"] as const;

function statusColor(status: Employee["status"]) {
  switch (status) {
    case "active":
      return "lime" as const;
    case "probation":
      return "yellow" as const;
    case "suspended":
      return "orange" as const;
    default:
      return "rose" as const;
  }
}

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

export default function EmployeesPage() {
  const user = useAuth((state) => state.user);
  const canCreate = user?.permissions.includes("employee.create") || user?.permissions.includes("*");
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
    },
    onError: (error) =>
      setFormError(error instanceof ApiError ? error.message : "Unable to create employee"),
  });

  const departmentName = useMemo(() => {
    const map = new Map((departments.data?.data ?? []).map((d) => [d.id, d.name]));
    return (id: string | null) => (id ? map.get(id) ?? "—" : "Unassigned");
  }, [departments.data]);

  const exportCsv = () => {
    const header = ["employee_number", "first_name", "last_name", "designation", "status", "department", "joining_date"];
    const lines = rows.map((e) =>
      [e.employee_number, e.first_name, e.last_name, e.designation, e.status, departmentName(e.department_id), e.joining_date]
        .map((v) => `"${String(v).replaceAll('"', '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `employees-page-${page}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const companyItems = companies.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-title-1-medium text-text-primary">Employee directory</h1>
          <p className="mt-1 text-body-regular text-text-secondary">
            Every employee record in your workspace, scoped by tenant and role.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="small" leadingIcon={RiDownloadLine} onClick={exportCsv} disabled={rows.length === 0}>
            Export CSV
          </Button>
          {canCreate && (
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
                      <FormInput name="employee_number" label="Employee number" control={control} error={errors.employee_number?.message} placeholder="EMP-0001" />
                      <FormInput name="designation" label="Designation" control={control} error={errors.designation?.message} placeholder="Software Engineer" />
                      <FormInput name="first_name" label="First name" control={control} error={errors.first_name?.message} />
                      <FormInput name="last_name" label="Last name" control={control} error={errors.last_name?.message} />
                    </div>

                    <Controller
                      name="joining_date"
                      control={control}
                      render={({ field }) => (
                        <div className="flex flex-col gap-1">
                          <span className="text-body-2-medium text-text-secondary">Joining date</span>
                          <DatePicker
                            aria-label="Joining date"
                            maxValue={parseDate(new Date().toISOString().slice(0, 10))}
                            value={field.value ? parseDate(field.value) : null}
                            onChange={(value: CalendarDate | null) => field.onChange(value?.toString() ?? "")}
                          />
                          {errors.joining_date?.message && (
                            <span className="text-caption-1-regular text-text-error-primary">{errors.joining_date.message}</span>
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
                            isInvalid={Boolean(errors.company_id)}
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
                        <FormInput name="account_email" label="Work email" type="email" control={control} error={errors.account_email?.message} placeholder="employee@company.com" />
                        <FormInput name="account_password" label="Temporary password" type="password" control={control} error={errors.account_password?.message} hint="Minimum 12 characters." />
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

                    {formError && <p role="alert" className="text-body-2-medium text-text-error-primary">{formError}</p>}
                  </ModalBody>
                  <ModalFooter>
                    <Button type="submit" variant="primary" disabled={isSubmitting || createEmployee.isPending || companyItems.length === 0}>
                      {createEmployee.isPending ? "Creating…" : "Create employee"}
                    </Button>
                  </ModalFooter>
                </form>
              </Modal>
            </ModalTrigger>
          )}
        </div>
      </div>

      <section className="rounded-3xl border border-border-button-default bg-background-primary-default shadow-card">
        <div className="flex flex-wrap items-center gap-3 border-b border-separator-border px-4 py-3">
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
        </div>

        {employees.isLoading ? (
          <div className="flex flex-col gap-3 p-5">
            <Skeleton shape="text" className="w-1/2" />
            <Skeleton shape="text" className="w-2/3" />
            <Skeleton shape="text" className="w-1/3" />
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-background-secondary-default">
              <RiTeamLine className="size-5 text-foreground-icon-tertiary" aria-hidden />
            </span>
            <p className="text-body-medium text-text-primary">No employees match these filters</p>
            <p className="max-w-sm text-body-2-regular text-text-secondary">
              Clear the filters, or add the first employee to this workspace.
            </p>
          </div>
        ) : (
          <Table aria-label="Employees" size="md">
            <TableHeader>
              <TableColumn isRowHeader>Employee</TableColumn>
              <TableColumn>Number</TableColumn>
              <TableColumn>Designation</TableColumn>
              <TableColumn>Department</TableColumn>
              <TableColumn>Status</TableColumn>
              <TableColumn>Joined</TableColumn>
            </TableHeader>
            <TableBody>
              {rows.map((employee) => (
                <TableRow key={employee.id} id={employee.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar size="md" initials={`${employee.first_name[0] ?? ""}${employee.last_name[0] ?? ""}`} />
                      <div className="min-w-0">
                        <p className="truncate text-body-2-medium text-text-primary">
                          {employee.first_name} {employee.last_name}
                        </p>
                        <p className="truncate text-caption-1-regular text-text-tertiary">
                          {employee.employment_type.replaceAll("_", " ")}
                        </p>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>{employee.employee_number}</TableCell>
                  <TableCell>{employee.designation}</TableCell>
                  <TableCell>{departmentName(employee.department_id)}</TableCell>
                  <TableCell>
                    <Chip variant="subtle" color={statusColor(employee.status)}>{employee.status}</Chip>
                  </TableCell>
                  <TableCell>{employee.joining_date}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-separator-border px-4 py-3">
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
      </section>
    </div>
  );
}

type EmployeeField = "employee_number" | "first_name" | "last_name" | "designation" | "account_email" | "account_password";

function FormInput({
  name,
  label,
  control,
  error,
  placeholder,
  hint,
  type,
}: {
  name: EmployeeField;
  label: string;
  control: ReturnType<typeof useForm<EmployeeForm>>["control"];
  error?: string;
  placeholder?: string;
  hint?: string;
  type?: string;
}) {
  return (
    <Controller
      name={name}
      control={control}
      render={({ field }) => (
        <Input
          label={label}
          type={type ?? "text"}
          placeholder={placeholder}
          hint={hint}
          isInvalid={Boolean(error)}
          errorMessage={error}
          value={field.value}
          onChange={field.onChange}
          onBlur={field.onBlur}
        />
      )}
    />
  );
}
