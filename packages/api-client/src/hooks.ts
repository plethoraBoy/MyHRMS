import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, ApiError } from "./client";

export function useCompanies() {
  return useQuery({ queryKey: ["companies"], queryFn: () => api.companies() });
}

export function useDepartments(companyId?: string) {
  return useQuery({
    queryKey: ["departments", companyId ?? "all"],
    queryFn: () => api.departments(companyId),
  });
}

export function useEmployees(params: {
  page?: number;
  per_page?: number;
  status?: string;
  department_id?: string;
  search?: string;
}) {
  return useQuery({
    queryKey: ["employees", params],
    queryFn: () => api.employees(params),
    placeholderData: (previous) => previous,
  });
}

export function useWorkforceAnalytics(enabled = true) {
  return useQuery({
    queryKey: ["employees", "analytics"],
    queryFn: () => api.workforceAnalytics(),
    enabled,
    staleTime: 60_000,
  });
}

export function useLeaveTypes() {
  return useQuery({ queryKey: ["leave-types"], queryFn: () => api.leaveTypes() });
}

export function useLeaveApplications(params: { status?: string; page?: number; per_page?: number }) {
  return useQuery({
    queryKey: ["leave-applications", params],
    queryFn: () => api.leaveApplications(params),
    placeholderData: (previous) => previous,
  });
}

export function useHolidays(params: { year?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: ["holidays", params],
    queryFn: () => api.holidays(params),
    enabled,
  });
}

export function useLeaveBalances(params: { year?: number; employee_id?: string } = {}, enabled = true) {
  return useQuery({
    queryKey: ["leave-balances", params],
    queryFn: () => api.leaveBalances(params),
    enabled,
  });
}

export function useAuditLog(page = 1, perPage = 10, enabled = true) {
  return useQuery({
    queryKey: ["audit", page, perPage],
    queryFn: () => api.audit(page, perPage),
    enabled,
  });
}

export function useNotifications(params: { unread?: boolean; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["notifications", params],
    queryFn: () => api.notifications(params),
  });
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: ["notifications", "preferences"],
    queryFn: () => api.notificationPreferences(),
  });
}

export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: ["notifications", "unread-count"],
    queryFn: () => api.unreadNotificationCount(),
    refetchInterval: 60_000,
  });
}

export function useMfaStatus() {
  return useQuery({ queryKey: ["mfa-status"], queryFn: () => api.mfaStatus() });
}

export function useAttendanceToday() {
  return useQuery({
    queryKey: ["attendance", "today"],
    queryFn: () => api.attendanceToday(),
    // 422 = no employee record linked to this account: retrying cannot
    // change that, so surface it once instead of hammering the API.
    retry: (count, error) => !(error instanceof ApiError && error.status === 422) && count < 2,
  });
}

export function useAttendanceSummary(params: { month?: string; employee_id?: string } = {}, enabled = true) {
  return useQuery({
    queryKey: ["attendance", "summary", params],
    queryFn: () => api.attendanceSummary(params),
    enabled,
  });
}

export function useAttendancePolicy() {
  return useQuery({ queryKey: ["attendance", "policy"], queryFn: () => api.attendancePolicy() });
}

export function useAttendanceShifts(enabled = true) {
  return useQuery({ queryKey: ["attendance", "shifts"], queryFn: () => api.attendanceShifts(), enabled });
}

export function useCorrections(params: { status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["attendance", "corrections", params],
    queryFn: () => api.corrections(params),
  });
}

export function usePayrollRuns() {
  return useQuery({ queryKey: ["payroll", "runs"], queryFn: () => api.payrollRuns() });
}

export function usePayrollComponents(enabled = true) {
  return useQuery({
    queryKey: ["payroll", "components"],
    queryFn: () => api.payrollComponents(),
    enabled,
  });
}

export function usePayrollSalaries(enabled = true) {
  return useQuery({
    queryKey: ["payroll", "salaries"],
    queryFn: () => api.payrollSalaries(),
    enabled,
  });
}

export function usePayslips(params: { employee_id?: string; page?: number; per_page?: number } = {}, enabled = true) {
  return useQuery({
    queryKey: ["payroll", "payslips", params],
    queryFn: () => api.payslips(params),
    enabled,
  });
}

