"use client";

import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiKey2Line } from "@/lib/icons";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Skeleton } from "@workspace/ui/components/base/skeleton/skeleton";
import { PERMISSIONS, hasPermission } from "@workspace/shared/permissions";
import { useAccessRoles } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { toast } from "@workspace/ui/components/base/toast/toast";

type MatrixCode = string | undefined;

interface MatrixModule {
  label: string;
  codes: [MatrixCode, MatrixCode, MatrixCode, MatrixCode, MatrixCode, MatrixCode];
}

const MANAGE: MatrixCode = PERMISSIONS.schoolAcademicYearsManage;
const MATRIX_MODULES: MatrixModule[] = [
  { label: "Dashboard", codes: [PERMISSIONS.schoolDashboardView, undefined, undefined, undefined, undefined, undefined] },
  { label: "Schools", codes: [PERMISSIONS.schoolInstitutionsView, PERMISSIONS.schoolInstitutionsCreate, PERMISSIONS.schoolInstitutionsUpdate, PERMISSIONS.schoolInstitutionsArchive, undefined, undefined] },
  { label: "Academic Years", codes: [PERMISSIONS.schoolAcademicYearsView, MANAGE, MANAGE, MANAGE, undefined, undefined] },
  { label: "Classes & Sections", codes: [PERMISSIONS.schoolAcademicStructureView, PERMISSIONS.schoolAcademicStructureManage, PERMISSIONS.schoolAcademicStructureManage, PERMISSIONS.schoolAcademicStructureManage, undefined, undefined] },
  { label: "Students", codes: [PERMISSIONS.schoolStudentsView, PERMISSIONS.schoolStudentsCreate, PERMISSIONS.schoolStudentsUpdate, PERMISSIONS.schoolStudentsArchive, PERMISSIONS.schoolStudentsImport, undefined] },
  { label: "Health Camps", codes: [PERMISSIONS.schoolHealthCampsView, PERMISSIONS.schoolHealthCampsManage, PERMISSIONS.schoolHealthCampsManage, PERMISSIONS.schoolHealthCampsManage, undefined, undefined] },
  { label: "Health Assessments", codes: [PERMISSIONS.schoolAssessmentsView, PERMISSIONS.schoolAssessmentsManage, PERMISSIONS.schoolAssessmentsManage, PERMISSIONS.schoolAssessmentsManage, undefined, undefined] },
  { label: "OP Cases", codes: [PERMISSIONS.schoolOPCasesView, PERMISSIONS.schoolOPCasesManage, PERMISSIONS.schoolOPCasesManage, PERMISSIONS.schoolOPCasesManage, undefined, undefined] },
  { label: "Complaint Master", codes: [PERMISSIONS.schoolComplaintsView, PERMISSIONS.schoolComplaintsManage, PERMISSIONS.schoolComplaintsManage, PERMISSIONS.schoolComplaintsManage, undefined, undefined] },
  { label: "Medicine Master", codes: [PERMISSIONS.schoolMedicinesView, PERMISSIONS.schoolMedicinesManage, PERMISSIONS.schoolMedicinesManage, PERMISSIONS.schoolMedicinesManage, undefined, undefined] },
  { label: "Stock", codes: [PERMISSIONS.schoolStockView, PERMISSIONS.schoolStockManage, PERMISSIONS.schoolStockManage, PERMISSIONS.schoolStockManage, undefined, undefined] },
  { label: "Reports", codes: [PERMISSIONS.schoolReportsView, undefined, undefined, undefined, PERMISSIONS.schoolReportsExport, undefined] },
  { label: "Users", codes: [PERMISSIONS.schoolUsersManage, PERMISSIONS.schoolUsersManage, PERMISSIONS.schoolUsersManage, PERMISSIONS.schoolUsersManage, undefined, undefined] },
  { label: "Roles", codes: [PERMISSIONS.schoolRolesManage, PERMISSIONS.schoolRolesManage, PERMISSIONS.schoolRolesManage, PERMISSIONS.schoolRolesManage, undefined, undefined] },
  { label: "Permissions", codes: [PERMISSIONS.schoolPermissionsManage, PERMISSIONS.schoolPermissionsManage, PERMISSIONS.schoolPermissionsManage, PERMISSIONS.schoolPermissionsManage, undefined, undefined] },
  { label: "Audit Logs", codes: [PERMISSIONS.schoolAuditView, undefined, undefined, undefined, undefined, undefined] },
  { label: "Organization Settings", codes: [PERMISSIONS.schoolSettingsManage, PERMISSIONS.schoolSettingsManage, PERMISSIONS.schoolSettingsManage, PERMISSIONS.schoolSettingsManage, undefined, undefined] },
  { label: "College / Academy Structure", codes: [undefined, undefined, undefined, undefined, undefined, undefined] },
];

const ACTION_COLUMNS = [
  { letter: "V", label: "View" },
  { letter: "C", label: "Create" },
  { letter: "E", label: "Edit" },
  { letter: "D", label: "Delete" },
  { letter: "X", label: "Export" },
  { letter: "A", label: "Approve" },
] as const;

