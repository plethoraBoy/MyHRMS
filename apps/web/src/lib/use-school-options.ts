"use client";

import { useSchools } from "@workspace/api-client/hooks";
import { hasPermission, PERMISSIONS } from "@workspace/shared/permissions";

import { useAuth } from "@/stores/auth-store";

/**
 * Institution list for filter dropdowns. The schools endpoint requires
 * school.institutions.view, which many school roles (nurse, pharmacy,
 * reporting) do not hold, so only ask when the user can actually read it.
 */
export function useSchoolOptions(
  params: Parameters<typeof useSchools>[0] = { per_page: 100 },
) {
  const permissions = useAuth((state) => state.user?.permissions);
  const canViewInstitutions = hasPermission(permissions ?? [], PERMISSIONS.schoolInstitutionsView);
  return useSchools(params, canViewInstitutions);
}