export function usePayrollRun(id: string | null) {
  return useQuery({
    queryKey: ["payroll", "run", id],
    queryFn: () => api.payrollRun(id as string),
    enabled: id !== null,
  });
}

export function usePayslip(id: string | null) {
  return useQuery({
    queryKey: ["payroll", "payslip", id],
    queryFn: () => api.payslip(id as string),
    enabled: id !== null,
  });
}

export function usePayrollStatutorySettings(enabled = true) {
  return useQuery({
    queryKey: ["payroll", "statutory-settings"],
    queryFn: () => api.payrollStatutorySettings(),
    enabled,
  });
}

export function useRecruitmentStages() {
  return useQuery({ queryKey: ["recruitment", "stages"], queryFn: () => api.recruitmentStages() });
}

export function useRequisitions(params: { status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["recruitment", "requisitions", params],
    queryFn: () => api.requisitions(params),
  });
}

export function useApplications(params: { requisition_id?: string; stage?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["recruitment", "applications", params],
    queryFn: () => api.applications(params),
    placeholderData: (previous) => previous,
  });
}

export function useCandidates() {
  return useQuery({ queryKey: ["recruitment", "candidates"], queryFn: () => api.candidates({ page: 1, per_page: 100 }) });
}

export function useInterviews(applicationId: string | null) {
  return useQuery({
    queryKey: ["recruitment", "interviews", applicationId],
    queryFn: () => api.interviews(applicationId as string),
    enabled: applicationId !== null,
  });
}

export function useOffers(applicationId: string | null) {
  return useQuery({
    queryKey: ["recruitment", "offers", applicationId],
    queryFn: () => api.offers(applicationId as string),
    enabled: applicationId !== null,
  });
}

export function usePerformanceCycles() {
  return useQuery({ queryKey: ["performance", "cycles"], queryFn: () => api.performanceCycles() });
}

export function usePerformanceMe() {
  return useQuery({
    queryKey: ["performance", "me"],
    queryFn: () => api.performanceMe(),
    // 422 = no employee record linked to this account (pure admins);
    // the value is undefined in that case, so never retry it.
    retry: (count, error) => !(error instanceof ApiError && error.status === 422) && count < 2,
  });
}

export function useGoals(params: { cycle_id?: string; employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["performance", "goals", params], queryFn: () => api.goals(params) });
}

export function useReviews(params: { cycle_id?: string; status?: string; employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["performance", "reviews", params], queryFn: () => api.reviews(params) });
}

export function useCompetencies() {
  return useQuery({ queryKey: ["performance", "competencies"], queryFn: () => api.competencies() });
}

export function useReviewFeedback(reviewId: string | null) {
  return useQuery({
    queryKey: ["performance", "feedback", reviewId],
    queryFn: () => api.reviewFeedback(reviewId as string),
    enabled: reviewId !== null,
  });
}

export function useLearningCourses() {
  return useQuery({ queryKey: ["learning", "courses"], queryFn: () => api.learningCourses() });
}

export function useLearningSessions(courseId?: string) {
  return useQuery({
    queryKey: ["learning", "sessions", courseId ?? "all"],
    queryFn: () => api.learningSessions(courseId),
  });
}

export function useLearningEnrollments(params: { employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["learning", "enrollments", params],
    queryFn: () => api.learningEnrollments(params),
  });
}

export function useLearningCertifications(params: { employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["learning", "certifications", params],
    queryFn: () => api.learningCertifications(params),
  });
}

export function useExpenseCategories() {
  return useQuery({ queryKey: ["expenses", "categories"], queryFn: () => api.expenseCategories() });
}

export function useExpenseClaims(params: { status?: string; employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["expenses", "claims", params],
    queryFn: () => api.expenseClaims(params),
  });
}

export function useExpenseClaim(id: string | null) {
  return useQuery({
    queryKey: ["expenses", "claim", id],
    queryFn: () => api.expenseClaim(id as string),
    enabled: id !== null,
  });
}

export function useServiceDeskCategories() {
  return useQuery({ queryKey: ["servicedesk", "categories"], queryFn: () => api.serviceDeskCategories() });
}

