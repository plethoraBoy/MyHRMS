"use client";

import { useMemo, useState } from "react";
import {
  RiAddLine,
  RiBuilding2Line,
  RiCalendarCheckLine,
  RiGroupLine,
  RiInboxLine,
  RiTeamLine,
} from "@remixicon/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { StatCards, type Stat } from "@workspace/ui/components/application/dashboard/stat-cards";
import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@workspace/ui/components/base/table/table";

import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-store";
import { LinkButton } from "@/components/link-button";
import {
  useAuditLog,
  useCompanies,
  useDepartments,
  useEmployees,
  useLeaveApplications,
} from "@/lib/queries";

function SectionCard({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-border-button-default bg-background-primary-default shadow-card">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-separator-border px-5 py-4">
        <div>
          <h2 className="text-title-3-semibold text-text-primary">{title}</h2>
          {description && <p className="mt-0.5 text-body-2-regular text-text-secondary">{description}</p>}
        </div>
        {action}
      </header>
      <div>{children}</div>
    </section>
  );
}

function StatusChip({ status }: { status: string }) {
  const color = status === "approved" ? "lime" : status === "rejected" ? "rose" : status === "pending" ? "yellow" : "neutral";
  return (
    <Chip variant="subtle" color={color}>
      {status}
    </Chip>
  );
}

