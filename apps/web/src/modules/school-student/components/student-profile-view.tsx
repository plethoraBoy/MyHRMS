"use client";

import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@workspace/ui/components/patterns/page-header";
import { SectionCard } from "@workspace/ui/components/patterns/section-card";
import { DataTable, type DataTableColumn } from "@workspace/ui/components/patterns/data-table";
import { EmptyState, ErrorState } from "@workspace/ui/components/patterns/empty-state";
import { Button } from "@workspace/ui/components/base/buttons/button";
import { formatDate } from "@workspace/shared/format";
import { useStudent, useStudentEnrollments, useStudentGuardians, useStudentHealthRecord, useStudentAssessments } from "@workspace/api-client/hooks";

export function StudentProfileView({ studentId }: { studentId: string }) {
  const router = useRouter();

  const { data: studentRes, isError, refetch } = useStudent(studentId ? studentId : null);
  const student = studentRes?.data;
  const { data: enrollmentsRes } = useStudentEnrollments(studentId ? studentId : null);
  const { data: guardiansRes } = useStudentGuardians(studentId ? studentId : null);
  const { data: healthRecordRes } = useStudentHealthRecord(studentId ? studentId : null);
  const { data: assessmentsRes } = useStudentAssessments(studentId ? studentId : null);
  const enrollments = enrollmentsRes?.data ?? [];
  const guardians = guardiansRes?.data ?? [];
  const healthRecord = healthRecordRes?.data;
  const assessments = assessmentsRes?.data ?? [];

  if (isError)
    return (
      <div className="p-6">
        <ErrorState
          title="Could not load student"
          message="The student profile request failed. Try again."
          retry={<Button variant="secondary" size="small" onClick={() => void refetch()}>Try again</Button>}
        />
      </div>
    );
  if (!student) return <div className="p-6">Loading…</div>;

  return (
    <div className="space-y-6">
      <PageHeader title={student.first_name + " " + student.last_name} description={`Student ID: ${student.student_id}`} />
      <Button variant="ghost" size="small" onClick={() => router.back()}>
        Back to Students
      </Button>

      <SectionCard title="Student Details" className="p-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Student ID</p>
            <p className="text-body-medium text-text-primary">{student.student_id}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Name</p>
            <p className="text-body-medium text-text-primary">{student.first_name} {student.middle_name ?? ""} {student.last_name}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">DOB</p>
            <p className="text-body-medium text-text-primary">{formatDate(student.date_of_birth ?? null)}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Gender</p>
            <p className="text-body-medium text-text-primary">{student.gender ?? "—"}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Status</p>
            <p className="text-body-medium text-text-primary">{student.status}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Admission Date</p>
            <p className="text-body-medium text-text-primary">{formatDate(student.admission_date)}</p>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Guardians" className="p-5">
        {guardians.length > 0 ? (
          <DataTable
            aria-label="Guardians"
            columns={[
              { id: "name", header: "Name", cell: (row: any) => row.name },
              { id: "relationship", header: "Relationship", cell: (row: any) => row.relationship },
              { id: "phone", header: "Phone", cell: (row: any) => row.phone ?? "—" },
              { id: "email", header: "Email", cell: (row: any) => row.email ?? "—" },
              { id: "is_primary", header: "Primary", cell: (row: any) => row.is_primary ? "Yes" : "No" },
            ]}
            rows={guardians.map((g) => ({ id: g.id, name: g.name, relationship: g.relationship, phone: g.phone, email: g.email, is_primary: g.is_primary }))}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No guardians" />}
          />
        ) : (
          <p className="text-caption-2-regular text-text-tertiary">No guardians recorded.</p>
        )}
      </SectionCard>

      <SectionCard title="Enrollments" className="p-5">
        {enrollments.length > 0 ? (
          <DataTable
            aria-label="Enrollments"
            columns={[
              { id: "academic_year_id", header: "Academic Year", cell: (row: any) => row.academic_year_id },
              { id: "class_id", header: "Class", cell: (row: any) => row.class_id ?? "—" },
              { id: "section_id", header: "Section", cell: (row: any) => row.section_id ?? "—" },
              { id: "enrolled_from", header: "From", cell: (row: any) => formatDate(row.enrolled_from) },
              { id: "status", header: "Status", cell: (row: any) => row.status },
            ]}
            rows={enrollments.map((e) => ({ id: e.id, academic_year_id: e.academic_year_id, class_id: e.class_id, section_id: e.section_id, enrolled_from: e.enrolled_from, status: e.status }))}
            rowId={(row: any) => row.id}
            empty={<EmptyState title="No enrollments" />}
          />
        ) : (
          <p className="text-caption-2-regular text-text-tertiary">No enrollments recorded.</p>
        )}
      </SectionCard>

      <SectionCard title="Health Record" className="p-5">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Overall Status</p>
            <p className="text-body-medium text-text-primary">{healthRecord?.overall_status ?? "—"}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Height (cm)</p>
            <p className="text-body-medium text-text-primary">{healthRecord?.height_cm ?? "—"}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">Weight (kg)</p>
            <p className="text-body-medium text-text-primary">{healthRecord?.weight_kg ?? "—"}</p>
          </div>
          <div>
            <p className="text-caption-1-semibold text-text-tertiary">BMI</p>
            <p className="text-body-medium text-text-primary">{healthRecord?.bmi ?? "—"}</p>
          </div>
        </div>
        <div className="mt-4">
          <p className="text-caption-1-semibold text-text-tertiary">Assessments</p>
          {assessments.length > 0 ? (
            <DataTable
              aria-label="Assessments"
              columns={[
                { id: "assessment_date", header: "Date", cell: (row: any) => row.assessment_date },
                { id: "assessor_name", header: "Assessor", cell: (row: any) => row.assessor_name },
                { id: "status", header: "Status", cell: (row: any) => row.status },
              ]}
              rows={assessments.map((a) => ({ id: a.id, assessment_date: a.assessment_date, assessor_name: a.assessor_name, status: a.status }))}
              rowId={(row: any) => row.id}
              empty={<EmptyState title="No assessments" />}
            />
          ) : (
            <p className="text-caption-2-regular text-text-tertiary">No health assessments recorded.</p>
          )}
        </div>
      </SectionCard>
    </div>
  );
}
