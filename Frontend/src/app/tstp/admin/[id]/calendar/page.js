"use client";

import React from "react";
import { useParams } from "next/navigation";
import TutoringCalendar from "@/components/calendar";

export default function AdminCalendarPage() {
  const params = useParams();
  const adminId = params?.id;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <TutoringCalendar
        role="admin"
        currentUserId={adminId}
        pageTitle="Calendar"
        pageSubtitle="View and manage tutoring sessions, faculty working hours, leaves, and institute holidays."
      />
    </div>
  );
}