export function useServiceDeskTickets(params: { status?: string; priority?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["servicedesk", "tickets", params],
    queryFn: () => api.serviceDeskTickets(params),
  });
}

export function useServiceDeskTicket(id: string | null) {
  return useQuery({
    queryKey: ["servicedesk", "ticket", id],
    queryFn: () => api.serviceDeskTicket(id as string),
    enabled: id !== null,
  });
}

export function useOnboardingTemplates() {
  return useQuery({ queryKey: ["onboarding", "templates"], queryFn: () => api.onboardingTemplates() });
}

export function useOnboardingCases(params: { kind?: string; status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["onboarding", "cases", params],
    queryFn: () => api.onboardingCases(params),
  });
}

export function useOnboardingCase(id: string | null) {
  return useQuery({
    queryKey: ["onboarding", "case", id],
    queryFn: () => api.onboardingCase(id as string),
    enabled: id !== null,
  });
}

export function useAccessUsers(
  params: { page?: number; per_page?: number; search?: string } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ["access", "users", params],
    queryFn: () => api.accessUsers(params),
    enabled,
  });
}

export function useAccessRoles(
  params: { page?: number; per_page?: number; search?: string } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ["access", "roles", params],
    queryFn: () => api.accessRoles(params),
    enabled,
  });
}

export function useAccessPermissions(enabled = true) {
  return useQuery({ queryKey: ["access", "permissions"], queryFn: () => api.accessPermissions(), enabled });
}

export function usePlatformOrganizations(
  paramsOrEnabled:
    | boolean
    | { status?: string; plan?: string; db_status?: string; search?: string; page?: number; per_page?: number } = {},
  enabledArg = true,
  // Opt-in: only live ops screens should poll; dropdowns and the sidebar
  // switcher share this hook and must not refetch every 5 seconds.
  refetchInterval?: number,
) {
  const params = typeof paramsOrEnabled === "boolean" ? {} : paramsOrEnabled;
  const enabled = typeof paramsOrEnabled === "boolean" ? paramsOrEnabled : enabledArg;
  return useQuery({
    queryKey: ["platform", "organizations", params],
    queryFn: () => api.platformOrganizations(params),
    enabled,
    refetchInterval,
  });
}

export function usePlatformOrganizationHealth(id: string | null) {
  return useQuery({
    queryKey: ["platform", "organizations", id, "health"],
    queryFn: () => api.platformOrganizationHealth(id as string),
    enabled: id !== null,
  });
}

export function usePlatformOrganization(id: string | null) {
  return useQuery({
    queryKey: ["platform", "organizations", id],
    queryFn: () => api.platformOrganization(id as string),
    enabled: id !== null,
  });
}

export function usePlatformProvisioningJobs(enabled = true) {
  return useQuery({
    queryKey: ["platform", "provisioning-jobs"],
    queryFn: () => api.platformProvisioningJobs(),
    enabled,
    refetchInterval: 15000,
  });
}

export function usePlatformMigrationRuns(enabled = true) {
  return useQuery({
    queryKey: ["platform", "migration-runs"],
    queryFn: () => api.platformMigrationRuns(),
    enabled,
  });
}

export function usePlatformDatabaseServers(enabled = true) {
  return useQuery({
    queryKey: ["platform", "database-servers"],
    queryFn: () => api.platformDatabaseServers(),
    enabled,
  });
}

export function usePlatformAuditLogs(
  params: { actor_id?: string; action?: string; target_id?: string; from?: string; to?: string; page?: number; per_page?: number } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ["platform", "audit-logs", params],
    queryFn: () => api.platformAuditLogs(params),
    enabled,
  });
}

export function usePlatformSubscriptions(enabled = true) {
  return useQuery({
    queryKey: ["platform", "subscriptions"],
    queryFn: () => api.platformSubscriptions(),
    enabled,
  });
}

export function usePlatformInvoices(enabled = true) {
  return useQuery({
    queryKey: ["platform", "invoices"],
    queryFn: () => api.platformInvoices(),
    enabled,
  });
}

export function usePlatformInvoice(id: string | null) {
  return useQuery({
    queryKey: ["platform", "invoice", id],
    queryFn: () => api.platformInvoice(id as string),
    enabled: id !== null,
  });
}

