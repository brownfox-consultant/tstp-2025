"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Empty, Modal, Skeleton, Tag, Tooltip } from "antd";
import { ReloadOutlined, TeamOutlined } from "@ant-design/icons";
import {
  getParentChildRedemptions,
  getParentChildStarEntries,
  getParentChildStars,
  getParentChildTopScorerWeeklyHistory,
  getParentChildrenStars,
} from "@/app/services/starsService";
import StudentStarsView from "./StudentStarsView";

export default function ParentStarsView() {
  const [children, setChildren] = useState([]);
  const [selectedChildId, setSelectedChildId] = useState(null);
  const [childSummary, setChildSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState(null);
  const [courseDetailChild, setCourseDetailChild] = useState(null);

  const loadChildren = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getParentChildrenStars();
      const list = res?.data?.children || [];
      setChildren(list);
      if (list.length > 0) {
        setSelectedChildId((prev) =>
          prev && list.some((c) => c.student_id === prev) ? prev : list[0].student_id
        );
      } else {
        setSelectedChildId(null);
        setChildSummary(null);
      }
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load linked children's stars.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadChildren();
  }, [loadChildren]);

  const loadSelectedChild = useCallback(async (studentId) => {
    if (!studentId) return;
    setDetailLoading(true);
    try {
      const res = await getParentChildStars(studentId);
      setChildSummary(res?.data || null);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load student's stars.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedChildId) {
      loadSelectedChild(selectedChildId);
    }
  }, [selectedChildId, loadSelectedChild]);

  const fetchChildEntries = useCallback(
    (params) => getParentChildStarEntries(selectedChildId, params),
    [selectedChildId]
  );

  const fetchChildRedemptions = useCallback(
    () => getParentChildRedemptions(selectedChildId),
    [selectedChildId]
  );

  const fetchChildLeaderboardHistory = useCallback(
    (params) => getParentChildTopScorerWeeklyHistory(selectedChildId, params),
    [selectedChildId]
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton active paragraph={{ rows: 5 }} />
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message="Unable to load stars"
        description={error}
        action={
          <Button size="small" icon={<ReloadOutlined />} onClick={loadChildren}>
            Retry
          </Button>
        }
      />
    );
  }

  if (children.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-8">
        <Empty
          description="No linked students found for this parent account."
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {children.length > 1 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
          <div className="text-xs font-semibold text-gray-800 mb-2 flex items-center gap-1.5">
            <TeamOutlined aria-hidden="true" />
            <span>Select child</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {children.map((child) => {
              const isSelected = child.student_id === selectedChildId;
              return (
                <button
                  key={child.student_id}
                  type="button"
                  onClick={() => setSelectedChildId(child.student_id)}
                  className={`px-3.5 py-2 rounded-lg text-sm font-medium border transition cursor-pointer flex items-center gap-2 ${
                    isSelected
                      ? "bg-[#f59403] border-[#f59403] text-white font-semibold shadow-sm"
                      : "bg-white border-gray-200 text-gray-800 hover:bg-gray-50"
                  }`}
                >
                  <span>{child.student_name}</span>
                  {(child.courses || []).length === 1 && (
                    <Tag className="m-0 text-xs">{child.courses[0].name}</Tag>
                  )}
                  {(child.courses || []).length >= 2 && (
                    <span className="inline-flex items-center gap-1.5">
                      <Tag className="m-0 text-xs">{child.courses[0].name}</Tag>
                      <Tooltip title={`Click to view all ${child.courses.length} courses`}>
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCourseDetailChild(child);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              e.stopPropagation();
                              setCourseDetailChild(child);
                            }
                          }}
                          className="inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold bg-orange-50 text-[#f59403] border border-orange-200 hover:bg-orange-100 transition cursor-pointer shrink-0"
                        >
                          +{child.courses.length - 1} more
                        </span>
                      </Tooltip>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <StudentStarsView
        summaryData={childSummary}
        fetchEntriesFn={fetchChildEntries}
        fetchRedemptionsFn={fetchChildRedemptions}
        fetchLeaderboardHistoryFn={fetchChildLeaderboardHistory}
        showTopScorerBoard={true}
        boardRole="parent"
        loading={detailLoading}
        onRetry={() => loadSelectedChild(selectedChildId)}
        title={`Leaderboard Gamification — ${childSummary?.student_name || "Student"}`}
        subtitle="Track earned stars, milestones, and test achievements."
      />

      {/* Enrolled Courses Details Popup */}
      <Modal
        open={Boolean(courseDetailChild)}
        onCancel={() => setCourseDetailChild(null)}
        footer={null}
        width={480}
        centered
        destroyOnClose
        title={
          courseDetailChild && (
            <div className="flex items-center gap-2 pr-6">
              <span className="font-semibold text-gray-800">
                {courseDetailChild.student_name || "Student"}
              </span>
              <Tag color="green" className="m-0 capitalize">
                Student
              </Tag>
              <span className="text-xs font-normal text-gray-500">
                Enrolled Courses ({courseDetailChild.courses?.length || 0})
              </span>
            </div>
          )
        }
      >
        {courseDetailChild && (
          <div className="max-h-[360px] overflow-y-auto space-y-2 pt-2">
            {(courseDetailChild.courses || []).map((c, idx) => (
              <div
                key={c.id ?? idx}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-gray-100 bg-gray-50/70"
              >
                <span className="text-sm font-semibold text-gray-800">{c.name}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
