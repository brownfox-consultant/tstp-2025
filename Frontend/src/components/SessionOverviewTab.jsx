"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Empty, Spin, Table } from "antd";
import dayjs from "dayjs";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSessionOverview } from "@/app/services/tutoringService";

const formatMonthShort = (ym) => {
  const d = dayjs(`${ym}-01`);
  return d.isValid() ? d.format("MMM YY") : ym;
};

const formatMonthFull = (ym) => {
  const d = dayjs(`${ym}-01`);
  return d.isValid() ? d.format("MMM YYYY") : ym;
};

const formatDuration = (mins) => {
  const m = Number(mins || 0);
  if (m <= 0) return "0m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
};

function SessionsTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-md px-3 py-2 text-xs min-w-[165px]">
      <div className="font-semibold text-gray-800 mb-1.5">{formatMonthFull(row.month)}</div>
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#0f766e]" />
            Completed
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">{row.completed}</span>
        </div>
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#f59403]" />
            Scheduled
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">{row.scheduled}</span>
        </div>
        {row.missed > 0 && (
          <div className="flex items-center justify-between gap-4 text-gray-600">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#64748b]" />
              Missed
            </span>
            <span className="font-semibold text-gray-900 tabular-nums">{row.missed}</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-4 text-gray-600">
          <span className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#cbd5e1]" />
            Cancelled
          </span>
          <span className="font-semibold text-gray-900 tabular-nums">{row.cancelled}</span>
        </div>
      </div>
    </div>
  );
}

function DurationTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-md px-3 py-2 text-xs min-w-[175px]">
      <div className="font-semibold text-gray-800 mb-1">{formatMonthFull(row.month)}</div>
      <div className="flex items-center justify-between gap-4 text-gray-600">
        <span className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-[#f59403]" />
          Total Duration
        </span>
        <span className="font-semibold text-gray-900 tabular-nums">{row.total_minutes}m</span>
      </div>
      <div className="flex items-center justify-between gap-4 text-gray-600 mt-0.5">
        <span>Completed</span>
        <span className="font-semibold text-gray-900 tabular-nums">{row.completed_minutes}m</span>
      </div>
    </div>
  );
}

export function buildOverviewParams(monthValue = "6m", facultyId = undefined, studentId = undefined) {
  const params = {};
  if (typeof monthValue === "string" && monthValue.startsWith("month:")) {
    params.month = monthValue.slice(6);
  } else {
    params.period = monthValue || "6m";
  }
  if (facultyId) params.faculty_id = facultyId;
  if (studentId) params.student_id = studentId;
  return params;
}