export default function OverviewPage() {
  const user = useAuth((state) => state.user);
  const queryClient = useQueryClient();
  const companies = useCompanies();
  const departments = useDepartments();
  const employees = useEmployees({ page: 1, per_page: 200 });
  const leave = useLeaveApplications({ page: 1, per_page: 10 });
  const audit = useAuditLog(1, 8, user?.permissions.includes("audit.view") || user?.permissions.includes("*") || false);

  const [companyName, setCompanyName] = useState("");
  const [companyCountry, setCompanyCountry] = useState("IN");
  const [departmentName, setDepartmentName] = useState("");
  const [departmentCode, setDepartmentCode] = useState("");
  const [departmentCompany, setDepartmentCompany] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const companyList = companies.data?.data ?? [];
  const departmentList = departments.data?.data ?? [];
  const employeeList = employees.data?.data ?? [];
  const leaveList = leave.data?.data ?? [];

  const refreshOrg = () => {
    queryClient.invalidateQueries({ queryKey: ["companies"] });
    queryClient.invalidateQueries({ queryKey: ["departments"] });
  };

  const createCompany = useMutation({
    mutationFn: () => api.createCompany({ name: companyName, country_code: companyCountry }),
    onSuccess: () => {
      setCompanyName("");
      setFormError(null);
      refreshOrg();
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : "Request failed"),
  });

  const createDepartment = useMutation({
    mutationFn: () =>
      api.createDepartment({
        company_id: departmentCompany,
        name: departmentName,
        code: departmentCode,
      }),
    onSuccess: () => {
      setDepartmentName("");
      setDepartmentCode("");
      setFormError(null);
      refreshOrg();
    },
    onError: (error) => setFormError(error instanceof ApiError ? error.message : "Request failed"),
  });

  const stats: Stat[] = useMemo(() => {
    const active = employeeList.filter((e) => e.status === "active").length;
    const pending = leaveList.filter((l) => l.status === "pending").length;
    const activePct = employeeList.length ? Math.round((active / employeeList.length) * 100) : 0;
    return [
      {
        icon: RiTeamLine,
        label: "Workforce",
        value: String(employeeList.length),
        delta: `${companies.data?.data.length ?? 0} companies`,
        deltaColor: "neutral",
      },
      {
        icon: RiGroupLine,
        label: "Active employees",
        value: String(active),
        delta: `${activePct}%`,
        deltaColor: "lime",
      },
      {
        icon: RiCalendarCheckLine,
        label: "Pending leave",
        value: String(pending),
        delta: "awaiting",
        deltaColor: "neutral",
      },
      {
        icon: RiBuilding2Line,
        label: "Departments",
        value: String(departmentList.length),
        delta: "structure",
        deltaColor: "neutral",
      },
    ];
  }, [employeeList, leaveList, companies.data, departmentList]);

  const canManageOrg = user?.permissions.includes("organization.manage") || user?.permissions.includes("*");
  const departmentCount = (companyId: string) =>
    departmentList.filter((d) => d.company_id === companyId).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-caption-1-semibold text-text-tertiary">
            {new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </p>
          <h1 className="mt-1 text-title-1-medium text-text-primary">
            Welcome back, {user?.fullName?.split(" ")[0] ?? "there"}
          </h1>
          <p className="mt-1 text-body-regular text-text-secondary">
            Here is the current state of your workforce.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton href="/leave" variant="secondary" size="small" leadingIcon={RiCalendarCheckLine}>
            Apply for leave
          </LinkButton>
          <LinkButton href="/employees" variant="primary" size="small" leadingIcon={RiAddLine}>
            Add employee
          </LinkButton>
        </div>
      </div>

      {employees.isLoading || leave.isLoading ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24 rounded-2xl" />
          ))}
        </div>
      ) : (
        <StatCards variant="plain" stats={stats} columns={4} />
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
        <SectionCard
          title="Recent leave activity"
          description="Latest applications across your scope."
          action={
            <LinkButton href="/leave" variant="ghost" size="small">
              View all
            </LinkButton>
          }
        >
          {leave.isLoading ? (
            <div className="p-5">
              <Skeleton shape="text" className="w-full" />
            </div>
          ) : leaveList.length === 0 ? (
            <EmptyState
              icon={RiCalendarCheckLine}
              title="No leave requests yet"
              body="Applications submitted by employees will appear here."
            />
          ) : (
            <Table size="sm" aria-label="Recent leave applications">
              <TableHeader>
                <TableColumn isRowHeader>Dates</TableColumn>
                <TableColumn>Days</TableColumn>
                <TableColumn>Reason</TableColumn>
                <TableColumn>Status</TableColumn>
              </TableHeader>
              <TableBody>
                {leaveList.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{item.start_date} → {item.end_date}</TableCell>
                    <TableCell>{Number(item.days)}</TableCell>
                    <TableCell>{item.reason}</TableCell>
                    <TableCell><StatusChip status={item.status} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>

        <div className="flex flex-col gap-6">
          <SectionCard
            title="Organization"
            description="Companies and departments."
          >
            {companies.isLoading ? (
              <div className="p-5"><Skeleton shape="text" className="w-2/3" /></div>
            ) : companyList.length === 0 ? (
              <EmptyState
                icon={RiBuilding2Line}
                title="No companies yet"
                body="Create a company to start adding employees."
              />
            ) : (
              <ul className="divide-y divide-separator-border">
                {companyList.map((company) => (
                  <li key={company.id} className="flex items-center gap-3 px-5 py-3">
                    <span className="flex size-9 items-center justify-center rounded-xl bg-background-secondary-default">
                      <RiBuilding2Line className="size-4.5 text-foreground-icon-secondary" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-2-medium text-text-primary">{company.name}</p>
                      <p className="text-caption-1-regular text-text-tertiary">
                        {company.country_code} · {departmentCount(company.id)} departments
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {canManageOrg && (
              <div className="flex flex-wrap gap-2 border-t border-separator-border px-5 py-3">
                <ModalTrigger>
                  <Button variant="secondary" size="small" leadingIcon={RiBuilding2Line}>
                    Add company
                  </Button>
                  <Modal size="sm" aria-label="Create company">
                    <ModalHeader title="Create company" description="A legal entity in your workspace." />
                    <ModalBody className="flex flex-col gap-4 py-2">
                      <Input
                        label="Company name"
                        isRequired
                        value={companyName}
                        onChange={setCompanyName}
                        placeholder="Dorcos Technologies Pvt Ltd"
                      />
                      <Input
                        label="Country code"
                        isRequired
                        value={companyCountry}
                        onChange={(v) => setCompanyCountry(v.toUpperCase().slice(0, 2))}
                        hint="Two-letter ISO code, e.g. IN, US, GB."
                      />
                      {formError && <p className="text-body-2-medium text-text-error-primary">{formError}</p>}
                    </ModalBody>
                    <ModalFooter>
                      <Button
                        variant="primary"
                        disabled={!companyName.trim() || companyCountry.length !== 2 || createCompany.isPending}
                        onClick={() => createCompany.mutate()}
                      >
                        {createCompany.isPending ? "Creating…" : "Create company"}
                      </Button>
                    </ModalFooter>
                  </Modal>
                </ModalTrigger>

                <ModalTrigger>
                  <Button
                    variant="secondary"
                    size="small"
                    leadingIcon={RiAddLine}
                    disabled={companyList.length === 0}
                  >
                    Add department
                  </Button>
                  <Modal size="sm" aria-label="Create department">
                    <ModalHeader title="Create department" description="Departments belong to a company." />
                    <ModalBody className="flex flex-col gap-4 py-2">
                      <label className="flex flex-col gap-1">
                        <span className="text-body-2-medium text-text-secondary">Company</span>
                        <select
                          className="h-9 rounded-lg border border-border-button-default bg-background-primary-default px-2 text-body-2-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                          value={departmentCompany}
                          onChange={(e) => setDepartmentCompany(e.target.value)}
                        >
                          <option value="">Select a company</option>
                          {companyList.map((c) => (
                            <option key={c.id} value={c.id}>{c.name}</option>
                          ))}
                        </select>
                      </label>
                      <Input label="Department name" isRequired value={departmentName} onChange={setDepartmentName} />
                      <Input label="Code" isRequired value={departmentCode} onChange={(v) => setDepartmentCode(v.toUpperCase())} hint="Unique per company, e.g. ENG." />
                      {formError && <p className="text-body-2-medium text-text-error-primary">{formError}</p>}
                    </ModalBody>
                    <ModalFooter>
                      <Button
                        variant="primary"
                        disabled={!departmentCompany || !departmentName.trim() || !departmentCode.trim() || createDepartment.isPending}
                        onClick={() => createDepartment.mutate()}
                      >
                        {createDepartment.isPending ? "Creating…" : "Create department"}
                      </Button>
                    </ModalFooter>
                  </Modal>
                </ModalTrigger>
              </div>
            )}
          </SectionCard>

          {audit.data && (
            <SectionCard title="Recent activity" description="Latest audited actions.">
              <ul className="divide-y divide-separator-border">
                {audit.data.data.map(([entityId, action, entityType, createdAt]) => (
                  <li key={`${entityId}-${createdAt}-${action}`} className="flex items-center gap-3 px-5 py-2.5">
                    <RiInboxLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-body-2-medium text-text-primary">{action}</p>
                      <p className="text-caption-1-regular text-text-tertiary">
                        {entityType} · {new Date(createdAt).toLocaleString()}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  body,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  title: string;
  body: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-background-secondary-default">
        <Icon className="size-5 text-foreground-icon-tertiary" aria-hidden />
      </span>
      <p className="text-body-medium text-text-primary">{title}</p>
      <p className="max-w-xs text-body-2-regular text-text-secondary">{body}</p>
    </div>
  );
}
