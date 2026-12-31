"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RiAddLine, RiBookOpenLine, RiCalendarEventLine } from "@/lib/icons";

import { Button } from "@workspace/ui/components/base/buttons/button";
import { Chip } from "@workspace/ui/components/base/badges/chip";
import { Checkbox } from "@workspace/ui/components/base/checkbox/checkbox";
import { Input } from "@workspace/ui/components/base/input/input";
import { Drawer, DrawerBody, DrawerFooter, DrawerHeader, DrawerTrigger } from "@workspace/ui/components/base/drawer/drawer";
import { Select, SelectItem } from "@workspace/ui/components/base/select/select";
import { Tab, TabList, TabPanel, Tabs } from "@workspace/ui/components/base/tabs/tabs";
import { Textarea } from "@workspace/ui/components/base/textarea/textarea";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { StatusBadge, type StatusTone } from "@workspace/ui/components/patterns/status-badge";
import { PERMISSIONS } from "@workspace/shared/permissions";
import { formatDate, formatDateTime } from "@workspace/shared/format";
import type {
  LearningCertificationRow,
  LearningCourseRow,
  LearningEnrollmentRow,
  LearningSessionRow,
} from "@workspace/shared/types";
import { api, ApiError } from "@workspace/api-client/client";
import {
  useComplianceCalendar,
  useEmployees,
  useLearningCertifications,
  useLearningCourses,
  useLearningEnrollments,
  useLearningSessions,
} from "@workspace/api-client/hooks";

import { toast } from "@workspace/ui/components/base/toast/toast";
import { useAuth } from "@/stores/auth-store";

const CERT_TONE: Record<LearningCertificationRow["state"], StatusTone> = {
  valid: "success",
  expiring_soon: "warning",
  expired: "danger",
  no_expiry: "neutral",
};

const ENROLLMENT_TONE: Record<LearningEnrollmentRow["status"], StatusTone> = {
  enrolled: "info",
  attended: "info",
  completed: "success",
  cancelled: "neutral",
  no_show: "danger",
};

function queryError(title: string, retry: () => void) {
  return (
    <ErrorState
      title={title}
      retry={
        <Button variant="secondary" size="small" onClick={retry}>
          Try again
        </Button>
      }
    />
  );
}