export function usePlatformModules(enabled = true) {
  return useQuery({
    queryKey: ["platform", "modules"],
    queryFn: () => api.platformModules(),
    enabled,
  });
}

export function usePlatformModuleAssignments(enabled = true) {
  return useQuery({
    queryKey: ["platform", "module-assignments"],
    queryFn: () => api.platformModuleAssignments(),
    enabled,
  });
}

export function useSupportTickets(enabled = true) {
  return useQuery({
    queryKey: ["platform", "support-tickets"],
    queryFn: () => api.platformSupportTickets(),
    enabled,
  });
}

export function useSupportTicketComments(id: string | null) {
  return useQuery({
    queryKey: ["platform", "support-comments", id],
    queryFn: () => api.supportTicketComments(id as string),
    enabled: id !== null,
  });
}

export function useSupportTicket(id: string | null) {
  return useQuery({
    queryKey: ["platform", "support-ticket", id],
    queryFn: () => api.supportTicket(id as string),
    enabled: id !== null,
  });
}

export function usePlatformAnnouncements(enabled = true) {
  return useQuery({
    queryKey: ["platform", "announcements"],
    queryFn: () => api.platformAnnouncements(),
    enabled,
  });
}

export function useLocations(enabled = true) {
  return useQuery({
    queryKey: ["organization", "locations"],
    queryFn: () => api.locations(),
    enabled,
  });
}

export function useDesignations(enabled = true) {
  return useQuery({
    queryKey: ["organization", "designations"],
    queryFn: () => api.designations(),
    enabled,
  });
}

export function useGlobalSearch(q: string) {
  return useQuery({
    queryKey: ["organization", "search", q],
    queryFn: () => api.globalSearch(q),
    enabled: q.trim().length >= 2,
  });
}

export function useTenantAnnouncements(enabled = true) {
  return useQuery({
    queryKey: ["tenant", "announcements"],
    queryFn: () => api.tenantAnnouncements(),
    enabled,
  });
}

export function useApprovalInbox(enabled = true) {
  return useQuery({
    queryKey: ["approvals", "inbox"],
    queryFn: () => api.approvalInbox(),
    enabled,
  });
}

export function useProjects(enabled = true) {
  return useQuery({
    queryKey: ["projects"],
    queryFn: () => api.projects(),
    enabled,
  });
}

export function useProjectTasks(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["projects", projectId, "tasks"],
    queryFn: () => api.projectTasks(projectId ?? ""),
    enabled: enabled && Boolean(projectId),
  });
}

export function useProjectMembers(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["projects", projectId, "members"],
    queryFn: () => api.projectMembers(projectId ?? ""),
    enabled: enabled && Boolean(projectId),
  });
}

export function useProjectMilestones(projectId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["projects", projectId, "milestones"],
    queryFn: () => api.projectMilestones(projectId ?? ""),
    enabled: enabled && Boolean(projectId),
  });
}

export function useSessions(enabled = true) {
  return useQuery({ queryKey: ["auth", "sessions"], queryFn: () => api.sessions(), enabled });
}

export function usePlatformDashboardStats(enabled = true) {
  return useQuery({
    queryKey: ["platform", "dashboard-stats"],
    queryFn: () => api.platformDashboardStats(),
    enabled,
    refetchInterval: 60_000,
  });
}

export function usePlatformIncidents(enabled = true) {
  return useQuery({
    queryKey: ["platform", "incidents"],
    queryFn: () => api.platformIncidents(),
    enabled,
  });
}

export function usePlatformServiceHealth(enabled = true) {
  return useQuery({
    queryKey: ["platform", "service-health"],
    queryFn: () => api.platformServiceHealth(),
    enabled,
    refetchInterval: 15000,
  });
}

export function usePlatformSettings(enabled = true) {
  return useQuery({
    queryKey: ["platform", "settings"],
    queryFn: () => api.platformSettings(),
    enabled,
  });
}

export function useSupportAccessGrants(enabled = true) {
  return useQuery({
    queryKey: ["platform", "support-access-grants"],
    queryFn: () => api.platformSupportAccessGrants(),
    enabled,
  });
}

export function useAssets(params: { status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["assets", params], queryFn: () => api.assets(params) });
}

export function useWorkforcePositions(params: { company_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["workforce", "positions", params], queryFn: () => api.workforcePositions(params) });
}

