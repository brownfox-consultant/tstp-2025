"use client";

import React, { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import axios from "axios";
import TutoringCalendar from "@/components/calendar";
import { BASE_URL } from "@/app/constants/apiConstants";

export default function ParentCalendarPage() {
  const params = useParams();
  const parentId = params?.id;
  const [linkedChildren, setLinkedChildren] = useState([]);

  useEffect(() => {
    if (parentId) {
      axios
        .get(`${BASE_URL}/api/test/parentid_to_studentid/?parent_id=${parentId}`, {
          withCredentials: true,
        })
        .then((res) => {
          const ids = res.data?.studentid || [];
          setLinkedChildren(ids.map((id) => ({ id, name: `Student #${id}` })));
        })
        .catch(() => {});
    }
  }, [parentId]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-4">
      <TutoringCalendar
        role="parent"
        currentUserId={parentId}
        linkedChildren={linkedChildren}
        pageTitle="Children's Calendar"
        pageSubtitle="View your children's tutoring sessions and institute holidays."
      />
    </div>
  );
}