export function SchoolPermissionsView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuth((state) => state.user);
  const canManage = hasPermission(user?.permissions ?? [], PERMISSIONS.schoolPermissionsManage);
  const { data, isLoading, isError, refetch } = useAccessRoles({ per_page: 200 });
  const roles = data?.data ?? [];

  const [overrides, setOverrides] = useState<Record<string, string[]>>({});

  const permissionsOf = (role: any): string[] => overrides[role.name] ?? role.permissions ?? [];

  const updateMutate = useMutation({
    mutationFn: (variables: { name: string; permissions: string[] }) =>
      api.updateAccessRole(variables.name, { permissions: variables.permissions }),
    onSuccess: (_data, variables) => {
      setOverrides((current) => {
        const next = { ...current };
        delete next[variables.name];
        return next;
      });
      queryClient.invalidateQueries({ queryKey: ["access", "roles"] });
    },
    onError: (err: any, variables) => {
      setOverrides((current) => {
        const next = { ...current };
        delete next[variables.name];
        return next;
      });
      toast.error(err.message ?? "Failed to save permission change");
    },
  });

  const toggle = (role: any, code: string) => {
    const current = permissionsOf(role);
    const next = current.includes(code)
      ? current.filter((permission) => permission !== code)
      : [...current, code];
    setOverrides((state) => ({ ...state, [role.name]: next }));
    updateMutate.mutate({ name: role.name, permissions: next });
  };

  const roleLabel = (role: any) => role.label ?? role.name;

  const headerCells = useMemo(() => roles, [roles]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Permissions"
        description="What each role can do. Toggles save as you change them and take effect the next time affected users sign in."
      />

      <SectionCard
        title="Role permission matrix"
        description={`${MATRIX_MODULES.length} modules × ${ACTION_COLUMNS.length} actions per role.`}
        bodyClassName="p-0"
      >
        {isLoading ? (
          <div className="flex flex-col gap-3 p-5" aria-busy="true" aria-label="Loading roles">
            <Skeleton shape="text" className="w-1/3" />
            <Skeleton shape="text" className="w-2/3" />
            <Skeleton shape="text" className="w-1/2" />
          </div>
        ) : isError ? (
          <ErrorState
            title="Could not load roles"
            message="The roles request failed. Check your connection and try again."
            retry={
              <Button variant="secondary" size="small" onClick={() => void refetch()}>
                Try again
              </Button>
            }
          />
        ) : roles.length === 0 ? (
          <EmptyState
            icon={RiKey2Line}
            title="No roles to configure"
            body="Create a role first, then decide what it is allowed to do here."
            action={
              <Button variant="primary" size="small" onClick={() => router.push("/my-work/roles")}>
                Go to roles
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-body-2-regular">
              <caption className="sr-only">
                Permissions for each role, grouped by module and action
              </caption>
              <thead>
                <tr className="border-b border-separator-border bg-background-secondary-default">
                  <th
                    rowSpan={2}
                    scope="col"
                    className="sticky start-0 z-10 w-52 border-e border-separator-border bg-background-secondary-default px-4 py-2 text-start align-bottom"
                  >
                    <span className="block text-body-2-semibold text-text-primary">Module</span>
                    <span className="block text-caption-1-regular text-text-tertiary">Permission</span>
                  </th>
                  {headerCells.map((role) => (
                    <th
                      key={role.name}
                      colSpan={ACTION_COLUMNS.length}
                      scope="colgroup"
                      className="border-b border-s border-separator-border px-2 py-2 text-center"
                    >
                      <span className="block truncate text-body-2-semibold text-text-primary">
                        {roleLabel(role)}
                      </span>
                      <span className="block truncate font-mono text-caption-1-regular text-text-tertiary">
                        {role.name}
                      </span>
                    </th>
                  ))}
                </tr>
                <tr className="border-b border-separator-border bg-background-secondary-default">
                  {headerCells.map((role) => (
                    <Fragment key={role.name}>
                      {ACTION_COLUMNS.map((action) => (
                        <th
                          key={`${role.name}-${action.letter}`}
                          scope="col"
                          title={action.label}
                          className="border-s border-separator-border px-1 py-1.5 text-center text-caption-1-medium text-text-secondary"
                        >
                          <span aria-hidden>{action.letter}</span>
                          <span className="sr-only">
                            {action.label} for {roleLabel(role)}
                          </span>
                        </th>
                      ))}
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_MODULES.map((module) => (
                  <tr
                    key={module.label}
                    className="border-b border-separator-border last:border-b-0 odd:bg-background-secondary-default/40"
                  >
                    <th
                      scope="row"
                      className="sticky start-0 z-10 border-e border-separator-border bg-background-primary-default px-4 py-2 text-start text-body-2-medium text-text-primary"
                    >
                      {module.label}
                    </th>
                    {roles.map((role) => {
                      const permissions = permissionsOf(role);
                      return module.codes.map((code, index) => (
                        <td
                          key={`${role.name}-${index}`}
                          className="border-s border-separator-border px-1 py-1.5 text-center"
                        >
                          {code ? (
                            <Checkbox
                              size="sm"
                              aria-label={`${module.label}, ${ACTION_COLUMNS[index].label}, for ${roleLabel(role)}`}
                              isSelected={permissions.includes(code)}
                              isDisabled={!canManage || updateMutate.isPending}
                              onChange={() => toggle(role, code)}
                              className="justify-center"
                            />
                          ) : (
                            <span aria-hidden className="text-text-tertiary">
                              –
                            </span>
                          )}
                        </td>
                      ));
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-separator-border px-4 py-3 text-caption-1-regular text-text-tertiary">
          <span className="flex items-center gap-2">
            {ACTION_COLUMNS.map((action) => (
              <span key={action.letter}>
                <span className="font-medium text-text-secondary">{action.letter}</span> {action.label}
              </span>
            ))}
          </span>
          <span className="ms-auto">
            Changes save automatically{canManage ? "" : " · you can view but not edit this matrix"}.
          </span>
        </div>
      </SectionCard>
    </div>
  );
}