export function useContractors(params: { company_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["workforce", "contractors", params], queryFn: () => api.contractors(params) });
}

export function useRecognitions(params: { page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["engagement", "recognitions", params], queryFn: () => api.recognitions(params) });
}

export function useEngagementSurveys(enabled = true) {
  return useQuery({ queryKey: ["engagement", "surveys"], queryFn: () => api.engagementSurveys(), enabled });
}

export function useEmployeeSkills(employeeId: string | null) {
  return useQuery({
    queryKey: ["performance", "skills", employeeId],
    queryFn: () => api.employeeSkills(employeeId as string),
    enabled: employeeId !== null,
  });
}

export function useSuccessionPlans() {
  return useQuery({ queryKey: ["performance", "succession"], queryFn: () => api.successionPlans() });
}

export function useBenefitPlans() {
  return useQuery({ queryKey: ["benefits", "plans"], queryFn: () => api.benefitPlans() });
}

export function useBenefitEnrollments(params: { employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["benefits", "enrollments", params], queryFn: () => api.benefitEnrollments(params) });
}

export function usePoshCases(params: { status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["posh", "cases", params], queryFn: () => api.poshCases(params) });
}

export function useDocuments(params: { category?: string; search?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["documents", params], queryFn: () => api.documents(params) });
}

export function useTravelRequests(params: { status?: string; page?: number; per_page?: number } = {}) {
  return useQuery({ queryKey: ["expenses", "travel", params], queryFn: () => api.travelRequests(params) });
}

export function useLeaveDelegations() {
  return useQuery({ queryKey: ["leave", "delegations"], queryFn: () => api.leaveDelegations() });
}

export function useComplianceCalendar(enabled = true) {
  return useQuery({
    queryKey: ["learning", "compliance"],
    queryFn: () => api.complianceCalendar(),
    enabled,
  });
}

export function useDynamicForms() {
  return useQuery({ queryKey: ["forms"], queryFn: () => api.dynamicForms() });
}

export function useSavedReports(enabled = true) {
  return useQuery({ queryKey: ["reports", "saved"], queryFn: () => api.savedReports(), enabled });
}

export function useDashboards(enabled = true) {
  return useQuery({ queryKey: ["reports", "dashboards"], queryFn: () => api.dashboards(), enabled });
}

export function useWorkflows() {
  return useQuery({ queryKey: ["workflows"], queryFn: () => api.workflows() });
}

export function useWorkflowInstances() {
  return useQuery({ queryKey: ["workflows", "instances"], queryFn: () => api.workflowInstances() });
}

export function useDocumentTemplates(enabled = true) {
  return useQuery({
    queryKey: ["documents", "templates"],
    queryFn: () => api.documentTemplates(),
    enabled,
  });
}

export function useTenantSettings(enabled = true) {
  return useQuery({
    queryKey: ["tenant", "settings"],
    queryFn: () => api.tenantSettings(),
    enabled,
  });
}

export function useUpdateTenantSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: Record<string, string>) => api.updateTenantSettings(values),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tenant", "settings"] }),
  });
}

export function useCustomFieldDefinitions(enabled = true) {
  return useQuery({
    queryKey: ["employees", "custom-field-definitions"],
    queryFn: () => api.customFieldDefinitions(),
    enabled,
  });
}

export function useTenantModules(enabled = true) {
  return useQuery({
    queryKey: ["tenant", "modules"],
    queryFn: () => api.tenantModules(),
    enabled,
  });
}

export function useAiSettings(enabled = true) {
  return useQuery({
    queryKey: ["ai", "settings"],
    queryFn: () => api.aiSettings(),
    enabled,
  });
}

export function useNotificationTemplates(enabled = true) {
  return useQuery({
    queryKey: ["notifications", "templates"],
    queryFn: () => api.notificationTemplates(),
    enabled,
  });
}

/* ========================================================================
   School Health hooks (My Work)
   ======================================================================== */

// Institutions
export function useSchools(params: {
  page?: number; per_page?: number; status?: string; search?: string;
} = {}, enabled = true) {
  return useQuery({
    queryKey: ["schools", params],
    queryFn: () => api.schools(params),
    placeholderData: (previous) => previous,
    enabled,
  });
}
export function useSchool(id: string | null) {
  return useQuery({
    queryKey: ["school", id],
    queryFn: () => api.school(id as string),
    enabled: id !== null,
  });
}

