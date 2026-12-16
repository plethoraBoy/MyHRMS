import { StudentProfileView } from "@/modules/school-student/components/student-profile-view";

export default async function StudentProfilePage({ params }: { params: Promise<{ studentId: string }> }) {
  const { studentId } = await params;
  return <StudentProfileView studentId={studentId} />;
}
