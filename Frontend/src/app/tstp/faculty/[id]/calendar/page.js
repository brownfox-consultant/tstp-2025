"use client";

import React from "react";
import { useParams } from "next/navigation";
import TutoringCalendar from "@/components/calendar";

export default function FacultyCalendarPage() {
  const params = useParams();
  const facultyId = params?.id ? parseInt(params.id, 10) : null;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <TutoringCalendar
        role="faculty"
        currentUserId={facultyId}
        pageTitle="My Calendar"
        pageSubtitle="View your scheduled sessions, teaching hours, leaves, and institute holidays."
      />
    </div>
  );
}