export default function SessionOverviewTab({
  role = "ADMIN",
  monthValue = "6m",
  facultyId = undefined,
  studentId = undefined,
  onFilterOptionsLoaded,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const requestIdRef = useRef(0);

  const fetchOverview = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const params = buildOverviewParams(monthValue, facultyId, studentId);
      const res = await getSessionOverview(params);
      if (requestIdRef.current !== reqId) return;
      setData(res.data || null);
      if (res.data?.filter_options && onFilterOptionsLoaded) {
        onFilterOptionsLoaded(res.data.filter_options);
      }
    } catch (err) {
      if (requestIdRef.current !== reqId) return;
      console.error("Failed to load session overview:", err);
      setData(null);
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [monthValue, facultyId, studentId, onFilterOptionsLoaded]);

  useEffect(() => {
    fetchOverview();
  }, [fetchOverview]);

  const chartDataAsc = useMemo(() => {
    return (data?.months || []).map((m) => ({
      ...m,
      label: formatMonthShort(m.month),
    }));
  }, [data?.months]);

  const tableRowsDesc = useMemo(() => {
    return [...(data?.months || [])]
      .sort((a, b) => b.month.localeCompare(a.month))
      .map((m) => {
        const active = m.total - m.cancelled;
        const rate = active > 0 ? Math.round((m.completed / active) * 100) : 0;
        return { ...m, key: m.month, completion_rate: rate };
      });
  }, [data?.months]);

  const summary = data?.summary || {
    total: 0,
    completed: 0,
    scheduled: 0,
    missed: 0,
    cancelled: 0,
    one_to_one: 0,
    group: 0,
    total_minutes: 0,
    completed_minutes: 0,
  };

  const leftColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-medium text-gray-800">{formatMonthFull(m)}</span>,
    },
    {
      title: "Sessions",
      dataIndex: "total",
      key: "total",
      align: "right",
      render: (v) => <span className="tabular-nums font-semibold text-gray-900">{v}</span>,
    },
    {
      title: "1 on 1",
      dataIndex: "one_to_one",
      key: "one_to_one",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v || "-"}</span>,
    },
    {
      title: "Group",
      dataIndex: "group",
      key: "group",
      align: "right",
      render: (v) => <span className="tabular-nums text-gray-600">{v || "-"}</span>,
    },
    {
      title: "Duration",
      dataIndex: "total_minutes",
      key: "total_minutes",
      align: "right",
      render: (v) => (
        <span className="tabular-nums font-medium text-gray-800">
          {v > 0 ? `${v}m` : "-"}
        </span>
      ),
    },
  ];

  const rightColumns = [
    {
      title: "Month",
      dataIndex: "month",
      key: "month",
      render: (m) => <span className="font-medium text-gray-800">{formatMonthFull(m)}</span>,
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
      title: "Completion",
      dataIndex: "completion_rate",
      key: "completion_rate",
      align: "right",
      render: (v, r) => (
        <span className="tabular-nums font-semibold text-gray-800">
          {r.total - r.cancelled > 0 ? `${v}%` : "-"}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      {loading && !data ? (
        <div className="py-16 flex justify-center">
          <Spin size="large" />
        </div>
      ) : !data || chartDataAsc.length === 0 ? (
        <div className="py-14 bg-white border border-gray-200 rounded-xl">
          <Empty description="No session overview data available." />
        </div>
      ) : (
        <>
          {/* KPI Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">All Sessions</div>
              <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                {summary.total}
              </div>
              <div className="text-[11px] font-semibold text-gray-900 mt-0.5 tabular-nums">
                {summary.one_to_one} 1 on 1 · {summary.group} Group
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Completed</div>
              <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {summary.completed}
              </div>
              <div className="text-[11px] font-semibold text-gray-900 mt-0.5 tabular-nums">
                {formatDuration(summary.completed_minutes)} completed
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Scheduled</div>
              <div className="text-2xl font-bold text-[#d97706] mt-1 tabular-nums">
                {summary.scheduled}
              </div>
              {summary.cancelled > 0 && (
                <div className="text-[11px] font-semibold text-gray-900 mt-0.5 tabular-nums">
                  {summary.cancelled} cancelled
                </div>
              )}
            </div>

            <div className="bg-white border border-gray-200 rounded-xl px-4 py-3.5">
              <div className="text-xs font-semibold text-gray-900">Duration</div>
              <div className="text-2xl font-bold text-gray-900 mt-1 tabular-nums">
                {summary.total_minutes}m
              </div>
              {summary.total_minutes >= 60 && (
                <div className="text-[11px] font-semibold text-gray-900 mt-0.5 tabular-nums">
                  {formatDuration(summary.total_minutes)}
                </div>
              )}
            </div>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="text-sm font-semibold text-gray-900">Sessions</span>
                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-gray-900">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#0f766e]" />
                    Completed
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#f59403]" />
                    Scheduled
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#cbd5e1]" />
                    Cancelled
                  </span>
                </div>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartDataAsc} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip content={<SessionsTooltip />} cursor={{ fill: "#f8fafc" }} />
                    <Bar dataKey="completed" stackId="s" fill="#0f766e" maxBarSize={44} />
                    <Bar dataKey="scheduled" stackId="s" fill="#f59403" maxBarSize={44} />
                    <Bar dataKey="missed" stackId="s" fill="#64748b" maxBarSize={44} />
                    <Bar
                      dataKey="cancelled"
                      stackId="s"
                      fill="#cbd5e1"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white border border-gray-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-semibold text-gray-900">Duration (Minutes)</span>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                  <span className="w-2 h-2 rounded-full bg-[#f59403]" />
                  Total Minutes
                </span>
              </div>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartDataAsc} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: "#111827", fontWeight: 600 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <RechartsTooltip content={<DurationTooltip />} cursor={{ fill: "#f8fafc" }} />
                    <Bar
                      dataKey="total_minutes"
                      fill="#f59403"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={44}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Monthly Breakdown Tables Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
              <Table
                columns={leftColumns}
                dataSource={tableRowsDesc}
                rowKey="key"
                pagination={false}
                size="small"
              />
            </div>

            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden [&_.ant-table-tbody>tr:last-child>td]:border-b-0">
              <Table
                columns={rightColumns}
                dataSource={tableRowsDesc}
                rowKey="key"
                pagination={false}
                size="small"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
