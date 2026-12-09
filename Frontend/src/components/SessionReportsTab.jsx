"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, Segmented, Spin, Table } from "antd";
import { getSessionOverview } from "@/app/services/tutoringService";
import { buildOverviewParams } from "@/components/SessionOverviewTab";

const formatDuration = (mins) => {
  const m = Number(mins || 0);
  if (m <= 0) return "0m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
};

export default function SessionReportsTab({
  role = "ADMIN",
  monthValue = "6m",
  search = "",
  reportType = "COURSE",
  onReportTypeChange,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);

  const fetchReports = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const params = buildOverviewParams(monthValue);
      const res = await getSessionOverview(params);
      if (requestIdRef.current !== reqId) return;
      setData(res.data || null);
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      console.error("Failed to load session analytics:", err);
      setData(null);
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [monthValue]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  const summary = data?.summary || {
    total: 0,
    completed: 0,
    scheduled: 0,
    missed: 0,
    cancelled: 0,
    one_to_one: 0,
    group: 0,
    online: 0,
    offline: 0,
    total_minutes: 0,
  };

  const activeSessionsCount = Math.max(0, summary.total - summary.cancelled);
  const overallCompletion =
    activeSessionsCount > 0 ? Math.round((summary.completed / activeSessionsCount) * 100) : 0;

  const q = search.trim().toLowerCase();

  const facultyRows = useMemo(() => {
    const rows = data?.reports?.by_faculty || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.faculty_name || "").toLowerCase().includes(q) ||
        (r.faculty_email || "").toLowerCase().includes(q)
    );
  }, [data?.reports?.by_faculty, q]);

  const courseRows = useMemo(() => {
    const rows = data?.reports?.by_course_subject || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.course_name || "").toLowerCase().includes(q) ||
        (r.subject_name || "").toLowerCase().includes(q)
    );
  }, [data?.reports?.by_course_subject, q]);

  const studentRows = useMemo(() => {
    const rows = data?.reports?.by_student || [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.student_name || "").toLowerCase().includes(q) ||
        (r.student_email || "").toLowerCase().includes(q)
    );
  }, [data?.reports?.by_student, q]);

  const facultyColumns = [
    {
      title: "Faculty",
      key: "faculty",
      render: (_, r) => (
        <div>
          <div className="font-medium text-gray-900">{r.faculty_name}</div>
          {r.faculty_email && <div className="text-xs text-gray-500">{r.faculty_email}</div>}
        </div>
      ),
    },
    {
      title: "Total Sessions",
      dataIndex: "total",
      key: "total",
      align: "right",
      sorter: (a, b) => a.total - b.total,
      render: (v) => <span className="font-semibold tabular-nums text-gray-900">{v}</span>,
    },
    {
      title: "1 on 1",
      dataIndex: "one_to_one",
      key: "one_to_one",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v}</span>,
    },
    {
      title: "Group",
      dataIndex: "group",
      key: "group",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v}</span>,
    },
    {
      title: "Completed",
      dataIndex: "completed",
      key: "completed",
      align: "right",
      render: (v) => <span className="tabular-nums text-emerald-700 font-medium">{v}</span>,
    },
    {
      title: "Scheduled",
      dataIndex: "scheduled",
      key: "scheduled",
      align: "right",
      render: (v) => <span className="tabular-nums text-[#d97706] font-medium">{v}</span>,
    },
    {
      title: "Cancelled",
      dataIndex: "cancelled",
      key: "cancelled",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-500">{v}</span>,
    },
    {
      title: "Total Duration",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      sorter: (a, b) => a.total_minutes - b.total_minutes,
      render: (v) => <span className="tabular-nums font-medium text-gray-800">{formatDuration(v)}</span>,
    },
    {
      title: "Completion Rate",
      dataIndex: "completion_rate",
      key: "completion_rate",
      align: "right",
      render: (v, r) => (
        <span className="font-semibold text-gray-900 tabular-nums">
          {r.total - r.cancelled > 0 ? `${v}%` : "-"}
        </span>
      ),
    },
  ];

  const courseColumns = [
    {
      title: "Course",
      dataIndex: "course_name",
      key: "course_name",
      render: (v) => <span className="font-medium text-gray-900">{v}</span>,
    },
    {
      title: "Subject",
      dataIndex: "subject_name",
      key: "subject_name",
      render: (v) => <span className="text-gray-700">{v}</span>,
    },
    {
      title: "Total Sessions",
      dataIndex: "total",
      key: "total",
      align: "right",
      sorter: (a, b) => a.total - b.total,
      render: (v) => <span className="font-semibold tabular-nums text-gray-900">{v}</span>,
    },
    {
      title: "1 on 1",
      dataIndex: "one_to_one",
      key: "one_to_one",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v}</span>,
    },
    {
      title: "Group",
      dataIndex: "group",
      key: "group",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v}</span>,
    },
    {
      title: "Completed",
      dataIndex: "completed",
      key: "completed",
      align: "right",
      render: (v) => <span className="tabular-nums text-emerald-700 font-medium">{v}</span>,
    },
    {
      title: "Scheduled",
      dataIndex: "scheduled",
      key: "scheduled",
      align: "right",
      render: (v) => <span className="tabular-nums text-[#d97706] font-medium">{v}</span>,
    },
    {
      title: "Cancelled",
      dataIndex: "cancelled",
      key: "cancelled",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-500">{v}</span>,
    },
    {
      title: "Total Duration",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      sorter: (a, b) => a.total_minutes - b.total_minutes,
      render: (v) => <span className="tabular-nums font-medium text-gray-800">{formatDuration(v)}</span>,
    },
  ];

  const studentColumns = [
    {
      title: "Student",
      key: "student",
      render: (_, r) => (
        <div>
          <div className="font-medium text-gray-900">{r.student_name}</div>
          {r.student_email && <div className="text-xs text-gray-500">{r.student_email}</div>}
        </div>
      ),
    },
    {
      title: "Booked Sessions",
      dataIndex: "total_sessions",
      key: "total_sessions",
      align: "right",
      sorter: (a, b) => a.total_sessions - b.total_sessions,
      render: (v) => <span className="font-semibold tabular-nums text-gray-900">{v}</span>,
    },
    {
      title: "Completed",
      dataIndex: "completed_sessions",
      key: "completed_sessions",
      align: "right",
      render: (v) => <span className="tabular-nums text-emerald-700 font-medium">{v}</span>,
    },
    {
      title: "Upcoming",
      dataIndex: "upcoming_sessions",
      key: "upcoming_sessions",
      align: "right",
      render: (v) => <span className="tabular-nums text-[#d97706] font-medium">{v}</span>,
    },
    {
      title: "Cancelled",
      dataIndex: "cancelled_sessions",
      key: "cancelled_sessions",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-500">{v}</span>,
    },
    {
      title: "Total Duration",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      sorter: (a, b) => a.total_minutes - b.total_minutes,
      render: (v) => <span className="tabular-nums font-medium text-gray-800">{formatDuration(v)}</span>,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={reportType}
          onChange={(val) => onReportTypeChange?.(val)}
          options={[
            { label: "Course & Subject", value: "COURSE" },
            ...(role !== "FACULTY"
              ? [{
                  label: role === "STUDENT" || role === "PARENT" ? "My Activity" : "Student Activity",
                  value: "STUDENT",
                }]
              : []),
            ...(role !== "STUDENT" ? [{ label: "Faculty Summary", value: "FACULTY" }] : []),
          ]}
        />
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-semibold text-gray-900">Total Sessions</div>
          <div className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
            {summary.total}
          </div>
          <div className="text-[11px] font-semibold text-gray-900 tabular-nums">
            {formatDuration(summary.total_minutes)} total
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-semibold text-gray-900">Session Format</div>
          <div className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
            {summary.one_to_one} / {summary.group}
          </div>
          <div className="text-[11px] font-semibold text-gray-900">1 on 1 / Group</div>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-semibold text-gray-900">Delivery Mode</div>
          <div className="text-xl font-bold text-gray-900 mt-0.5 tabular-nums">
            {summary.online} / {summary.offline}
          </div>
          <div className="text-[11px] font-semibold text-gray-900">Online / Offline</div>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl px-4 py-3">
          <div className="text-xs font-semibold text-gray-900">Completion Rate</div>
          <div className="text-xl font-bold text-emerald-700 mt-0.5 tabular-nums">
            {overallCompletion}%
          </div>
          <div className="text-[11px] font-semibold text-gray-900 tabular-nums">
            {summary.completed} of {activeSessionsCount} active
          </div>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
        {loading && !data ? (
          <div className="py-16 flex justify-center">
            <Spin size="large" />
          </div>
        ) : reportType === "FACULTY" ? (
          <Table
            columns={facultyColumns}
            dataSource={facultyRows}
            rowKey="faculty_id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No faculty analytics data found." /> }}
          />
        ) : reportType === "COURSE" ? (
          <Table
            columns={courseColumns}
            dataSource={courseRows}
            rowKey="course_subject_id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No course analytics data found." /> }}
          />
        ) : (
          <Table
            columns={studentColumns}
            dataSource={studentRows}
            rowKey="student_id"
            size="small"
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: <Empty description="No student analytics data found." /> }}
          />
        )}
      </div>
    </div>
  );
}
