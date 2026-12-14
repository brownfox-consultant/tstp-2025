"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Empty, Skeleton, Tag } from "antd";
import { ReloadOutlined, TeamOutlined } from "@ant-design/icons";
import {
  getParentChildStarEntries,
  getParentChildStars,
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
                  {(child.courses || []).slice(0, 1).map((c) => (
                    <Tag key={c.id} className="m-0 text-xs">
                      {c.name}
                    </Tag>
                  ))}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <StudentStarsView
        summaryData={childSummary}
        fetchEntriesFn={fetchChildEntries}
        loading={detailLoading}
        onRetry={() => loadSelectedChild(selectedChildId)}
        title={`Leaderboard Gamification — ${childSummary?.student_name || "Student"}`}
        subtitle="Track earned stars, milestones, and test achievements."
      />
    </div>
  );
}
