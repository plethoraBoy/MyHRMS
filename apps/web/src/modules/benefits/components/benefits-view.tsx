"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiHeartPulseLine } from "@remixicon/react";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Input } from "@workspace/ui/components/base/input/input";
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalTrigger } from "@workspace/ui/components/base/modal/modal";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge } from "@workspace/ui/components/patterns/status-badge";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { PERMISSIONS } from "@workspace/shared/permissions";
import type { BenefitEnrollmentRow, BenefitPlanRow } from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import { useBenefitEnrollments, useBenefitPlans, useEmployees } from "@workspace/api-client/hooks";

import { useAuth } from "@/stores/auth-store";

const PLAN_TYPES = ["insurance", "retirement", "health", "wellness", "allowance", "other"];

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
    { id: "type", header: "Type", cell: (row) => row.plan_type },
    { id: "employer", header: "Employer / month", cell: (row) => `${row.currency} ${row.monthly_employer_cost}` },
    { id: "employee", header: "Employee / month", cell: (row) => `${row.currency} ${row.monthly_employee_cost}` },
  ];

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
        <StatusBadge tone={row.status === "active" ? "success" : "neutral"}>{row.status}</StatusBadge>
      ),
    },
    { id: "enrolled", header: "Enrolled on", cell: (row) => row.enrolled_on },
    {
      id: "ended",
      header: "Ended on",
      cell: (row) => row.ended_on ?? "—",
    },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            cell: (row: BenefitEnrollmentRow) =>
              row.status === "active" ? (
                <Button variant="ghost" size="xs" disabled={cancel.isPending} onClick={() => cancel.mutate(row.id)}>
                  Cancel
                </Button>
              ) : null,
          } satisfies DataTableColumn<BenefitEnrollmentRow>,
        ]
      : []),
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Benefits" description="Benefit plans and who is enrolled in them." />
      {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}

      <Tabs aria-label="Benefits views">
        <TabList>
          <Tab id="plans">Plans</Tab>
          <Tab id="enrollments">Enrollments</Tab>
        </TabList>

        <TabPanel id="plans" className="mt-4">
          {canManage && (
            <div className="mb-4 flex justify-end">
              <ModalTrigger>
                <Button variant="primary" size="small" leadingIcon={RiAddLine}>New plan</Button>
                <Modal size="md" aria-label="New benefit plan">
                  <ModalHeader title="New benefit plan" description="Monthly costs are per enrolled employee." />
                  <ModalBody className="flex flex-col gap-4 py-2">
                    <Input label="Name" value={planNameInput} onChange={setPlanNameInput} placeholder="Group Health" />
                    <Select label="Type" selectedKey={planType} onSelectionChange={(key) => setPlanType(String(key))}>
                      {PLAN_TYPES.map((t) => (
                        <SelectItem key={t} id={t}>{t}</SelectItem>
                      ))}
                    </Select>
                    <div className="grid grid-cols-2 gap-3">
                      <Input label="Employer cost / month" value={employerCost} onChange={setEmployerCost} inputMode="decimal" placeholder="4500.00" />
                      <Input label="Employee cost / month" value={employeeCost} onChange={setEmployeeCost} inputMode="decimal" placeholder="500.00" />
                    </div>
                    {error && <p role="alert" className="text-body-2-medium text-text-error-primary">{error}</p>}
                  </ModalBody>
                  <ModalFooter>
                    <Button variant="primary" disabled={!planNameInput.trim() || !employerCost || createPlan.isPending} onClick={() => createPlan.mutate()}>
                      {createPlan.isPending ? "Creating…" : "Create plan"}
                    </Button>
                  </ModalFooter>
                </Modal>
              </ModalTrigger>
            </div>
          )}
          <DataTable
            aria-label="Benefit plans"
            columns={planColumns}
            rows={plans.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={plans.isLoading}
            empty={<EmptyState icon={RiHeartPulseLine} title="No benefit plans" body="Health, retirement and other plans will appear here." />}
          />
        </TabPanel>

        <TabPanel id="enrollments" className="mt-4">
          {canManage && (
            <div className="mb-4 flex flex-wrap items-end gap-2">
              <Select label="Plan" selectedKey={enrollPlanId || "none"} onSelectionChange={(key) => setEnrollPlanId(String(key) === "none" ? "" : String(key))} className="w-52">
                <SelectItem id="none">Select plan</SelectItem>
                {(plans.data?.data ?? []).map((plan) => (
                  <SelectItem key={plan.id} id={plan.id}>{plan.name}</SelectItem>
                ))}
              </Select>
              <Select label="Employee" selectedKey={enrollEmployeeId || "none"} onSelectionChange={(key) => setEnrollEmployeeId(String(key) === "none" ? "" : String(key))} className="w-52">
                <SelectItem id="none">Select employee</SelectItem>
                {(employees.data?.data ?? []).map((employee) => (
                  <SelectItem key={employee.id} id={employee.id}>
                    {employee.first_name} {employee.last_name}
                  </SelectItem>
                ))}
              </Select>
              <Button variant="primary" size="small" disabled={!enrollPlanId || !enrollEmployeeId || enroll.isPending} onClick={() => enroll.mutate()}>
                {enroll.isPending ? "Enrolling…" : "Enroll"}
              </Button>
            </div>
          )}
          <DataTable
            aria-label="Benefit enrollments"
            columns={enrollmentColumns}
            rows={enrollments.data?.data ?? []}
            rowId={(row) => row.id}
            isLoading={enrollments.isLoading}
            empty={<EmptyState icon={RiHeartPulseLine} title="No enrollments" body="Employees enrolled in benefit plans will appear here." />}
          />
        </TabPanel>
      </Tabs>
    </div>
  );
}