export function LearningView() {
  const user = useAuth((state) => state.user);
  const canManage = (user?.permissions ?? []).includes(PERMISSIONS.learningManage) || (user?.permissions ?? []).includes("*");
  const queryClient = useQueryClient();

  const courses = useLearningCourses();
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const sessions = useLearningSessions(selectedCourse ?? undefined);
  const enrollments = useLearningEnrollments({ page: 1, per_page: 100 });
  const certifications = useLearningCertifications({ page: 1, per_page: 100 });
  const employees = useEmployees({ page: 1, per_page: 200 });

  const [courseTitle, setCourseTitle] = useState("");
  const [courseDescription, setCourseDescription] = useState("");
  const [courseMandatory, setCourseMandatory] = useState(false);
  const [sessionCourse, setSessionCourse] = useState("");
  const [sessionStart, setSessionStart] = useState("");
  const [sessionEnd, setSessionEnd] = useState("");
  const [sessionCapacity, setSessionCapacity] = useState("20");
  const [sessionLocation, setSessionLocation] = useState("Online");
  const [certEmployee, setCertEmployee] = useState("");
  const [certName, setCertName] = useState("");
  const [certIssuer, setCertIssuer] = useState("");
  const [certIssued, setCertIssued] = useState(new Date().toISOString().slice(0, 10));
  const [certExpires, setCertExpires] = useState("");
  const [error, setError] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["learning"] });

  const createCourse = useMutation({
    mutationFn: () =>
      api.createLearningCourse({
        title: courseTitle,
        description: courseDescription || undefined,
        is_mandatory: courseMandatory,
      }),
    onSuccess: () => {
      setCourseTitle("");
      setCourseDescription("");
      setCourseMandatory(false);
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create course"),
  });

  const createSession = useMutation({
    mutationFn: () =>
      api.createLearningSession(sessionCourse, {
        starts_at: new Date(sessionStart).toISOString(),
        ends_at: new Date(sessionEnd).toISOString(),
        capacity: Number(sessionCapacity) || 20,
        location: sessionLocation,
      }),
    onSuccess: () => {
      setSessionStart("");
      setSessionEnd("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to create session"),
  });

  const enroll = useMutation({
    mutationFn: (sessionId: string) => api.enrollInSession(sessionId),
    onSuccess: () => {
      toast.success("Enrolled in session successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to enroll"),
  });

  const cancelEnrollment = useMutation({
    mutationFn: (id: string) => api.updateEnrollmentStatus(id, { status: "cancelled" }),
    onSuccess: () => {
      toast.success("Enrollment cancelled successfully.");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to cancel"),
  });

  const createCertification = useMutation({
    mutationFn: () =>
      api.createLearningCertification({
        employee_id: certEmployee,
        name: certName,
        issuer: certIssuer || undefined,
        issued_on: certIssued,
        expires_on: certExpires || undefined,
      }),
    onSuccess: () => {
      setCertName("");
      setCertIssuer("");
      setCertExpires("");
      setError(null);
      refresh();
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : "Unable to issue certification"),
  });

  const employeeName = (id: string) => {
    const employee = (employees.data?.data ?? []).find((e) => e.id === id);
    return employee ? `${employee.first_name} ${employee.last_name}` : id.slice(0, 8);
  };
  const courseTitle_ = (id: string) =>
    (courses.data?.data ?? []).find((c) => c.id === id)?.title ?? id.slice(0, 8);

  const courseColumns: DataTableColumn<LearningCourseRow>[] = [
    { id: "title", header: "Course", isRowHeader: true, cell: (row) => row.title },
    { id: "category", header: "Category", cell: (row) => row.category },
    { id: "duration", header: "Duration", cell: (row) => `${row.duration_minutes} min` },
    {
      id: "mandatory",
      header: "Type",
      cell: (row) => (row.is_mandatory ? <Chip variant="subtle" color="yellow">Mandatory</Chip> : <Chip variant="subtle" color="neutral">Optional</Chip>),
    },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button variant="ghost" size="xs" onClick={() => setSelectedCourse(selectedCourse === row.id ? null : row.id)}>
          {selectedCourse === row.id ? "Hide sessions" : "Sessions"}
        </Button>
      ),
    },
  ];

  const sessionColumns: DataTableColumn<LearningSessionRow>[] = [
    { id: "when", header: "When", isRowHeader: true, cell: (row) => formatDateTime(row.starts_at) },
    { id: "course", header: "Course", cell: (row) => courseTitle_(row.course_id) },
    { id: "location", header: "Location", cell: (row) => row.location },
    { id: "capacity", header: "Seats", cell: (row) => `${row.enrolled_count} / ${row.capacity}` },
    {
      id: "actions",
      header: "",
      cell: (row) => (
        <Button
          variant="secondary"
          size="xs"
          disabled={enroll.isPending || row.enrolled_count >= row.capacity}
          onClick={() => enroll.mutate(row.id)}
        >
          {row.enrolled_count >= row.capacity ? "Full" : "Enroll"}
        </Button>
      ),
    },
  ];

  const enrollmentColumns: DataTableColumn<LearningEnrollmentRow>[] = [
    { id: "session", header: "Session", isRowHeader: true, cell: (row) => row.session_id.slice(0, 8) },
    { id: "status", header: "Status", cell: (row) => <StatusBadge tone={ENROLLMENT_TONE[row.status]}>{row.status.replaceAll("_", " ")}</StatusBadge> },
    { id: "score", header: "Score", cell: (row) => (row.score ? `${Number(row.score)}%` : "—") },
    { id: "completed", header: "Completed", cell: (row) => (row.completed_at ? formatDateTime(row.completed_at) : "—") },
    {
      id: "actions",
      header: "",
      cell: (row) =>
        row.status === "enrolled" ? (
          <Button variant="ghost" size="xs" disabled={cancelEnrollment.isPending} onClick={() => cancelEnrollment.mutate(row.id)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  const certificationColumns: DataTableColumn<LearningCertificationRow>[] = [
    { id: "name", header: "Certification", isRowHeader: true, cell: (row) => row.name },
    { id: "employee", header: "Employee", cell: (row) => employeeName(row.employee_id) },
    { id: "issuer", header: "Issuer", cell: (row) => row.issuer || "—" },
    { id: "issued", header: "Issued", cell: (row) => formatDate(row.issued_on) },
    { id: "expires", header: "Expires", cell: (row) => (row.expires_on ? formatDate(row.expires_on) : "Does not expire") },
    { id: "state", header: "State", cell: (row) => <StatusBadge tone={CERT_TONE[row.state]}>{row.state.replaceAll("_", " ")}</StatusBadge> },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Learning" description="Course catalogue, sessions, enrollments and certifications." />

      {error && (
        <p role="alert" className="rounded-xl border border-border-error-default px-3 py-2 text-body-2-medium text-text-error-primary">
          {error}
        </p>
      )}

      <Tabs aria-label="Learning views">
        <TabList>
          <Tab id="catalogue">Catalogue</Tab>
          <Tab id="mine">My learning</Tab>
          <Tab id="compliance">Compliance calendar</Tab>
        </TabList>

        <TabPanel id="catalogue" className="mt-4">
          <div className="flex flex-col gap-6">
            <DataTable
              aria-label="Courses"
              columns={courseColumns}
              rows={courses.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={courses.isLoading}
              error={courses.isError ? queryError("Unable to load courses", () => void courses.refetch()) : undefined}
              empty={<EmptyState icon={RiBookOpenLine} title="No courses yet" body={canManage ? "Add a course to build the catalogue." : "Courses HR publishes will appear here."} />}
              toolbar={
                canManage ? (
                  <DrawerTrigger>
                    <Button variant="primary" size="small" leadingIcon={RiAddLine}>Add course</Button>
                    <Drawer placement="end" size="md" aria-label="Add course">
                      <DrawerHeader title="Add course" />
                      <DrawerBody className="flex flex-col gap-4 py-2">
                        <Input label="Title" value={courseTitle} onChange={setCourseTitle} />
                        <Textarea label="Description" rows={2} value={courseDescription} onChange={setCourseDescription} />
                        <Checkbox isSelected={courseMandatory} onChange={setCourseMandatory}>
                          Mandatory training
                        </Checkbox>
                      </DrawerBody>
                      <DrawerFooter>
                        <Button variant="primary" disabled={!courseTitle.trim() || createCourse.isPending} onClick={() => createCourse.mutate()}>
                          {createCourse.isPending ? "Creating…" : "Create course"}
                        </Button>
                      </DrawerFooter>
                    </Drawer>
                  </DrawerTrigger>
                ) : undefined
              }
            />

            <DataTable
              aria-label="Sessions"
              columns={sessionColumns}
              rows={sessions.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={sessions.isLoading}
              error={sessions.isError ? queryError("Unable to load sessions", () => void sessions.refetch()) : undefined}
              empty={<EmptyState icon={RiCalendarEventLine} title="No sessions" body={selectedCourse ? "No sessions scheduled for this course." : "Schedule a session to let employees enroll."} />}
              toolbar={
                canManage ? (
                  <DrawerTrigger>
                    <Button variant="secondary" size="small" leadingIcon={RiCalendarEventLine}>Schedule session</Button>
                    <Drawer placement="end" size="md" aria-label="Schedule session">
                      <DrawerHeader title="Schedule session" />
                      <DrawerBody className="flex flex-col gap-4 py-2">
                        <Select label="Course" selectedKey={sessionCourse || null} onSelectionChange={(key) => setSessionCourse(String(key ?? ""))}>
                          {(courses.data?.data ?? []).map((course) => (
                            <SelectItem key={course.id} id={course.id}>{course.title}</SelectItem>
                          ))}
                        </Select>
                        <Input label="Starts" type="datetime-local" value={sessionStart} onChange={setSessionStart} />
                        <Input label="Ends" type="datetime-local" value={sessionEnd} onChange={setSessionEnd} />
                        <Input label="Capacity" value={sessionCapacity} onChange={setSessionCapacity} inputMode="numeric" />
                        <Input label="Location" value={sessionLocation} onChange={setSessionLocation} />
                      </DrawerBody>
                      <DrawerFooter>
                        <Button variant="primary" disabled={!sessionCourse || !sessionStart || !sessionEnd || createSession.isPending} onClick={() => createSession.mutate()}>
                          {createSession.isPending ? "Scheduling…" : "Schedule session"}
                        </Button>
                      </DrawerFooter>
                    </Drawer>
                  </DrawerTrigger>
                ) : undefined
              }
            />
          </div>
        </TabPanel>

        <TabPanel id="mine" className="mt-4">
          <div className="flex flex-col gap-6">
            <DataTable
              aria-label="My enrollments"
              columns={enrollmentColumns}
              rows={enrollments.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={enrollments.isLoading}
              error={enrollments.isError ? queryError("Unable to load enrollments", () => void enrollments.refetch()) : undefined}
              empty={<EmptyState icon={RiBookOpenLine} title="No enrollments" body="Enroll in a session from the catalogue." />}
            />

            <DataTable
              aria-label="Certifications"
              columns={certificationColumns}
              rows={certifications.data?.data ?? []}
              rowId={(row) => row.id}
              isLoading={certifications.isLoading}
              error={certifications.isError ? queryError("Unable to load certifications", () => void certifications.refetch()) : undefined}
              empty={<EmptyState icon={RiBookOpenLine} title="No certifications" body="Certifications issued to you appear here." />}
              toolbar={
                canManage ? (
                  <DrawerTrigger>
                    <Button variant="secondary" size="small" leadingIcon={RiAddLine}>Issue certification</Button>
                    <Drawer placement="end" size="md" aria-label="Issue certification">
                      <DrawerHeader title="Issue certification" />
                      <DrawerBody className="flex flex-col gap-4 py-2">
                        <Select label="Employee" selectedKey={certEmployee || null} onSelectionChange={(key) => setCertEmployee(String(key ?? ""))}>
                          {(employees.data?.data ?? []).map((employee) => (
                            <SelectItem key={employee.id} id={employee.id}>{employee.first_name} {employee.last_name}</SelectItem>
                          ))}
                        </Select>
                        <Input label="Name" value={certName} onChange={setCertName} />
                        <Input label="Issuer" value={certIssuer} onChange={setCertIssuer} />
                        <Input label="Issued on" type="date" value={certIssued} onChange={setCertIssued} />
                        <Input label="Expires on (optional)" type="date" value={certExpires} onChange={setCertExpires} />
                      </DrawerBody>
                      <DrawerFooter>
                        <Button variant="primary" disabled={!certEmployee || !certName.trim() || createCertification.isPending} onClick={() => createCertification.mutate()}>
                          {createCertification.isPending ? "Issuing…" : "Issue certification"}
                        </Button>
                      </DrawerFooter>
                    </Drawer>
                  </DrawerTrigger>
                ) : undefined
              }
            />
          </div>
        </TabPanel>

        <TabPanel id="compliance" className="mt-4">
          <CompliancePanel />
        </TabPanel>
      </Tabs>
    </div>
  );
}

function CompliancePanel() {
  const compliance = useComplianceCalendar();
  const employees = useEmployees({ page: 1, per_page: 100 });
  const employeeName = new Map((employees.data?.data ?? []).map((e) => [e.id, `${e.first_name} ${e.last_name}`]));
  const rows = compliance.data?.data ?? [];

  type ComplianceRow = {
    id: string;
    employee_id: string;
    name: string;
    expires_on: string;
    days_remaining: number | null;
    state: string;
  };
  const typed = rows as unknown as ComplianceRow[];
  const columns: DataTableColumn<ComplianceRow>[] = [
    { id: "name", header: "Certification", isRowHeader: true, cell: (row) => row.name },
    {
      id: "employee",
      header: "Employee",
      cell: (row) => employeeName.get(row.employee_id) ?? row.employee_id.slice(0, 8),
    },
    { id: "expires", header: "Expires", cell: (row) => row.expires_on },
    {
      id: "days",
      header: "Days left",
      cell: (row) => (row.days_remaining === null ? "—" : String(row.days_remaining)),
    },
    {
      id: "state",
      header: "State",
      cell: (row) => (
        <StatusBadge tone={row.state === "expired" ? "danger" : row.state === "expiring_soon" ? "warning" : "success"}>
          {row.state.replaceAll("_", " ")}
        </StatusBadge>
      ),
    },
  ];

  return (
    <DataTable
      aria-label="Compliance calendar"
      columns={columns}
      rows={typed}
      rowId={(row) => row.id}
      isLoading={compliance.isLoading}
      error={compliance.isError ? queryError("Unable to load the compliance calendar", () => void compliance.refetch()) : undefined}
      empty={
        <EmptyState
          icon={RiBookOpenLine}
          title="Nothing expiring"
          body="Certifications expiring within 90 days (or already expired) will appear here."
        />
      }
    />
  );
}
