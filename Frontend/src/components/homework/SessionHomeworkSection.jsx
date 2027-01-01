"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Button, Tag } from "antd";
import { BookOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useParams, useRouter } from "next/navigation";
import { getHomeworkList, getHomeworkMeta } from "@/app/services/homeworkService";
import HomeworkAssignModal from "./HomeworkAssignModal";
import { HOMEWORK_STATUS_META, SUBMISSION_STATUS_META } from "./homeworkUtils";

export default function SessionHomeworkSection({ session, role = "faculty" }) {
  const router = useRouter();
  const { id } = useParams();
  const [items, setItems] = useState([]);
  const [meta, setMeta] = useState(null);
  const [allowed, setAllowed] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);

  const canAssign = role === "admin" || role === "faculty";

  const loadLinkedHomework = useCallback(async () => {
    if (!session?.id) return;
    try {
      const res = await getHomeworkList({ session_id: session.id });
      setItems(res?.data?.results || []);
      setAllowed(true);
    } catch {
      // Backdoor gate or unavailable -> keep hidden
      setAllowed(false);
    }
  }, [session?.id]);

  useEffect(() => {
    loadLinkedHomework();
  }, [loadLinkedHomework]);

  const handleOpenAssign = async () => {
    if (!meta) {
      try {
        const res = await getHomeworkMeta();
        setMeta(res?.data || null);
      } catch {
        // ignore
      }
    }
    setAssignOpen(true);
  };

  if (!session?.id || !allowed) {
    return null;
  }

  const presetSession = {
    id: session.id,
    course_subject_id: session.course_subject_id || session.course_subject,
    topic_id: session.topic_id || session.topic,
    subtopic_id: session.subtopic_id || session.subtopic,
    faculty_id: session.faculty_id || session.faculty,
    participant_ids: (session.participants || [])
      .filter((p) => p.status === "BOOKED" || !p.status)
      .map((p) => p.student_id || p.student)
      .filter(Boolean),
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-gray-800 flex items-center gap-2 m-0">
            <BookOutlined className="text-[#F59403]" /> Session Homework
          </h3>
          <p className="text-xs text-gray-500 m-0 mt-0.5">
            Homework assigned from or linked to this session
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="small"
            onClick={() => router.push(`/tstp/${role}/${id}/homework`)}
          >
            Open Homework Tab
          </Button>
          {canAssign && (
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              className="bg-[#f59403] hover:bg-[#e08500] border-none"
              onClick={handleOpenAssign}
            >
              Assign Homework
            </Button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="text-xs text-gray-500 py-2">
          No homework linked to this session yet.
        </div>
      ) : (
        <div className="space-y-2">
          {items.map((hw) => {
            const statusObj = canAssign
              ? HOMEWORK_STATUS_META[hw.status] || { label: hw.status, color: "default" }
              : SUBMISSION_STATUS_META[hw.submission?.display_status || "PENDING"] || {
                  label: hw.submission?.display_status || "Pending",
                  color: "default",
                };
            return (
              <div
                key={hw.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border border-gray-100 bg-gray-50/70"
              >
                <div>
                  <div className="font-semibold text-sm text-gray-900">{hw.title}</div>
                  <div className="text-xs text-gray-600">
                    {hw.due_at ? `Due: ${dayjs(hw.due_at).format("MMM D, YYYY h:mm A")}` : "No deadline"}
                    {canAssign && hw.stats
                      ? ` · ${hw.stats.submitted + hw.stats.graded}/${hw.stats.total} submitted`
                      : ""}
                  </div>
                </div>
                <Tag color={statusObj.color} className="m-0 w-fit">
                  {statusObj.label}
                </Tag>
              </div>
            );
          })}
        </div>
      )}

      {canAssign && (
        <HomeworkAssignModal
          open={assignOpen}
          onClose={() => setAssignOpen(false)}
          onSaved={loadLinkedHomework}
          meta={meta}
          role={role}
          presetSession={presetSession}
        />
      )}
    </div>
  );
}
