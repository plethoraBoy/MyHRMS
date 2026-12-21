"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";

import { StudentProfileView } from "@/modules/school-student/components/student-profile-view";

function Content() {
  const id = useSearchParams().get("id");
  if (!id) {
    return <p className="text-body-2-regular text-text-secondary">This link is missing its student id.</p>;
  }
  return <StudentProfileView studentId={id} />;
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}
