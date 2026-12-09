"use client";

import React, { useMemo, useState } from "react";
import { Table, Tag, Button, Space, Tooltip, Empty, Spin, Pagination } from "antd";
import {
  SyncOutlined,
  EyeOutlined,
  EditOutlined,
  CloseCircleOutlined,
  VideoCameraOutlined,
  EnvironmentOutlined,
  DownOutlined,
  RightOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  sortSessionsTodayUpcomingFirst,
  compareSessionsTodayUpcomingFirst,
  getSessionRowClassName,
  SESSION_TABLE_ROW_CLASS_OVERRIDES,
} from "@/utils/sessionListUtils";

export default function RecurringSessionsGroupTable({
  sessions = [],
  seriesMap = {},
  loading = false,
  role = "admin",
  pagination = null,
  onViewSession,
  onEditSession,
  onCancelSession,
  onViewSeries,
}) {
  const [expandedSeries, setExpandedSeries] = useState({});

  const groups = useMemo(() => {
    const bySeries = new Map();
    for (const s of sessions) {
      const info = seriesMap[s.id];
      if (!info) continue;
      const sid = info.series_id;
      if (!bySeries.has(sid)) {
        bySeries.set(sid, {
          series_id: sid,
          total: info.total,
          pattern_label: info.pattern_label || "",
          start_date: info.start_date || null,
          end_date: info.end_date || null,
          duration_minutes: info.duration_minutes || s.duration_minutes || null,
          frequency: info.frequency || "",
          course_name: s.course_name || "",
          subject_name: s.subject_name || "",
          title: s.title || "",
          topic_name: s.topic_name || "",
          subtopic_name: s.subtopic_name || "",
          faculty_name: s.faculty_name || s.faculty?.name || s.faculty?.email || "",
          session_type: s.session_type,
          mode: s.mode,
          location: s.location,
          occurrences: [],
        });
      }
      bySeries.get(sid).occurrences.push({
        ...s,
        _sequence: info.sequence,
        _total: info.total,
      });
    }

    const result = [];
    for (const g of bySeries.values()) {
      g.occurrences = sortSessionsTodayUpcomingFirst(g.occurrences);
      const scheduledOccs = g.occurrences.filter((o) => o.status === "SCHEDULED");
      g.firstScheduled = scheduledOccs[0] || null;
      g.scheduledCount = scheduledOccs.length;
      g.completedCount = g.occurrences.filter((o) => o.status === "COMPLETED").length;
      g.cancelledCount = g.occurrences.filter((o) => o.status === "CANCELLED").length;
      result.push(g);
    }
    result.sort((a, b) => compareSessionsTodayUpcomingFirst(a.occurrences[0], b.occurrences[0]));
    return result;
  }, [sessions, seriesMap]);

  const isAdminOrFaculty = role === "admin" || role === "faculty";

  const toggleExpand = (seriesId) => {
    setExpandedSeries((prev) => ({ ...prev, [seriesId]: !prev[seriesId] }));
  };

  const childColumns = [
    {
      title: "#",
      key: "seq",
      width: 90,
      render: (_, r) => (
        <Tag color="purple" className="text-[11px] m-0">
          {r._sequence} of {r._total}
        </Tag>
      ),
    },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, r) => (
        <span className="text-xs font-medium text-gray-800">
          {dayjs(r.start_at).format("ddd, DD MMM YYYY · hh:mm A")} -{" "}
          {dayjs(r.end_at).format("hh:mm A")}
        </span>
      ),
    },
    {
      title: "Mode",
      key: "mode",
      filters: [
        { text: "Online", value: "ONLINE" },
        { text: "Offline", value: "OFFLINE" },
      ],
      filterSearch: true,
      onFilter: (value, record) => record.mode === value,
      sorter: (a, b) => (a.mode || "").localeCompare(b.mode || ""),
      render: (_, r) => (
        <span className="text-xs text-gray-700 inline-flex items-center gap-1">
          {r.mode === "ONLINE" ? (
            <VideoCameraOutlined className="text-blue-500" />
          ) : (
            <EnvironmentOutlined className="text-amber-500" />
          )}
          {r.mode === "ONLINE" ? "Online" : r.location || "Offline"}
        </span>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      filters: [
        { text: "SCHEDULED", value: "SCHEDULED" },
        { text: "COMPLETED", value: "COMPLETED" },
        { text: "CANCELLED", value: "CANCELLED" },
        { text: "MISSED", value: "MISSED" },
      ],
      filterSearch: true,
      onFilter: (value, record) => record.status === value,
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
      render: (st) => {
        const color =
          st === "SCHEDULED" ? "processing" : st === "COMPLETED" ? "success" : st === "CANCELLED" ? "error" : "warning";
        return <Tag color={color} className="uppercase font-semibold">{st}</Tag>;
      },
    },
    {
      title: "Session Actions",
      key: "occ_actions",
      align: "right",
      render: (_, r) => (
        <Space size="small">
          {onViewSession && (
            <Tooltip title="View Session">
              <Button size="small" icon={<EyeOutlined />} onClick={() => onViewSession(r)} />
            </Tooltip>
          )}
          {isAdminOrFaculty && r.status === "SCHEDULED" && onEditSession && (
            <Tooltip title="Edit This Session">
              <Button size="small" icon={<EditOutlined />} onClick={() => onEditSession(r, "THIS")} />
            </Tooltip>
          )}
          {r.status === "SCHEDULED" && onCancelSession && (
            <Tooltip title="Cancel This Session">
              <Button size="small" danger icon={<CloseCircleOutlined />} onClick={() => onCancelSession(r, "THIS")} />
            </Tooltip>
          )}
        </Space>
      ),
    },
  ];

  if (!loading && groups.length === 0 && !(pagination && pagination.total > 0)) {
    return (
      <div className="mt-4 bg-white rounded-2xl border border-gray-100 p-8">
        <Empty description="No recurring sessions found." />
      </div>
    );
  }

  return (
    <Spin spinning={loading}>
      <div className="mt-4 space-y-3">
        {groups.map((g) => {
          const isExpanded = Boolean(expandedSeries[g.series_id]);
          const sample = g.occurrences[0];
          const parts = sample?.participants || [];
          const studentNames = parts.map((p) => p.student_name || p.student_email).filter(Boolean);

          return (
            <div
              key={g.series_id}
              className="rounded-2xl border border-gray-200 bg-white shadow-sm overflow-hidden"
            >
              {/* Group Header */}
              <div className="px-4 py-3 hover:bg-gray-50/40 transition">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(g.series_id)}
                      className="w-7 h-7 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 flex items-center justify-center text-gray-600 flex-shrink-0"
                      title={isExpanded ? "Collapse sessions" : "Expand sessions"}
                    >
                      {isExpanded ? <DownOutlined className="text-[11px]" /> : <RightOutlined className="text-[11px]" />}
                    </button>

                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Tag color="purple" icon={<SyncOutlined />} className="m-0 font-semibold">
                          Recurring #{g.series_id}
                        </Tag>
                        {g.title && (
                          <span className="font-bold text-sm text-gray-900">
                            {g.title}
                          </span>
                        )}
                        <span className={g.title ? "text-xs text-gray-500 font-medium" : "font-semibold text-sm text-gray-900"}>
                          {g.course_name ? `${g.course_name} - ` : ""}{g.subject_name}
                        </span>
                        {g.topic_name && (
                          <Tag className="m-0 text-[11px] font-semibold bg-amber-50 border-amber-200 text-amber-800">
                            {g.topic_name}{g.subtopic_name ? ` / ${g.subtopic_name}` : ""}
                          </Tag>
                        )}
                      </div>
                      <div className="text-sm text-gray-600">
                        {g.session_type === "ONE_TO_ONE" ? "1 on 1 Session" : "Group Session"} ·{" "}
                        {g.mode === "ONLINE" ? "Online" : `Offline${g.location ? ` (${g.location})` : ""}`}
                        {g.faculty_name && <> · Faculty: <strong className="text-gray-700">{g.faculty_name}</strong></>}
                        {studentNames.length > 0 && <> · Students: <strong className="text-gray-700">{studentNames.join(", ")}</strong></>}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0 pl-10 lg:pl-0">
                    <div className="flex flex-wrap items-center gap-1 text-xs">
                      {g.scheduledCount > 0 && <Tag color="blue" className="m-0">{g.scheduledCount} Scheduled</Tag>}
                      {g.completedCount > 0 && <Tag color="green" className="m-0">{g.completedCount} Completed</Tag>}
                      {g.cancelledCount > 0 && <Tag color="red" className="m-0">{g.cancelledCount} Cancelled</Tag>}
                      <Tag className="m-0">{g.occurrences.length} of {g.total} shown</Tag>
                    </div>

                    <Space size="small">
                      {onViewSeries && (
                        <Tooltip title="View Recurring Sessions Details">
                          <Button
                            size="small"
                            icon={<EyeOutlined />}
                            onClick={() => onViewSeries(g.series_id)}
                          >
                            Details
                          </Button>
                        </Tooltip>
                      )}
                      {isAdminOrFaculty && g.firstScheduled && onEditSession && (
                        <Tooltip title="Edit all scheduled sessions in this group">
                          <Button
                            size="small"
                            icon={<EditOutlined />}
                            onClick={() => onEditSession(g.firstScheduled, "THIS_AND_FUTURE", true)}
                          >
                            Edit All
                          </Button>
                        </Tooltip>
                      )}
                      {isAdminOrFaculty && g.firstScheduled && onCancelSession && (
                        <Tooltip title="Cancel all remaining scheduled sessions">
                          <Button
                            size="small"
                            danger
                            icon={<CloseCircleOutlined />}
                            onClick={() => onCancelSession(g.firstScheduled, "THIS_AND_FUTURE", true)}
                          >
                            Cancel All
                          </Button>
                        </Tooltip>
                      )}
                    </Space>
                  </div>
                </div>

                {/* Full-Width Schedule Summary Strip */}
                {(() => {
                  const occsByDate = [...g.occurrences].sort(
                    (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime()
                  );
                  const startStr = g.start_date
                    ? dayjs(g.start_date).format("DD MMM YYYY")
                    : occsByDate[0]?.start_at
                    ? dayjs(occsByDate[0].start_at).format("DD MMM YYYY")
                    : null;
                  const endStr = g.end_date
                    ? dayjs(g.end_date).format("DD MMM YYYY")
                    : occsByDate[occsByDate.length - 1]?.start_at
                    ? dayjs(occsByDate[occsByDate.length - 1].start_at).format("DD MMM YYYY")
                    : null;
                  const durMins = g.duration_minutes || occsByDate[0]?.duration_minutes;
                  const firstOcc = occsByDate[0];
                  const timeRange =
                    firstOcc?.start_at && firstOcc?.end_at
                      ? `${dayjs(firstOcc.start_at).format("hh:mm A")} - ${dayjs(firstOcc.end_at).format("hh:mm A")}`
                      : "";
                  let displayPattern = g.pattern_label;
                  if (!displayPattern && occsByDate.length > 0) {
                    const dates = occsByDate.map((o) => dayjs(o.start_at));
                    const uniqueMonthDays = new Set(dates.map((d) => d.date()));
                    const uniqueMonths = new Set(dates.map((d) => d.format("YYYY-MM")));
                    if (uniqueMonths.size > 1 && uniqueMonthDays.size === 1) {
                      displayPattern = `Monthly (Specific Date) — On day ${dates[0].date()} of every month${timeRange ? `, ${timeRange}` : ""}`;
                    } else if (uniqueMonths.size > 1) {
                      displayPattern = `Monthly (Days of Week)${timeRange ? `, ${timeRange}` : ""}`;
                    } else {
                      const dayNames = [...new Set(dates.map((d) => d.format("ddd")))];
                      displayPattern =
                        dayNames.length === 7
                          ? `Daily — Every day${timeRange ? `, ${timeRange}` : ""}`
                          : `Weekly — Every ${dayNames.join(", ")}${timeRange ? `, ${timeRange}` : ""}`;
                    }
                  }

                  return (
                    <div className="mt-2 pl-10 flex flex-wrap items-center gap-2 text-[11px] text-gray-600">
                      {displayPattern && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200 font-medium">
                          <SyncOutlined className="text-[10px]" />
                          {displayPattern}
                        </span>
                      )}
                      {startStr && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-gray-50 text-gray-700 border border-gray-200">
                          <CalendarOutlined className="text-[10px] text-gray-500" />
                          Start: <strong className="text-gray-800">{startStr}</strong>
                        </span>
                      )}
                      {endStr && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-gray-50 text-gray-700 border border-gray-200">
                          <CalendarOutlined className="text-[10px] text-gray-500" />
                          End: <strong className="text-gray-800">{endStr}</strong>
                        </span>
                      )}
                      {durMins && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-gray-50 text-gray-700 border border-gray-200">
                          <ClockCircleOutlined className="text-[10px] text-gray-500" />
                          {durMins} mins
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Full-Width Expanded Child Table (No Blank Left Column) */}
              {isExpanded && (
                <div className="border-t border-gray-100 bg-slate-50/50 p-3">
                  <Table
                    dataSource={g.occurrences}
                    columns={childColumns}
                    rowKey="id"
                    size="small"
                    pagination={false}
                    rowClassName={getSessionRowClassName}
                    className={`tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!px-2 [&_.ant-table-thead>tr>th]:!px-2 [&_.ant-table]:!text-xs${SESSION_TABLE_ROW_CLASS_OVERRIDES}`}
                  />
                </div>
              )}
            </div>
          );
        })}
        {!loading && groups.length === 0 && pagination && pagination.total > 0 && (
          <div className="bg-white rounded-2xl border border-gray-100 p-8">
            <Empty description="No recurring sessions found on this page." />
          </div>
        )}
      </div>
      {pagination && pagination.total > 0 && (
        <div className="mt-4 flex justify-end">
          <Pagination
            size={pagination.size || "small"}
            current={pagination.current || 1}
            total={pagination.total}
            pageSize={pagination.pageSize || 15}
            showSizeChanger={false}
            onChange={pagination.onChange}
            showTotal={pagination.showTotal}
          />
        </div>
      )}
    </Spin>
  );
}
