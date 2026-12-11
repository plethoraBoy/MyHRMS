import type {
  AccessPermissionRow,
  AccessRoleRow,
  AccessUserRow,
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceSummary,
  AuditEntry,
  Company,
  Department,
  Employee,
  EmployeeSalaryRow,
  ExpenseCategoryRow,
  ExpenseClaimRow,
  ExpenseItemRow,
  ServiceDeskCategoryRow,
  ServiceDeskTicketRow,
  ServiceDeskCommentRow,
  OnboardingCaseDetail,
  OnboardingCaseRow,
  OnboardingTaskRow,
  OnboardingTemplateRow,
  GoalRow,
  InterviewRow,
  LearningCertificationRow,
  LearningCourseRow,
  LearningEnrollmentRow,
  LearningSessionRow,
  LeaveApplication,
  LeaveBalance,
  LeaveType,
  NotificationItem,
  OfferRow,
  Page,
  PayrollRunRow,
  AnnouncementRow,
  DatabaseServerRow,
  InvoiceRow,
  MigrationRunRow,
  ProductModuleRow,
  PlatformAuditRow,
  PlatformOrganization,
  PlatformSettingRow,
  ProvisioningJobRow,
  ServiceHealthRow,
  SessionRow,
  SubscriptionRow,
  SupportAccessGrantRow,
  SupportCommentRow,
  SupportTicketRow,
  TenantModuleAssignmentRow,
  PayslipRow,
  PerformanceCycleRow,
  RequisitionRow,
  ReviewFeedbackRow,
  ReviewRow,
  CompetencyRow,
  SalaryComponentRow,
  SessionUser,
  StageRow,
  ApplicationRow,
  CandidateRow,
  WorkforceAnalyticsResponse,
} from "@workspace/shared/types";

export interface ApiClientConfig {
  baseUrl: string;
  /** Returns the current bearer token, or null when signed out. */
  getToken: () => string | null;
  /** Called on 401 so the host app can clear its session. */
  onUnauthorized?: () => void;
  /**
   * Called once on 401 to obtain a fresh access token (refresh-token rotation).
   * Return null when the session cannot be renewed.
   */
  onRefresh?: () => Promise<string | null>;
}

let config: ApiClientConfig = { baseUrl: "", getToken: () => null };

/**
 * The client never imports the host app's store. The app injects token access
 * at startup, keeping this package reusable across apps and testable in isolation.
 */
