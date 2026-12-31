"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiHeartPulseLine, RiUserHeartLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate } from "@workspace/shared/format";
import type { BenefitEnrollmentRow, BenefitPlanRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useBenefitEnrollments, useBenefitPlans, useEmployees } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const PLAN_TYPES = ["insurance", "retirement", "health", "wellness", "allowance", "other"];

const sentence = (value: string) =>
  value.replaceAll("_", " ").replace(/^./, (first) => first.toUpperCase());

export function BenefitsView() {
  const user = useAuth((state) => state.user);
  const permissions = user?.permissions ?? [];
  const canManage = permissions.includes(PERMISSIONS.benefitsManage) || permissions.includes("*");
  const queryClient = useQueryClient();

  const plans = useBenefitPlans();
  const enrollments = useBenefitEnrollments({ page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`]));
  const planName = new Map((plans.data?.data ?? []).map((p) => [p.id, p.name]));

  const [error, setError] = useState<string | null>(null);
  const [planNameInput, setPlanNameInput] = useState("");
  const [planType, setPlanType] = useState("insurance");
  const [employerCost, setEmployerCost] = useState("");
  const [employeeCost, setEmployeeCost] = useState("");
  const [enrollPlanId, setEnrollPlanId] = useState("");
  const [enrollEmployeeId, setEnrollEmployeeId] = useState("");
  const [planFilter, setPlanFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["benefits"] });
  const fail = (err: unknown, fallback: string) => setError(err instanceof ApiError ? err.message : fallback);

  const createPlan = useMutation({
    mutationFn: () =>
      api.createBenefitPlan({
        name: planNameInput,
        plan_type: planType,
        monthly_employer_cost: employerCost,
        monthly_employee_cost: employeeCost || undefined,
      }),
    onSuccess: () => {
      setPlanNameInput(""); setEmployerCost(""); setEmployeeCost(""); setError(null);
      toast.success("Benefit plan created.");
      refresh();
    },
    onError: (err) => fail(err, "Unable to create plan"),
  });

  const enroll = useMutation({
    mutationFn: () => api.createBenefitEnrollment({ plan_id: enrollPlanId, employee_id: enrollEmployeeId }),
    onSuccess: () => { setEnrollPlanId(""); setEnrollEmployeeId(""); setError(null); toast.success("Employee enrolled."); refresh(); },
    onError: (err) => fail(err, "Unable to enroll employee"),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => api.setBenefitEnrollmentStatus(id, { status: "cancelled" }),
    onSuccess: () => { setError(null); toast.success("Enrollment cancelled."); refresh(); },
    onError: (err) => fail(err, "Unable to cancel enrollment"),
  });

  const planColumns: DataTableColumn<BenefitPlanRow>[] = [
    { id: "name", header: "Plan", isRowHeader: true, cell: (row) => row.name },
    { id: "type", header: "Type", cell: (row) => sentence(row.plan_type) },
    { id: "employer", header: "Employer / month", cell: (row) => `${row.currency} ${Number(row.monthly_employer_cost).toLocaleString()}` },
    { id: "employee", header: "Employee / month", cell: (row) => `${row.currency} ${Number(row.monthly_employee_cost).toLocaleString()}` },
  ];

  const enrollmentRows = (enrollments.data?.data ?? []).filter(
    (row) =>
      (planFilter === "all" || row.plan_id === planFilter) &&
      (statusFilter === "all" || row.status === statusFilter),
  );

  const enrollmentColumns: DataTableColumn<BenefitEnrollmentRow>[] = [
    {
      id: "employee",
      header: "Employee",
      isRowHeader: true,
      cell: (row) => employeeName.get(row.employee_id) ?? row.employee_id.slice(0, 8),
    },
    { id: "plan", header: "Plan", cell: (row) => planName.get(row.plan_id) ?? row.plan_id.slice(0, 8) },
    {
      id: "status",
      header: "Status",
      cell: (row) => (
        <StatusBadge tone={row.status === "active" ? "success" : "neutral"}>{sentence(row.status)}</StatusBadge>
      ),
    },
    {
      id: "enrolled",
      header: "Coverage",
      cell: (row) => (
        <span className="text-body-2-regular text-text-secondary">
          From {formatDate(row.enrolled_on)}
          {row.ended_on ? ` · ended ${formatDate(row.ended_on)}` : ""}
        </span>
      ),
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: BenefitEnrollmentRow) =>
              row.status === "active" ? (
                <div className="flex justify-end">
                  <Button variant="ghost" size="xs" disabled={cancel.isPending} onClick={() => cancel.mutate(row.id)}>
                    Cancel
                  </Button>
                </div>
              ) : null,
          } satisfies DataTableColumn<BenefitEnrollmentRow>,
        ]
      : []),
  ];

  const planItems = plans.data?.data ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Benefits"
        description="Benefit plans, monthly costs and who is enrolled in them."
        actions={
          canManage && (
            <>
              <DrawerTrigger>
                <Button variant="secondary" size="small" leadingIcon={RiUserHeartLine}>Enroll employee</Button>
                <Drawer placement="end" size="md" aria-label="Enroll employee">
                  <DrawerHeader title="Enroll employee" description="Pick a plan and the employee it covers." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Select label="Plan" selectedKey={enrollPlanId || "none"} onSelectionChange={(key) => setEnrollPlanId(String(key) === "none" ? "" : String(key))}>
                      <SelectItem id="none">Select plan</SelectItem>
                      {planItems.map((plan) => (
                        <SelectItem key={plan.id} id={plan.id}>{plan.name}</SelectItem>
                      ))}
                    </Select>
                    <Select label="Employee" selectedKey={enrollEmployeeId || "none"} onSelectionChange={(key) => setEnrollEmployeeId(String(key) === "none" ? "" : String(key))}>
                      <SelectItem id="none">Select employee</SelectItem>
                      {(employees.data?.data ?? []).map((employee) => (
                        <SelectItem key={employee.id} id={employee.id}>
                          {employee.first_name} {employee.last_name}
                        </SelectItem>
                      ))}
                    </Select>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!enrollPlanId || !enrollEmployeeId || enroll.isPending} onClick={() => enroll.mutate()}>
                      {enroll.isPending ? "Enrolling…" : "Enroll"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
              <DrawerTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>New plan</Button>
                <Drawer placement="end" size="lg" aria-label="New benefit plan">
                  <DrawerHeader title="New benefit plan" description="Monthly costs are per enrolled employee." />
                  <DrawerBody className="flex flex-col gap-4 py-2">
                    <Input label="Name" value={planNameInput} onChange={setPlanNameInput} placeholder="Group health" />
                    <Select label="Type" selectedKey={planType} onSelectionChange={(key) => setPlanType(String(key))}>
                      {PLAN_TYPES.map((t) => (
                        <SelectItem key={t} id={t}>{sentence(t)}</SelectItem>
                      ))}
                    </Select>
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Employer cost / month" value={employerCost} onChange={setEmployerCost} inputMode="decimal" placeholder="4500.00" />
                      <Input label="Employee cost / month" value={employeeCost} onChange={setEmployeeCost} inputMode="decimal" placeholder="500.00" />
                    </div>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </DrawerBody>
                  <DrawerFooter>
                    <Button variant="primary" disabled={!planNameInput.trim() || !employerCost || createPlan.isPending} onClick={() => createPlan.mutate()}>
                      {createPlan.isPending ? "Creating…" : "Create plan"}
                    </Button>
                  </DrawerFooter>
                </Drawer>
              </DrawerTrigger>
            </>
          )
        }
      />

      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Benefits views">
        <TabList>
          <Tab id="plans">Plans</Tab>
          <Tab id="enrollments">Enrollments</Tab>
        </TabList>

        <TabPanel id="plans">
          <DataTable
            aria-label="Benefit plans"
            columns={planColumns}
            rows={planItems}
            rowId={(row) => row.id}
            isLoading={plans.isLoading}
            error={
              plans.isError ? (
                <ErrorState
                  message="Unable to load benefit plans"
                  retry={<Button variant="secondary" size="small" onClick={() => plans.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiHeartPulseLine}
                title="No benefit plans"
                body={canManage ? "Create a plan to start offering health, retirement or wellness benefits." : "Health, retirement and other plans will appear here."}
              />
            }
          />
        </TabPanel>

        <TabPanel id="enrollments">
          <DataTable
            aria-label="Benefit enrollments"
            columns={enrollmentColumns}
            rows={enrollmentRows}
            rowId={(row) => row.id}
            isLoading={enrollments.isLoading}
            error={
              enrollments.isError ? (
                <ErrorState
                  message="Unable to load enrollments"
                  retry={<Button variant="secondary" size="small" onClick={() => enrollments.refetch()}>Try again</Button>}
                />
              ) : undefined
            }
            empty={
              <EmptyState
                icon={RiHeartPulseLine}
                title={planItems.length === 0 ? "No plans to enroll in" : "No enrollments"}
                body={
                  planItems.length === 0
                    ? "Create a benefit plan first, then enroll employees in it."
                    : canManage
                      ? "Enroll an employee in a plan to see it here."
                      : "Employees enrolled in benefit plans will appear here."
                }
              />
            }
            toolbar={
              <>
                <Select aria-label="Filter by plan" className="w-48" selectedKey={planFilter} onSelectionChange={(key) => setPlanFilter(String(key))}>
                  <SelectItem id="all">All plans</SelectItem>
                  {planItems.map((plan) => (
                    <SelectItem key={plan.id} id={plan.id}>{plan.name}</SelectItem>
                  ))}
                </Select>
                <Select aria-label="Filter by status" className="w-40" selectedKey={statusFilter} onSelectionChange={(key) => setStatusFilter(String(key))}>
                  <SelectItem id="all">All statuses</SelectItem>
                  <SelectItem id="active">Active</SelectItem>
                  <SelectItem id="cancelled">Cancelled</SelectItem>
                </Select>
              </>
            }
            onResetFilters={() => { setPlanFilter("all"); setStatusFilter("all"); }}
            filtersActive={planFilter !== "all" || statusFilter !== "all"}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
