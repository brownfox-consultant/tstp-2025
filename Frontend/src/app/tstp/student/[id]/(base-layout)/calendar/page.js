"use client";

import React, { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import TutoringCalendar from "@/components/calendar";
import { getMyCredits } from "@/app/services/tutoringService";

export default function StudentCalendarPage() {
  const params = useParams();
  const studentId = params?.id ? parseInt(params.id, 10) : null;
  const [studentUser, setStudentUser] = useState(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const name = window.localStorage.getItem("name") || "Student";
      const email = window.localStorage.getItem("email") || "";
      const storedBal = window.localStorage.getItem("student_credit_balance");

      setStudentUser({
        id: studentId || window.localStorage.getItem("id"),
        name,
        email,
        balance: storedBal ? Number(storedBal) : 0,
      });

      // Refresh student balance
      getMyCredits()
        .then((res) => {
          if (res.data?.balance !== undefined) {
            setStudentUser((prev) => ({ ...prev, balance: res.data.balance }));
          }
        })
        .catch(() => {});
    }
  }, [studentId]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <TutoringCalendar
        role="student"
        currentUserId={studentId}
        studentUser={studentUser}
        pageTitle="My Calendar"
        pageSubtitle="View your upcoming sessions and institute holidays."
      />
    </div>
  );
}
