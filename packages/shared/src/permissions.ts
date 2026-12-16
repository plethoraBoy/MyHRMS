/** Permission codes mirror backend/migrations seed data. */
export const PERMISSIONS = {
  all: "*",
  employeeView: "employee.view",
  employeeCreate: "employee.create",
  employeeUpdate: "employee.update",
  employeeStatusManage: "employee.status.manage",
  organizationManage: "organization.manage",
  leaveApply: "leave.apply",
  leaveView: "leave.view",
  leaveApprove: "leave.approve",
  attendanceView: "attendance.view",
  attendanceCorrect: "attendance.correct",
  attendanceApprove: "attendance.approve",
  attendanceManage: "attendance.manage",
  payrollView: "payroll.view",
  payrollManage: "payroll.manage",
  payrollProcess: "payroll.process",
  payrollApprove: "payroll.approve",
  payrollSettings: "payroll.settings",
  recruitmentView: "recruitment.view",
  recruitmentManage: "recruitment.manage",
  recruitmentApprove: "recruitment.approve",
  performanceView: "performance.view",
  performanceManage: "performance.manage",
  performanceReview: "performance.review",
  learningView: "learning.view",
  learningManage: "learning.manage",
  expenseView: "expense.view",
  expenseSubmit: "expense.submit",
  expenseApprove: "expense.approve",
  expenseManage: "expense.manage",
  assetView: "asset.view",
  assetManage: "asset.manage",
  workforceView: "workforce.view",
  workforceManage: "workforce.manage",
  engagementView: "engagement.view",
  engagementManage: "engagement.manage",
  benefitsView: "benefits.view",
  benefitsManage: "benefits.manage",
  poshView: "posh.view",
  poshManage: "posh.manage",
  documentsView: "documents.view",
  documentsManage: "documents.manage",
  aiUse: "ai.use",
  notificationView: "notification.view",
  notificationManage: "notification.manage",
  serviceDeskView: "servicedesk.view",
  serviceDeskSubmit: "servicedesk.submit",
  serviceDeskManage: "servicedesk.manage",
  onboardingView: "onboarding.view",
  onboardingManage: "onboarding.manage",
  projectsView: "projects.view",
  projectsManage: "projects.manage",
  connectUse: "connect.use",
  accessManage: "auth.access.manage",
  auditView: "audit.view",
  reportsExport: "reports.export",
  // School Health permissions
  schoolDashboardView: "school.dashboard.view",
  schoolInstitutionsView: "school.institutions.view",
  schoolInstitutionsCreate: "school.institutions.create",
  schoolInstitutionsUpdate: "school.institutions.update",
  schoolInstitutionsArchive: "school.institutions.archive",
  schoolAcademicYearsView: "school.academic_years.view",
  schoolAcademicYearsManage: "school.academic_years.manage",
  schoolAcademicStructureView: "school.academic_structure.view",
  schoolAcademicStructureManage: "school.academic_structure.manage",
  schoolStudentsView: "school.students.view",
  schoolStudentsCreate: "school.students.create",
  schoolStudentsUpdate: "school.students.update",
  schoolStudentsArchive: "school.students.archive",
  schoolStudentsImport: "school.students.import",
  schoolHealthCampsView: "school.health_camps.view",
  schoolHealthCampsManage: "school.health_camps.manage",
  schoolAssessmentsView: "school.assessments.view",
  schoolAssessmentsManage: "school.assessments.manage",
  schoolHealthRecordsView: "school.health_records.view",
  schoolHealthRecordsManage: "school.health_records.manage",
  schoolOPCasesView: "school.op_cases.view",
  schoolOPCasesManage: "school.op_cases.manage",
  schoolComplaintsView: "school.complaints.view",
  schoolComplaintsManage: "school.complaints.manage",
  schoolMedicinesView: "school.medicines.view",
  schoolMedicinesManage: "school.medicines.manage",
  schoolStockView: "school.stock.view",
  schoolStockManage: "school.stock.manage",
  schoolReportsView: "school.reports.view",
  schoolReportsExport: "school.reports.export",
  schoolUsersManage: "school.users.manage",
  schoolRolesManage: "school.roles.manage",
  schoolPermissionsManage: "school.permissions.manage",
  schoolAuditView: "school.audit.view",
  schoolSettingsManage: "school.settings.manage",
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/**
 * UI visibility only. The Rust services enforce every permission again;
 * hiding a button is never the security boundary.
 */
export function hasPermission(permissions: readonly string[], permission: string): boolean {
  return permissions.includes(permission) || permissions.includes(PERMISSIONS.all);
}

export function hasAnyPermission(permissions: readonly string[], required: readonly string[]): boolean {
  return required.some((permission) => hasPermission(permissions, permission));
}

export function hasRole(roles: readonly string[], role: string): boolean {
  return roles.includes(role);
}
