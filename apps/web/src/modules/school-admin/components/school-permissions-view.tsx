"use client";

import { Fragment, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { RiInformationLine, RiKey2Line } from "@/lib/icons";

import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { PERMISSIONS, hasPermission } from "@workspace/shared/permissions";
import { useAccessRoles } from "@workspace/api-client/hooks";
import { api } from "@workspace/api-client/client";
import { useAuth } from "@/stores/auth-store";
import { toast } from "@workspace/ui/components/base/toast/toast";
import { cx } from "@workspace/ui/utils/cx";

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

const ACTION_LETTERS = ["V", "C", "E", "D", "X", "A"] as const;

export function SchoolPermissionsView() {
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
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="flex items-center gap-2 text-title-2-semibold text-text-primary">
          <RiKey2Line className="size-6 text-accent-600" aria-hidden />
          Permission Matrix
        </h1>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-100 px-3 py-1 text-caption-1-medium text-accent-700">
          <RiInformationLine className="size-3.5 shrink-0" aria-hidden />
          Changes take effect on next login of affected users.
        </span>
      </div>

      <SectionCard className="overflow-hidden p-0">
        {isLoading ? (
          <div className="flex h-64 items-center justify-center text-body-regular text-text-tertiary">
            Loading…
          </div>
        ) : isError ? (
          <ErrorState
            title="Could not load roles"
            message="The roles request failed. Try again."
            retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
          />
        ) : roles.length === 0 ? (
          <EmptyState title="No roles" body="Create roles first, then assign permissions here." className="p-5" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] border-collapse text-body-2-regular">
              <thead>
                <tr className="bg-accent-950 text-text-white">
                  <th
                    rowSpan={2}
                    className="sticky left-0 z-10 w-48 border-b border-border-button-default bg-accent-950 px-3 py-2 text-left align-bottom"
                  >
                    <span className="block text-body-2-semibold">Module</span>
                    <span className="block text-caption-1-regular opacity-80">Permission</span>
                  </th>
                  {headerCells.map((role) => (
                    <th
                      key={role.name}
                      colSpan={6}
                      className="border-b border-l border-border-button-default px-2 py-2 text-center text-body-2-semibold"
                    >
                      {roleLabel(role)}
                    </th>
                  ))}
                </tr>
                <tr className="bg-accent-950 text-text-white">
                  {headerCells.map((role) => (
                    <Fragment key={role.name}>
                      {ACTION_LETTERS.map((letter) => (
                        <th
                          key={`${role.name}-${letter}`}
                          className="border-b border-l border-border-button-default px-1 py-1 text-center text-caption-1-semibold"
                        >
                          {letter}
                        </th>
                      ))}
                    </Fragment>
                  ))}
                </tr>
              </thead>
              <tbody>
                {MATRIX_MODULES.map((module) => (
                  <tr key={module.label} className="border-b border-separator-border odd:bg-background-secondary-default/40">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-r border-separator-border bg-background-primary-default px-3 py-2 text-left text-body-2-medium text-text-primary"
                    >
                      {module.label}
                    </th>
                    {roles.map((role) => {
                      const permissions = permissionsOf(role);
                      return module.codes.map((code, index) => (
                        <td
                          key={`${role.name}-${index}`}
                          className="border-l border-separator-border px-1 py-2 text-center"
                        >
                          <input
                            type="checkbox"
                            aria-label={`${module.label} ${ACTION_LETTERS[index]} for ${roleLabel(role)}`}
                            title={code ?? `${module.label} ${ACTION_LETTERS[index]}`}
                            checked={code ? permissions.includes(code) : false}
                            disabled={!code || !canManage}
                            onChange={() => code && toggle(role, code)}
                            className="size-4 cursor-pointer accent-accent-600 disabled:cursor-not-allowed disabled:opacity-30"
                          />
                        </td>
                      ));
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-separator-border px-4 py-3 text-caption-1-regular text-text-tertiary">
          Legend: V=View C=Create E=Edit D=Delete X=Export A=Approve | Changes are saved
          automatically.
        </p>
      </SectionCard>
    </div>
  );
}
