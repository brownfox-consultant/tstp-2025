"use client";

import React, { useEffect, useState } from "react";
import { Button } from "antd";
import { BookOutlined, RightOutlined } from "@ant-design/icons";
import { useRouter } from "next/navigation";
import dayjs from "dayjs";
import { getHomeworkDashboardSummary } from "@/app/services/homeworkService";

export default function HomeworkDashboardAlert({ userId, role = "student" }) {
  const router = useRouter();
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    getHomeworkDashboardSummary()
      .then((res) => setSummary(res?.data || null))
      .catch(() => setSummary(null));
  }, []);

  if (!summary || (summary.total_action_count || 0) === 0) {
    return null;
  }

  const hasUrgent = (summary.overdue_count || 0) > 0 || (summary.resubmit_count || 0) > 0;
  const parts = [];
  if (summary.overdue_count > 0) parts.push(`${summary.overdue_count} overdue`);
  if (summary.resubmit_count > 0) parts.push(`${summary.resubmit_count} resubmission requested`);
  if (summary.due_soon_count > 0) parts.push(`${summary.due_soon_count} due within 48 hours`);
  if (summary.pending_count > 0 && summary.due_soon_count === 0) {
    parts.push(`${summary.pending_count} pending`);
  }

  return (
    <div
      className={`rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        hasUrgent
          ? "bg-amber-50 border-amber-300"
          : "bg-blue-50/70 border-blue-200"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
            hasUrgent ? "bg-amber-100 text-amber-700" : "bg-blue-100 text-[#0071BC]"
          }`}
        >
          <BookOutlined className="text-base" />
        </div>
        <div>
          <div className="text-sm font-semibold text-gray-900">
            Homework Pending ({summary.total_action_count})
          </div>
          <div className="text-xs text-gray-700 mt-0.5">
            {parts.join(" · ")}
            {summary.next_due ? (
              <>
                {" — Next due: "}
                <strong>{summary.next_due.title}</strong> ({dayjs(summary.next_due.due_at).format("MMM D, h:mm A")})
              </>
            ) : null}
          </div>
        </div>
      </div>

      <Button
        size="small"
        type="primary"
        className="bg-[#f59403] hover:bg-[#e08500] border-none shrink-0"
        onClick={() => router.push(`/tstp/${role}/${userId}/homework`)}
      >
        Open Homework <RightOutlined />
      </Button>
    </div>
  );
}