// Academic years
export function useAcademicYears(params: {
  page?: number; per_page?: number; institution_id?: string; status?: string;
} = {}) {
  return useQuery({
    queryKey: ["academic-years", params],
    queryFn: () => api.academicYears(params),
    placeholderData: (previous) => previous,
  });
}
export function useAcademicYear(id: string | null) {
  return useQuery({
    queryKey: ["academic-year", id],
    queryFn: () => api.academicYear(id as string),
    enabled: id !== null,
  });
}

// Classes
export function useClasses(params: {
  page?: number; per_page?: number; institution_id?: string;
} = {}) {
  return useQuery({
    queryKey: ["classes", params],
    queryFn: () => api.classes(params),
    placeholderData: (previous) => previous,
  });
}

// Sections
export function useSections(params: {
  page?: number; per_page?: number; class_id?: string;
} = {}) {
  return useQuery({
    queryKey: ["sections", params],
    queryFn: () => api.sections(params),
    placeholderData: (previous) => previous,
  });
}

// Students
export function useStudents(params: {
  page?: number; per_page?: number; status?: string; institution_id?: string; class_id?: string; section_id?: string; academic_year_id?: string; gender?: string; search?: string;
} = {}, enabled = true) {
  return useQuery({
    queryKey: ["students", params],
    queryFn: () => api.students(params),
    placeholderData: (previous) => previous,
    enabled,
  });
}
export function useStudent(id: string | null) {
  return useQuery({
    queryKey: ["student", id],
    queryFn: () => api.student(id as string),
    enabled: id !== null,
  });
}
export function useStudentEnrollments(studentId: string | null) {
  return useQuery({
    queryKey: ["student-enrollments", studentId],
    queryFn: () => api.studentEnrollments(studentId as string),
    enabled: studentId !== null,
  });
}
export function useStudentGuardians(studentId: string | null) {
  return useQuery({
    queryKey: ["student-guardians", studentId],
    queryFn: () => api.studentGuardians(studentId as string),
    enabled: studentId !== null,
  });
}

// Student imports
export function useStudentImports() {
  return useQuery({
    queryKey: ["student-imports"],
    queryFn: () => api.studentImports(),
  });
}
export function useStudentImport(id: string | null) {
  return useQuery({
    queryKey: ["student-import", id],
    queryFn: () => api.studentImport(id as string),
    enabled: id !== null,
  });
}
export function useStudentImportErrors(id: string | null) {
  return useQuery({
    queryKey: ["student-import-errors", id],
    queryFn: () => api.studentImportErrors(id as string),
    enabled: id !== null,
  });
}

// Health camps
export function useHealthCamps(params: {
  page?: number; per_page?: number; status?: string; institution_id?: string;
} = {}, enabled = true) {
  return useQuery({
    queryKey: ["health-camps", params],
    queryFn: () => api.healthCamps(params),
    placeholderData: (previous) => previous,
    enabled,
  });
}
export function useHealthCamp(id: string | null) {
  return useQuery({
    queryKey: ["health-camp", id],
    queryFn: () => api.healthCamp(id as string),
    enabled: id !== null,
  });
}

// Health assessments
export function useHealthAssessments(
  params: { page?: number; per_page?: number; status?: string; student_id_ref?: string; institution_id?: string; academic_year_id?: string; from?: string; to?: string } = {},
) {
  return useQuery({
    queryKey: ["health-assessments", params],
    queryFn: () => api.healthAssessments(params),
  });
}
export function useHealthAssessment(id: string | null) {
  return useQuery({
    queryKey: ["health-assessment", id],
    queryFn: () => api.healthAssessment(id as string),
    enabled: id !== null,
  });
}
export function useStudentAssessments(studentId: string | null) {
  return useQuery({
    queryKey: ["student-assessments", studentId],
    queryFn: () => api.studentAssessments(studentId as string),
    enabled: studentId !== null,
  });
}
export function useStudentHealthRecord(studentId: string | null) {
  return useQuery({
    queryKey: ["student-health-record", studentId],
    queryFn: () => api.studentHealthRecord(studentId as string),
    enabled: studentId !== null,
  });
}

