import { cookies } from "next/headers";
import { Suspense } from "react";
import StudentSessionsClient from "./StudentSessionsClient";

export const metadata = {
  title: "Sessions | TSTP",
  description: "View and manage tutoring and group sessions.",
};

export default function StudentSessionsPage({ params, searchParams }) {
  const cookieStore = cookies();
  const student1to1Cookie = cookieStore.get("student_is_1to1")?.value;
  const balanceCookie = cookieStore.get("student_credit_balance")?.value;

  // If cookie is explicitly 'false', it is a Group student.
  // Otherwise, default to true so 1:1 students never see Group UI even temporarily.
  const initialIsOneToOne = student1to1Cookie !== "false";
  const initialBalance = balanceCookie ? Number(balanceCookie) : 0;

  return (
    <Suspense fallback={null}>
      <StudentSessionsClient
        params={params}
        searchParams={searchParams}
        initialIsOneToOne={initialIsOneToOne}
        initialBalance={initialBalance}
      />
    </Suspense>
  );
}
