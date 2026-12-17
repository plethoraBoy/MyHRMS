"use client";

import {
  useAccessUsers,
  useAttendancePolicy,
  useCompanies,
  useDepartments,
  useDesignations,
  useEmployees,
  useLocations,
  useTenantSettings,
} from "@workspace/api-client/hooks";

import {
  RiBuilding2Line,
  RiCalendarLine,
  RiFlagLine,
  RiKey2Line,
  RiMoneyRupeeCircleLine,
  RiOrganizationChart,
  RiTeamLine,
  RiTimeLine,
  RiUploadLine,
  type RemixiconComponentType,
} from "@/lib/icons";

export type SetupStepId =
  | "profile"
  | "structure"
  | "workforce"
  | "leave"
  | "attendance"
  | "payroll"
  | "access"
  | "import"
  | "review";

export interface SetupStep {
  id: SetupStepId;
  title: string;
  description: string;
  href?: string;
  linkLabel?: string;
  icon: RemixiconComponentType;
  /** No reliable live signal exists; the step is completed by review. */
  manual?: boolean;
}

/** The guided tenant setup, in the order a new organisation configures it. */
export const SETUP_STEPS: SetupStep[] = [
  {
    id: "profile",
    title: "Organization profile",
    description: "Company name, country, currency and timezone.",
    href: "/#organization",
    linkLabel: "Open organization",
    icon: RiBuilding2Line,
  },
  {
    id: "structure",
    title: "Organization structure",
    description: "Departments, locations and designations.",
    href: "/#organization",
    linkLabel: "Open organization",
    icon: RiOrganizationChart,
  },
  {
    id: "workforce",
    title: "Workforce configuration",
    description: "Employee numbering, employment types and your first employees.",
    href: "/employees",
    linkLabel: "Open employees",
    icon: RiTeamLine,
  },
  {
    id: "leave",
    title: "Leave configuration",
    description: "Leave types, entitlements, holidays and carry-forward.",
    href: "/leave",
    linkLabel: "Open leave",
    icon: RiCalendarLine,
    manual: true,
  },
  {
    id: "attendance",
    title: "Attendance configuration",
    description: "Shift times, grace period and working hours.",
    href: "/attendance",
    linkLabel: "Open attendance",
    icon: RiTimeLine,
  },
  {
    id: "payroll",
    title: "Payroll configuration",
    description: "Salary components, pay frequency and statutory settings.",
    href: "/payroll",
    linkLabel: "Open payroll",
    icon: RiMoneyRupeeCircleLine,
    manual: true,
  },
  {
    id: "access",
    title: "User access",
    description: "Invite administrators, HR roles and managers.",
    href: "/access",
    linkLabel: "Open access",
    icon: RiKey2Line,
  },
  {
    id: "import",
    title: "Employee import",
    description: "Bring existing staff in with the CSV template.",
    href: "/employees",
    linkLabel: "Open import",
    icon: RiUploadLine,
    manual: true,
  },
  {
    id: "review",
    title: "Final review",
    description: "Check what is still missing and head to your dashboard.",
    icon: RiFlagLine,
  },
];

export interface SetupStepState extends SetupStep {
  detected: boolean;
  reviewed: boolean;
  done: boolean;
}

/**
 * Live completion for the setup checklist: steps with a reliable signal are
 * detected from real data, the rest are completed by a persisted review flag
 * (`setup.reviewed.<step>` in tenant settings).
 */
export function useSetupSteps() {
  const companies = useCompanies();
  const departments = useDepartments();
  const locations = useLocations();
  const designations = useDesignations();
  const employees = useEmployees({ page: 1, per_page: 1 });
  const attendancePolicy = useAttendancePolicy();
  const accessUsers = useAccessUsers({ page: 1, per_page: 5 });
  const tenantSettings = useTenantSettings();

  const queries = [
    companies,
    departments,
    locations,
    designations,
    employees,
    attendancePolicy,
    accessUsers,
    tenantSettings,
  ];

  const detected: Partial<Record<SetupStepId, boolean>> = {
    profile: (companies.data?.data.length ?? 0) > 0,
    structure:
      (departments.data?.data.length ?? 0) > 0 ||
      (locations.data?.data.length ?? 0) > 0 ||
      (designations.data?.data.length ?? 0) > 0,
    workforce: (employees.data?.data.length ?? 0) > 0,
    attendance: Boolean(attendancePolicy.data?.data),
    access: (accessUsers.data?.data.length ?? 0) > 1,
  };

  const steps: SetupStepState[] = (() => {
    const reviewed = (id: SetupStepId) =>
      tenantSettings.data?.data?.[`setup.reviewed.${id}`] === "1";
    const mapped = SETUP_STEPS.map((step) => {
      const review = reviewed(step.id);
      const detect = detected[step.id] ?? false;
      return {
        ...step,
        detected: detect,
        reviewed: review,
        done: step.id === "review" ? false : detect || review,
      };
    });
    const prerequisites = mapped.filter((step) => step.id !== "review");
    const allDone = prerequisites.every((step) => step.done);
    return mapped.map((step) =>
      step.id === "review"
        ? { ...step, detected: allDone, done: allDone || step.reviewed }
        : step,
    );
  })();

  const completed = steps.filter((step) => step.done).length;
  return {
    steps,
    completed,
    total: steps.length,
    isLoading: queries.some((query) => query.isLoading),
    isError: queries.some((query) => query.isError),
  };
}