// OP cases
export function useOPCases(
  params: { page?: number; per_page?: number; status?: string; institution_id?: string; complaint_id?: string; from?: string; to?: string; search?: string } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ["op-cases", params],
    queryFn: () => api.opCases(params),
    enabled,
  });
}
export function useOPCase(id: string | null) {
  return useQuery({
    queryKey: ["op-case", id],
    queryFn: () => api.opCase(id as string),
    enabled: id !== null,
  });
}

// Complaints
export function useComplaints(
  params: { page?: number; per_page?: number; search?: string } = {},
  enabled = true,
) {
  return useQuery({
    queryKey: ["complaints", params],
    queryFn: () => api.complaints(params),
    enabled,
  });
}

// Followups
export function useHealthFollowups() {
  return useQuery({
    queryKey: ["health-followups"],
    queryFn: () => api.healthFollowups(),
  });
}

// Medicines
export function useMedicines(
  params: { page?: number; per_page?: number; search?: string } = {},
) {
  return useQuery({
    queryKey: ["medicines", params],
    queryFn: () => api.medicines(params),
  });
}
export function useMedicine(id: string | null) {
  return useQuery({
    queryKey: ["medicine", id],
    queryFn: () => api.medicine(id as string),
    enabled: id !== null,
  });
}
export function useMedicineCategories() {
  return useQuery({
    queryKey: ["medicine-categories"],
    queryFn: () => api.medicineCategories(),
  });
}
export function useMedicineBatches(medicineId: string | null) {
  return useQuery({
    queryKey: ["medicine-batches", medicineId],
    queryFn: () => api.medicineBatches(medicineId as string),
    enabled: medicineId !== null,
  });
}

// Inventory locations
export function useInventoryLocations() {
  return useQuery({
    queryKey: ["inventory-locations"],
    queryFn: () => api.inventoryLocations(),
  });
}

// Stock
export function useStockBalances(
  params: { page?: number; per_page?: number; medicine_id?: string; location_id?: string } = {},
) {
  return useQuery({
    queryKey: ["stock-balances", params],
    queryFn: () => api.stockBalances(params),
  });
}
export function useStockTransactions(
  params: { page?: number; per_page?: number; medicine_id?: string } = {},
) {
  return useQuery({
    queryKey: ["stock-transactions", params],
    queryFn: () => api.stockTransactions(params),
  });
}
export function useLowStock(enabled = true) {
  return useQuery({
    queryKey: ["low-stock"],
    queryFn: () => api.lowStock(),
    enabled,
  });
}
export function useExpiryAlerts() {
  return useQuery({
    queryKey: ["expiry-alerts"],
    queryFn: () => api.expiryAlerts(),
  });
}

// Reports
export function useSchoolDashboard() {
  return useQuery({
    queryKey: ["school-dashboard"],
    queryFn: () => api.schoolDashboard(),
  });
}
export function useReportInstitutionTypes(params: {
  from?: string; to?: string; institution_id?: string; academic_year_id?: string; class_id?: string; status?: string;
} = {}, enabled = true) {
  return useQuery({
    queryKey: ["report-institution-types", params],
    queryFn: () => api.reportInstitutionTypes(params),
    enabled,
  });
}
export function useReportHealthRoom(params: { from?: string; to?: string } = {}, enabled = true) {
  return useQuery({
    queryKey: ["report-health-room", params],
    queryFn: () => api.reportHealthRoom(params),
    enabled,
  });
}
export function useReportHealthCamps(params: {
  from?: string; to?: string; institution_id?: string; academic_year_id?: string; class_id?: string; status?: string;
} = {}, enabled = true) {
  return useQuery({
    queryKey: ["report-health-camps", params],
    queryFn: () => api.reportHealthCamps(params),
    enabled,
  });
}
export function useReportMedicines(params: { from?: string; to?: string } = {}, enabled = true) {
  return useQuery({
    queryKey: ["report-medicines", params],
    queryFn: () => api.reportMedicines(params),
    enabled,
  });
}
export function useReportExports() {
  return useQuery({
    queryKey: ["report-exports"],
    queryFn: () => api.reportExports(),
  });
}
