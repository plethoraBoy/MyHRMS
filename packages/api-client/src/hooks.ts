import { useQuery } from "@tanstack/react-query";

import { api } from "./client";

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

export function useLeaveBalances(params: { year?: number; employee_id?: string } = {}) {
  return useQuery({
    queryKey: ["leave-balances", params],
    queryFn: () => api.leaveBalances(params),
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
  return useQuery({ queryKey: ["attendance", "today"], queryFn: () => api.attendanceToday() });
}

export function useAttendanceSummary(params: { month?: string; employee_id?: string } = {}) {
  return useQuery({
    queryKey: ["attendance", "summary", params],
    queryFn: () => api.attendanceSummary(params),
  });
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

export function usePayslips(params: { employee_id?: string; page?: number; per_page?: number } = {}) {
  return useQuery({
    queryKey: ["payroll", "payslips", params],
    queryFn: () => api.payslips(params),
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
