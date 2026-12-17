/**
 * Display label for the School Health area. The product is MyHRMS-branded by
 * default; a white-label deployment can set NEXT_PUBLIC_SCHOOL_HEALTH_LABEL
 * instead of hardcoding a customer name in the platform.
 */
export const SCHOOL_HEALTH_LABEL =
  process.env.NEXT_PUBLIC_SCHOOL_HEALTH_LABEL || "School Health";

/**
 * Whether the sidebar should show the School Health area alone.
 *
 * School-only accounts (created from School Health → Users, e.g. a pharmacy
 * user) hold school permissions and nothing else. They get the School Health
 * area alone: a "My Profile" tab holding just Overview and Settings only
 * confuses them. Anyone with HRMS-side access (an HR role, the platform
 * superuser "*", ...) keeps both areas.
 */
export function isSchoolOnlyAccess(
  permissions: readonly string[],
  hasSchoolSections: boolean,
): boolean {
  const hasSchoolAccess = permissions.some((permission) => permission.startsWith("school."));
  const hasHrmsAccess = permissions.some(
    (permission) => permission === "*" || !permission.startsWith("school."),
  );
  return hasSchoolSections && hasSchoolAccess && !hasHrmsAccess;
}