export function configureApiClient(next: ApiClientConfig): void {
  config = next;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  /** Set on the refresh call itself so a 401 cannot trigger another refresh. */
  skipRefresh?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = config.getToken();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (options.idempotencyKey) headers["idempotency-key"] = options.idempotencyKey;

  const response = await fetch(`${config.baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (response.status === 204) return undefined as T;

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code = payload?.error?.code ?? "HTTP_ERROR";
    const message = payload?.error?.message ?? `Request failed (${response.status})`;
    if (response.status === 401 && token) {
      if (!options.skipRefresh && config.onRefresh) {
        const renewed = await config.onRefresh();
        if (renewed) return request<T>(path, { ...options, skipRefresh: true });
      }
      config.onUnauthorized?.();
    }
    throw new ApiError(response.status, code, message);
  }
  return payload as T;
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: string;
  tenant_id: string;
  tenant_slug: string;
  email: string;
  full_name: string;
  roles: string[];
  permissions: string[];
}

export const api = {
  login: (body: { tenant_slug: string; email: string; password: string; totp_code?: string }) =>
    request<{ data: LoginResponse }>("/api/v1/auth/login", { method: "POST", body }),

  refresh: (refresh_token: string) =>
    request<{ data: LoginResponse }>("/api/v1/auth/refresh", {
      method: "POST",
      body: { refresh_token },
      skipRefresh: true,
    }),

  me: () => request<{ data: SessionUser }>("/api/v1/auth/me"),

  logout: () => request<void>("/api/v1/auth/logout", { method: "POST" }),

  sessions: () => request<{ data: SessionRow[] }>("/api/v1/auth/sessions"),

  revokeSession: (id: string) =>
    request<void>(`/api/v1/auth/sessions/${id}`, { method: "DELETE" }),

  mfaStatus: () => request<{ data: { enabled: boolean } }>("/api/v1/auth/mfa/status"),

  enrollMfa: () =>
    request<{ data: { secret: string; otpauth_url: string; recovery_codes: string[] } }>(
      "/api/v1/auth/mfa/enroll",
      { method: "POST" },
    ),

  activateMfa: (code: string) =>
    request<void>("/api/v1/auth/mfa/activate", { method: "POST", body: { code } }),

  disableMfa: (password: string) =>
    request<void>("/api/v1/auth/mfa/disable", { method: "POST", body: { password } }),

  audit: (page = 1, perPage = 25) =>
    request<Page<Array<[string, string, string, string]>>>(
      `/api/v1/auth/audit${query({ page, per_page: perPage })}`,
    ),

  companies: () =>
    request<{ data: Company[] }>(`/api/v1/organization/companies${query({ page: 1, per_page: 100 })}`),

  createCompany: (body: { name: string; country_code: string }) =>
    request<{ data: Company }>("/api/v1/organization/companies", { method: "POST", body }),

  departments: (companyId?: string) =>
    request<{ data: Department[] }>(
      `/api/v1/organization/departments${query({ company_id: companyId, page: 1, per_page: 100 })}`,
    ),

  createDepartment: (body: { company_id: string; name: string; code: string; parent_id?: string }) =>
    request<{ data: Department }>("/api/v1/organization/departments", { method: "POST", body }),

  employees: (params: {
    page?: number;
    per_page?: number;
    status?: string;
    department_id?: string;
    search?: string;
  }) => request<{ data: Employee[] }>(`/api/v1/employees${query({ ...params })}`),

  employee: (id: string) => request<{ data: Employee }>(`/api/v1/employees/${id}`),

  workforceAnalytics: () =>
    request<{ data: WorkforceAnalyticsResponse }>("/api/v1/employees/analytics"),

  createEmployee: (body: {
    employee_number: string;
    first_name: string;
    middle_name?: string;
    last_name: string;
    date_of_birth?: string;
    joining_date: string;
    designation: string;
    company_id: string;
    department_id?: string;
    manager_id?: string;
    account_email?: string;
    account_password?: string;
    account_roles?: string[];
  }) => request<{ data: Employee }>("/api/v1/employees", { method: "POST", body }),

  updateEmployeeStatus: (id: string, body: { status: string; reason?: string }) =>
    request<{ data: Employee }>(`/api/v1/employees/${id}/status`, { method: "PATCH", body }),

  leaveTypes: () => request<{ data: LeaveType[] }>("/api/v1/leave/types"),

  leaveBalances: (params: { year?: number; employee_id?: string } = {}) =>
    request<{ data: LeaveBalance[] }>(`/api/v1/leave/balances${query(params)}`),

  leaveApplications: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LeaveApplication[] }>(`/api/v1/leave/applications${query(params)}`),

  applyLeave: (
    body: { leave_type_id: string; start_date: string; end_date: string; reason: string },
    idempotencyKey: string,
  ) =>
    request<{ data: { id: string; status: string; days: string } }>("/api/v1/leave/applications", {
      method: "POST",
      body,
      idempotencyKey,
    }),

  decideLeave: (
    id: string,
    body: { decision: "approve" | "reject"; comment?: string },
    idempotencyKey: string,
  ) =>
    request<{ data: { id: string; status: string } }>(
      `/api/v1/leave/applications/${id}/decision`,
      { method: "POST", body, idempotencyKey },
    ),

  notifications: (params: { unread?: boolean; page?: number; per_page?: number } = {}) =>
    request<{ data: NotificationItem[] }>(`/api/v1/notifications${query({ ...params })}`),

  unreadNotificationCount: () =>
    request<{ data: number }>("/api/v1/notifications/unread-count"),

  markNotificationRead: (id: string) =>
    request<void>(`/api/v1/notifications/${id}/read`, { method: "POST" }),

  markAllNotificationsRead: () =>
    request<void>("/api/v1/notifications/read-all", { method: "POST" }),

  attendanceToday: () => request<{ data: AttendanceRecord | null }>("/api/v1/attendance/today"),

  checkIn: () =>
    request<{ data: AttendanceRecord }>("/api/v1/attendance/check-in", { method: "POST" }),

  checkOut: () =>
    request<{ data: AttendanceRecord }>("/api/v1/attendance/check-out", { method: "POST" }),

  attendanceSummary: (params: { month?: string; employee_id?: string } = {}) =>
    request<{ data: AttendanceSummary }>(`/api/v1/attendance/summary${query(params)}`),

  attendanceRecords: (params: {
    from?: string;
    to?: string;
    employee_id?: string;
    page?: number;
    per_page?: number;
  } = {}) => request<{ data: AttendanceRecord[] }>(`/api/v1/attendance${query(params)}`),

  attendancePolicy: () =>
    request<{ data: { shift_start: string; shift_end: string; grace_minutes: number; half_day_minutes: number } }>(
      "/api/v1/attendance/policy",
    ),

  corrections: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: AttendanceCorrection[] }>(`/api/v1/attendance/corrections${query(params)}`),

  createCorrection: (
    attendanceId: string,
    body: { requested_in?: string; requested_out?: string; reason: string },
  ) =>
    request<{ data: AttendanceCorrection }>(
      `/api/v1/attendance/${attendanceId}/corrections`,
      { method: "POST", body },
    ),

  decideCorrection: (id: string, body: { decision: "approve" | "reject"; note?: string }) =>
    request<{ data: { id: string; status: string } }>(
      `/api/v1/attendance/corrections/${id}/decision`,
      { method: "POST", body },
    ),

  payrollComponents: () =>
    request<{ data: SalaryComponentRow[] }>("/api/v1/payroll/components"),

  createPayrollComponent: (body: {
    code: string;
    name: string;
    kind: "earning" | "deduction";
    calc_type: "fixed" | "percent_of_basic";
    amount?: string;
    percent?: string;
  }) => request<{ data: SalaryComponentRow }>("/api/v1/payroll/components", { method: "POST", body }),

  payrollSalaries: (employeeId?: string) =>
    request<{ data: EmployeeSalaryRow[] }>(
      `/api/v1/payroll/salaries${query({ employee_id: employeeId, page: 1, per_page: 100 })}`,
    ),

  createPayrollSalary: (body: {
    employee_id: string;
    basic_amount: string;
    currency?: string;
    effective_from: string;
  }) => request<{ data: EmployeeSalaryRow }>("/api/v1/payroll/salaries", { method: "POST", body }),

  payrollRuns: () =>
    request<{ data: PayrollRunRow[] }>(`/api/v1/payroll/runs${query({ page: 1, per_page: 24 })}`),

  createPayrollRun: (body: { year: number; month: number }) =>
    request<{ data: PayrollRunRow }>("/api/v1/payroll/runs", { method: "POST", body }),

  payrollRun: (id: string) =>
    request<{ data: { run: PayrollRunRow; payslips: PayslipRow[] } }>(`/api/v1/payroll/runs/${id}`),

  processPayrollRun: (id: string) =>
    request<{ data: { run_id: string; employees: number; totals: { earnings: string; deductions: string; net: string } } }>(
      `/api/v1/payroll/runs/${id}/process`,
      { method: "POST" },
    ),

  approvePayrollRun: (id: string) =>
    request<void>(`/api/v1/payroll/runs/${id}/approve`, { method: "POST" }),

  finalizePayrollRun: (id: string) =>
    request<void>(`/api/v1/payroll/runs/${id}/finalize`, { method: "POST" }),

  payslips: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: PayslipRow[] }>(`/api/v1/payroll/payslips${query(params)}`),

  payslip: (id: string) =>
    request<{ data: { payslip: PayslipRow; items: Array<[string, string, string, string]> } }>(
      `/api/v1/payroll/payslips/${id}`,
    ),

  recruitmentStages: () =>
    request<{ data: StageRow[] }>("/api/v1/recruitment/stages"),

  requisitions: (params: { status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: RequisitionRow[] }>(`/api/v1/recruitment/requisitions${query(params)}`),

  createRequisition: (body: {
    company_id: string;
    department_id?: string;
    title: string;
    description?: string;
    employment_type?: string;
    openings?: number;
  }) => request<{ data: RequisitionRow }>("/api/v1/recruitment/requisitions", { method: "POST", body }),

  setRequisitionStatus: (id: string, status: string) =>
    request<{ data: RequisitionRow }>(`/api/v1/recruitment/requisitions/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  candidates: (params: { page?: number; per_page?: number } = {}) =>
    request<{ data: CandidateRow[] }>(`/api/v1/recruitment/candidates${query(params)}`),

  createCandidate: (body: { first_name: string; last_name: string; email: string; phone?: string; source?: string }) =>
    request<{ data: CandidateRow }>("/api/v1/recruitment/candidates", { method: "POST", body }),

  applications: (params: { requisition_id?: string; stage?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ApplicationRow[] }>(`/api/v1/recruitment/applications${query(params)}`),

  createApplication: (body: { requisition_id: string; candidate_id: string }) =>
    request<{ data: ApplicationRow }>("/api/v1/recruitment/applications", { method: "POST", body }),

  moveApplicationStage: (id: string, stage: string) =>
    request<{ data: ApplicationRow }>(`/api/v1/recruitment/applications/${id}/stage`, {
      method: "POST",
      body: { stage },
    }),

  interviews: (applicationId: string) =>
    request<{ data: InterviewRow[] }>(`/api/v1/recruitment/applications/${applicationId}/interviews`),

  scheduleInterview: (
    applicationId: string,
    body: { scheduled_at: string; mode?: string },
  ) =>
    request<{ data: InterviewRow }>(`/api/v1/recruitment/applications/${applicationId}/interviews`, {
      method: "POST",
      body,
    }),

  interviewFeedback: (id: string, body: { feedback: string; rating: number; outcome: string }) =>
    request<{ data: InterviewRow }>(`/api/v1/recruitment/interviews/${id}/feedback`, {
      method: "POST",
      body,
    }),

  offers: (applicationId: string) =>
    request<{ data: OfferRow[] }>(`/api/v1/recruitment/applications/${applicationId}/offers`),

  createOffer: (applicationId: string, body: { position_title: string; salary_amount: string; currency?: string }) =>
    request<{ data: OfferRow }>(`/api/v1/recruitment/applications/${applicationId}/offers`, {
      method: "POST",
      body,
    }),

  offerStatus: (id: string, status: string) =>
    request<{ data: OfferRow }>(`/api/v1/recruitment/offers/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  performanceCycles: () =>
    request<{ data: PerformanceCycleRow[] }>("/api/v1/performance/cycles"),

  performanceMe: () =>
    request<{ data: { employee_id: string } }>("/api/v1/performance/me"),

  createPerformanceCycle: (body: { name: string; period_start: string; period_end: string }) =>
    request<{ data: PerformanceCycleRow }>("/api/v1/performance/cycles", { method: "POST", body }),

  setPerformanceCycleStatus: (id: string, status: string) =>
    request<{ data: PerformanceCycleRow }>(`/api/v1/performance/cycles/${id}/status`, {
      method: "POST",
      body: { status },
    }),

  competencies: () =>
    request<{ data: CompetencyRow[] }>("/api/v1/performance/competencies"),

  createCompetency: (body: { name: string; description?: string }) =>
    request<{ data: CompetencyRow }>("/api/v1/performance/competencies", { method: "POST", body }),

  goals: (params: { cycle_id?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: GoalRow[] }>(`/api/v1/performance/goals${query(params)}`),

  createGoal: (body: {
    cycle_id?: string;
    employee_id?: string;
    title: string;
    description?: string;
    category?: string;
    weight?: string;
  }) => request<{ data: GoalRow }>("/api/v1/performance/goals", { method: "POST", body }),

  updateGoal: (id: string, body: { progress?: string; status?: string }) =>
    request<{ data: GoalRow }>(`/api/v1/performance/goals/${id}`, { method: "PATCH", body }),

  reviews: (params: { cycle_id?: string; status?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ReviewRow[] }>(`/api/v1/performance/reviews${query(params)}`),

  createReview: (body: { cycle_id: string; employee_id: string }) =>
    request<{ data: ReviewRow }>("/api/v1/performance/reviews", { method: "POST", body }),

  submitSelfAssessment: (id: string, selfAssessment: string) =>
    request<{ data: ReviewRow }>(`/api/v1/performance/reviews/${id}/self`, {
      method: "POST",
      body: { self_assessment: selfAssessment },
    }),

  submitManagerAssessment: (id: string, body: { manager_assessment: string; rating: string }) =>
    request<{ data: ReviewRow }>(`/api/v1/performance/reviews/${id}/manager`, { method: "POST", body }),

  reviewFeedback: (id: string) =>
    request<{ data: ReviewFeedbackRow[] }>(`/api/v1/performance/reviews/${id}/feedback`),

  addReviewFeedback: (id: string, body: { kind?: string; comment: string }) =>
    request<{ data: ReviewFeedbackRow }>(`/api/v1/performance/reviews/${id}/feedback`, {
      method: "POST",
      body,
    }),

  rateCompetency: (reviewId: string, body: { competency_id: string; rating: string }) =>
    request<void>(`/api/v1/performance/reviews/${reviewId}/competencies`, { method: "POST", body }),

  learningCourses: () =>
    request<{ data: LearningCourseRow[] }>("/api/v1/learning/courses"),

  createLearningCourse: (body: {
    title: string;
    description?: string;
    category?: string;
    duration_minutes?: number;
    is_mandatory?: boolean;
  }) => request<{ data: LearningCourseRow }>("/api/v1/learning/courses", { method: "POST", body }),

  learningSessions: (courseId?: string) =>
    request<{ data: LearningSessionRow[] }>(
      `/api/v1/learning/sessions${query({ course_id: courseId, page: 1, per_page: 100 })}`,
    ),

  createLearningSession: (
    courseId: string,
    body: { starts_at: string; ends_at: string; location?: string; facilitator?: string; capacity?: number },
  ) =>
    request<{ data: LearningSessionRow }>(`/api/v1/learning/courses/${courseId}/sessions`, {
      method: "POST",
      body,
    }),

  enrollInSession: (sessionId: string) =>
    request<{ data: LearningEnrollmentRow }>(`/api/v1/learning/sessions/${sessionId}/enroll`, {
      method: "POST",
    }),

  learningEnrollments: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LearningEnrollmentRow[] }>(`/api/v1/learning/enrollments${query(params)}`),

  updateEnrollmentStatus: (id: string, body: { status: string; score?: string }) =>
    request<{ data: LearningEnrollmentRow }>(`/api/v1/learning/enrollments/${id}/status`, {
      method: "POST",
      body,
    }),

  learningCertifications: (params: { employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: LearningCertificationRow[] }>(`/api/v1/learning/certifications${query(params)}`),

  createLearningCertification: (body: {
    employee_id: string;
    name: string;
    issuer?: string;
    issued_on: string;
    expires_on?: string;
  }) => request<{ data: LearningCertificationRow }>("/api/v1/learning/certifications", { method: "POST", body }),

  expenseCategories: () =>
    request<{ data: ExpenseCategoryRow[] }>("/api/v1/expenses/categories"),

  createExpenseCategory: (body: { name: string; max_amount_per_item?: string }) =>
    request<{ data: ExpenseCategoryRow }>("/api/v1/expenses/categories", { method: "POST", body }),

  expenseClaims: (params: { status?: string; employee_id?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ExpenseClaimRow[] }>(`/api/v1/expenses/claims${query(params)}`),

  createExpenseClaim: (body: {
    title: string;
    currency?: string;
    items: Array<{ category_id: string; expense_date: string; amount: string; description?: string }>;
  }) => request<{ data: ExpenseClaimRow }>("/api/v1/expenses/claims", { method: "POST", body }),

  expenseClaim: (id: string) =>
    request<{ data: { claim: ExpenseClaimRow; items: ExpenseItemRow[] } }>(`/api/v1/expenses/claims/${id}`),

  setExpenseClaimStatus: (id: string, body: { status: string; note?: string }) =>
    request<{ data: ExpenseClaimRow }>(`/api/v1/expenses/claims/${id}/status`, { method: "POST", body }),

  serviceDeskCategories: () =>
    request<{ data: ServiceDeskCategoryRow[] }>("/api/v1/servicedesk/categories"),

  createServiceDeskCategory: (body: { name: string; description?: string }) =>
    request<{ data: ServiceDeskCategoryRow }>("/api/v1/servicedesk/categories", { method: "POST", body }),

  serviceDeskTickets: (params: { status?: string; priority?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: ServiceDeskTicketRow[] }>(`/api/v1/servicedesk/tickets${query(params)}`),

  createServiceDeskTicket: (body: {
    subject: string;
    description?: string;
    category_id?: string;
    priority?: string;
  }) => request<{ data: ServiceDeskTicketRow }>("/api/v1/servicedesk/tickets", { method: "POST", body }),

  serviceDeskTicket: (id: string) =>
    request<{ data: { ticket: ServiceDeskTicketRow; comments: ServiceDeskCommentRow[] } }>(
      `/api/v1/servicedesk/tickets/${id}`,
    ),

  setServiceDeskTicketStatus: (id: string, body: { status: string; note?: string }) =>
    request<{ data: ServiceDeskTicketRow }>(`/api/v1/servicedesk/tickets/${id}/status`, { method: "POST", body }),

  assignServiceDeskTicket: (id: string, body: { assignee_user_id: string | null }) =>
    request<{ data: ServiceDeskTicketRow }>(`/api/v1/servicedesk/tickets/${id}/assign`, { method: "POST", body }),

  addServiceDeskComment: (id: string, body: { body: string; is_internal?: boolean }) =>
    request<{ data: ServiceDeskCommentRow }>(`/api/v1/servicedesk/tickets/${id}/comments`, { method: "POST", body }),

  onboardingTemplates: () => request<{ data: OnboardingTemplateRow[] }>("/api/v1/onboarding/templates"),

  createOnboardingTemplate: (body: {
    kind: "onboarding" | "offboarding";
    name: string;
    tasks?: { title: string; description?: string; offset_days?: number; is_required?: boolean }[];
  }) => request<{ data: OnboardingTemplateRow }>("/api/v1/onboarding/templates", { method: "POST", body }),

  onboardingCases: (params: { kind?: string; status?: string; page?: number; per_page?: number } = {}) =>
    request<{ data: OnboardingCaseRow[] }>(`/api/v1/onboarding/cases${query(params)}`),

  onboardingCase: (id: string) => request<{ data: OnboardingCaseDetail }>(`/api/v1/onboarding/cases/${id}`),

  createOnboardingCase: (body: { employee_id: string; template_id: string; start_date: string }) =>
    request<{ data: OnboardingCaseDetail }>("/api/v1/onboarding/cases", { method: "POST", body }),

  setOnboardingCaseStatus: (id: string, body: { status: string }) =>
    request<{ data: OnboardingCaseRow }>(`/api/v1/onboarding/cases/${id}/status`, { method: "POST", body }),

  setOnboardingTaskStatus: (id: string, body: { status: string }) =>
    request<{ data: OnboardingTaskRow }>(`/api/v1/onboarding/tasks/${id}/status`, { method: "POST", body }),

  accessUsers: () => request<{ data: AccessUserRow[] }>("/api/v1/auth/access/users"),

  accessRoles: () => request<{ data: AccessRoleRow[] }>("/api/v1/auth/access/roles"),

  accessPermissions: () => request<{ data: AccessPermissionRow[] }>("/api/v1/auth/access/permissions"),

  grantAccessRole: (id: string, role: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/roles`, { method: "POST", body: { role } }),

  revokeAccessRole: (id: string, role: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/roles/${encodeURIComponent(role)}`, { method: "DELETE" }),

  grantAccessPermission: (id: string, code: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/permissions`, { method: "POST", body: { code } }),

  grantAllAccessPermissions: (id: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/grant-all-permissions`, { method: "POST" }),

  revokeAccessPermission: (id: string, code: string) =>
    request<void>(`/api/v1/auth/access/users/${id}/permissions/${encodeURIComponent(code)}`, {
      method: "DELETE",
    }),

  createAccessUser: (body: { email: string; full_name: string; password: string; roles: string[] }) =>
    request<{ data: { id: string } }>("/api/v1/auth/access/users", { method: "POST", body }),

  createAccessRole: (body: { name: string; permissions: string[] }) =>
    request<{ data: { id: string; name: string } }>("/api/v1/auth/access/roles", { method: "POST", body }),

  updateAccessRole: (name: string, body: { permissions: string[] }) =>
    request<void>(`/api/v1/auth/access/roles/${encodeURIComponent(name)}`, { method: "PATCH", body }),

  deleteAccessRole: (name: string) =>
    request<void>(`/api/v1/auth/access/roles/${encodeURIComponent(name)}`, { method: "DELETE" }),

  studioModules: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/modules"),
  studioCreateModule: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/modules", { method: "POST", body }),
  studioModuleDetail: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}`),
  studioUpdateModule: (code: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}`, { method: "PATCH", body }),
  studioLifecycle: (code: string, lifecycle: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/lifecycle`, {
      method: "POST", body: { lifecycle },
    }),
  studioGenerate: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/generate`, {
      method: "POST",
    }),
  studioValidate: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/validate`, {
      method: "POST",
    }),
  studioTestRelease: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/test`, {
      method: "POST",
    }),
  studioPublish: (code: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/modules/${code}/publish`, {
      method: "POST",
    }),
  studioApis: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/apis"),
  studioCreateApi: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/apis", { method: "POST", body }),
  studioTestApi: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/apis/${id}/test`, {
      method: "POST", body,
    }),
  studioServices: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/services"),
  studioFeatures: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/features"),
  studioCreateFeature: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/features", { method: "POST", body }),
  studioReleases: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/releases"),
  studioEntitlement: (tenantId: string, moduleCode: string) =>
    request<{ data: Record<string, unknown> }>(
      `/api/v1/platform/studio/entitlements/${tenantId}/${moduleCode}`,
    ),
  studioMetrics: () => request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/metrics"),
  studioEntities: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/schema/entities"),
  studioCreateEntity: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/schema/entities", { method: "POST", body }),
  studioColumns: (id: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/schema/entities/${id}/columns`),
  studioAddColumn: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/columns`, { method: "POST", body }),
  studioPreviewEntity: (id: string) =>
    request<{ data: { sql: string } }>(`/api/v1/platform/studio/schema/entities/${id}/preview`),
  studioGenerateMigration: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/generate`, { method: "POST" }),
  studioSchemaMigrations: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/schema/migrations"),
  studioApplyMigration: (id: string, body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/schema/entities/${id}/apply`, { method: "POST", body }),
  studioPlans: () => request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/billing/plans"),
  studioCreatePlan: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/billing/plans", { method: "POST", body }),
  studioPlanModules: (code: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/billing/plans/${code}/modules`),
  studioSetPlanModules: (code: string, modules: string[]) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/billing/plans/${code}/modules`, {
      method: "PUT", body: { modules },
    }),
  studioSyncEntitlements: (tenantId: string) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/billing/sync-entitlements", {
      method: "POST", body: { tenant_id: tenantId },
    }),
  studioIntegrations: () =>
    request<{ data: Array<Record<string, unknown>> }>("/api/v1/platform/studio/integrations"),
  studioCreateIntegration: (body: Record<string, unknown>) =>
    request<{ data: Record<string, unknown> }>("/api/v1/platform/studio/integrations", { method: "POST", body }),
  studioTestIntegration: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/studio/integrations/${id}/test`, { method: "POST" }),
  studioIntegrationDeliveries: (id: string) =>
    request<{ data: Array<Record<string, unknown>> }>(`/api/v1/platform/studio/integrations/${id}/deliveries`),

  platformOrganizations: () => request<{ data: PlatformOrganization[] }>("/api/v1/platform/organizations"),

  platformOrganization: (id: string) =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}`),

  createPlatformOrganization: (body: {
    name: string;
    slug: string;
    admin_email: string;
    admin_full_name: string;
    admin_password: string;
  }) =>
    request<{ data: PlatformOrganization }>("/api/v1/platform/organizations", { method: "POST", body }),

  provisionPlatformOrganization: (id: string) =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}/provision`, {
      method: "POST",
    }),

  setPlatformOrganizationStatus: (id: string, status: "active" | "suspended") =>
    request<{ data: PlatformOrganization }>(`/api/v1/platform/organizations/${id}/status`, {
      method: "PATCH",
      body: { status },
    }),

  platformOrganizationHealth: (id: string) =>
    request<{ data: { database: string; status: string; healthy: boolean } }>(
      `/api/v1/platform/organizations/${id}/database-health`,
    ),

  platformOrganizationUsage: (id: string) =>
    request<{ data: Record<string, unknown> }>(`/api/v1/platform/organizations/${id}/usage`),

  platformOrganizationEvents: (id: string) =>
    request<{ data: Array<{ id: number; event: string; created_at: string }> }>(
      `/api/v1/platform/organizations/${id}/events`,
    ),

  listPlatformTenantBackups: (id: string) =>
    request<{ data: Array<{ file: string; size: number }> }>(
      `/api/v1/platform/organizations/${id}/backups`,
    ),

  backupPlatformTenant: (id: string) =>
    request<{ data: { file: string; size: number } }>(
      `/api/v1/platform/organizations/${id}/backups`,
      { method: "POST" },
    ),

  restorePlatformTenant: (id: string, file: string) =>
    request<{ data: { restored: string } }>(`/api/v1/platform/organizations/${id}/restore`, {
      method: "POST",
      body: { file },
    }),

  decommissionPlatformOrganization: (id: string, purge: boolean) =>
    request<{ data: { decommissioned: boolean; purged: boolean } }>(
      `/api/v1/platform/organizations/${id}/decommission`,
      { method: "POST", body: { purge } },
    ),

  migratePlatformTenant: (id: string) =>
    request<{ data: { tenant_id: string; schema_version: number } }>(
      `/api/v1/platform/migrations/tenants/${id}`,
      { method: "POST" },
    ),

  migrateAllPlatformTenants: () =>
    request<{ data: { migrated: unknown[]; failed: string[] } }>(
      "/api/v1/platform/migrations/all",
      { method: "POST" },
    ),

  platformProvisioningJobs: () =>
    request<{ data: ProvisioningJobRow[] }>("/api/v1/platform/provisioning/jobs"),

  platformMigrationRuns: () => request<{ data: MigrationRunRow[] }>("/api/v1/platform/migrations"),

  platformDatabaseServers: () =>
    request<{ data: DatabaseServerRow[] }>("/api/v1/platform/database-servers"),

  platformAuditLogs: () => request<{ data: PlatformAuditRow[] }>("/api/v1/platform/audit-logs"),

  platformServiceHealth: () =>
    request<{ data: ServiceHealthRow[] }>("/api/v1/platform/service-health"),

  platformSettings: () => request<{ data: PlatformSettingRow[] }>("/api/v1/platform/settings"),

  platformSupportAccessGrants: () =>
    request<{ data: SupportAccessGrantRow[] }>("/api/v1/platform/support/access-grants"),

  createSupportAccessGrant: (body: {
    tenant_id: string;
    scopes?: string[];
    reason: string;
    expires_in_minutes: number;
  }) =>
    request<{ data: SupportAccessGrantRow }>("/api/v1/platform/support/access-grants", {
      method: "POST",
      body,
    }),

  revokeSupportAccessGrant: (id: string) =>
    request<void>(`/api/v1/platform/support/access-grants/${id}`, { method: "DELETE" }),

  setPlatformSetting: (key: string, value: string) =>
    request<void>(`/api/v1/platform/settings/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: { value },
    }),

  platformSubscriptions: () =>
    request<{ data: SubscriptionRow[] }>("/api/v1/platform/subscriptions"),

  setPlatformSubscription: (
    id: string,
    body: { plan: string; status: string; limits?: Record<string, unknown> },
  ) =>
    request<{ data: SubscriptionRow }>(`/api/v1/platform/subscriptions/${id}`, {
      method: "PUT",
      body,
    }),

  platformInvoices: () => request<{ data: InvoiceRow[] }>("/api/v1/platform/invoices"),

  platformInvoice: (id: string) =>
    request<{ data: InvoiceRow }>(`/api/v1/platform/invoices/${id}`),

  createPlatformInvoice: (body: {
    tenant_id: string;
    plan: string;
    amount: string;
    currency?: string;
    status?: string;
    reference?: string | null;
  }) =>
    request<{ data: InvoiceRow }>("/api/v1/platform/invoices", { method: "POST", body }),

  platformModules: () => request<{ data: ProductModuleRow[] }>("/api/v1/platform/modules"),

  setPlatformModuleEnabled: (code: string, enabled: boolean) =>
    request<void>(`/api/v1/platform/modules/${encodeURIComponent(code)}`, {
      method: "PATCH",
      body: { enabled },
    }),

  platformModuleAssignments: () =>
    request<{ data: TenantModuleAssignmentRow[] }>("/api/v1/platform/module-assignments"),

  setPlatformModuleAssignment: (tenantId: string, code: string, enabled: boolean) =>
    request<void>(
      `/api/v1/platform/module-assignments/${tenantId}/${encodeURIComponent(code)}`,
      { method: "PUT", body: { enabled } },
    ),

  platformSupportTickets: () =>
    request<{ data: SupportTicketRow[] }>("/api/v1/platform/support/tickets"),

  supportTicket: (id: string) =>
    request<{ data: SupportTicketRow }>(`/api/v1/platform/support/tickets/${id}`),

  createSupportTicket: (body: {
    tenant_id?: string | null;
    title: string;
    description?: string;
    category?: string;
    priority?: string;
    assignee?: string | null;
    sla_due_at?: string | null;
  }) =>
    request<{ data: SupportTicketRow }>("/api/v1/platform/support/tickets", { method: "POST", body }),

  updateSupportTicket: (
    id: string,
    body: { status?: string; priority?: string; assignee?: string | null },
  ) =>
    request<{ data: SupportTicketRow }>(`/api/v1/platform/support/tickets/${id}`, {
      method: "PATCH",
      body,
    }),

  supportTicketComments: (id: string) =>
    request<{ data: SupportCommentRow[] }>(`/api/v1/platform/support/tickets/${id}/comments`),

  addSupportComment: (id: string, body: { body: string; internal?: boolean; attachment_url?: string | null }) =>
    request<{ data: SupportCommentRow }>(`/api/v1/platform/support/tickets/${id}/comments`, {
      method: "POST",
      body,
    }),

  platformAnnouncements: () =>
    request<{ data: AnnouncementRow[] }>("/api/v1/platform/announcements"),

  createPlatformAnnouncement: (body: {
    title: string;
    body?: string;
    kind?: string;
    starts_at?: string | null;
    ends_at?: string | null;
  }) =>
    request<{ data: AnnouncementRow }>("/api/v1/platform/announcements", { method: "POST", body }),

  retryPlatformProvisioningJob: (id: string) =>
    request<{ data: ProvisioningJobRow }>(`/api/v1/platform/provisioning/jobs/${id}/retry`, {
      method: "POST",
    }),
};

export type { AuditEntry };

