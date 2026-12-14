"use client";

import React, { useMemo, useState } from "react";
import { Table, Tag, Button, Space, Tooltip, Empty, Spin, Pagination } from "antd";
import {
  EyeOutlined,
  EditOutlined,
  CloseCircleOutlined,
  VideoCameraOutlined,
  EnvironmentOutlined,
  DownOutlined,
  RightOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  sortSessionsTodayUpcomingFirst,
  compareSessionsTodayUpcomingFirst,
  getSessionRowClassName,
  SESSION_TABLE_ROW_CLASS_OVERRIDES,
} from "@/utils/sessionListUtils";

const STATUS_TAG_COLOR = {
  SCHEDULED: "processing",
  COMPLETED: "success",
  CANCELLED: "error",
  MISSED: "warning",
};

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
        <span className="text-sm font-bold text-gray-800 whitespace-nowrap">
          {r._sequence} of {r._total}
        </span>
      ),
    },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, r) => (
        <span className="text-sm font-semibold text-gray-900">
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
        <span className="text-sm font-medium text-gray-800 inline-flex items-center gap-1.5">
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
      render: (st, r) => {
        const color = STATUS_TAG_COLOR[st] || "default";
        return (
          <div className="flex flex-col items-start gap-1">
            <Tag color={color} className="uppercase font-semibold m-0">
              {st}
            </Tag>
            {st === "CANCELLED" && r?.cancel_reason ? (
              <span className="text-xs font-medium text-gray-600 truncate max-w-[240px]" title={r.cancel_reason}>
                {r.cancel_reason}
              </span>
            ) : null}
          </div>
        );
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
          {isAdminOrFaculty && r.status === "SCHEDULED" && onCancelSession && (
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
      <div className="mt-5 space-y-4">
        {groups.map((g) => {
          const isExpanded = Boolean(expandedSeries[g.series_id]);
          const sample = g.occurrences[0];
          const parts = sample?.participants || [];
          const studentNames = parts.map((p) => p.student_name || p.student_email).filter(Boolean);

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

          let repeatPatternOnly = "";
          if (g.pattern_label) {
            // Strip trailing ", HH:MM AM - HH:MM AM" from backend pattern_label so time appears cleanly in its own field
            repeatPatternOnly = g.pattern_label.replace(/,\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s*-\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s*$/i, "").trim();
          } else if (occsByDate.length > 0) {
            const dates = occsByDate.map((o) => dayjs(o.start_at));
            const uniqueMonthDays = new Set(dates.map((d) => d.date()));
            const uniqueMonths = new Set(dates.map((d) => d.format("YYYY-MM")));
            if (uniqueMonths.size > 1 && uniqueMonthDays.size === 1) {
              repeatPatternOnly = `Monthly (Specific Date) — Day ${dates[0].date()} of every month`;
            } else if (uniqueMonths.size > 1) {
              repeatPatternOnly = "Monthly (Days of Week)";
            } else {
              const dayNames = [...new Set(dates.map((d) => d.format("ddd")))];
              repeatPatternOnly =
                dayNames.length === 7
                  ? "Daily — Every day"
                  : `Weekly — Every ${dayNames.join(", ")}`;
            }
          }

          const courseSubject =
            g.course_name && g.subject_name
              ? `${g.course_name} - ${g.subject_name}`
              : g.course_name || g.subject_name || "";
          const normalizedTitle = (g.title || "").trim();
          const headingText = normalizedTitle || courseSubject || "Recurring Session";

          const subParts = [];
          if (
            normalizedTitle &&
            courseSubject &&
            normalizedTitle.toLowerCase() !== courseSubject.toLowerCase()
          ) {
            subParts.push(courseSubject);
          }
          if (g.topic_name) {
            subParts.push(`${g.topic_name}${g.subtopic_name ? ` / ${g.subtopic_name}` : ""}`);
          }

          const timeAndDurationText = [
            timeRange || null,
            durMins ? `${durMins} mins` : null,
          ]
            .filter(Boolean)
            .join(" · ");

          const dateRangeText =
            startStr && endStr
              ? `${startStr} – ${endStr}`
              : startStr
              ? `From ${startStr}`
              : "—";

          return (
            <div
              key={g.series_id}
              className="rounded-xl border border-gray-200 bg-white overflow-hidden transition-colors hover:border-gray-300"
            >
              {/* Primary Card Header */}
              <div className="px-5 py-4">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(g.series_id)}
                      className="mt-0.5 w-8 h-8 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 flex items-center justify-center text-gray-700 shrink-0 transition-colors"
                      title={isExpanded ? "Collapse sessions" : "Expand sessions"}
                    >
                      {isExpanded ? <DownOutlined className="text-xs" /> : <RightOutlined className="text-xs" />}
                    </button>

                    <div className="min-w-0 space-y-1">
                      <div className="text-base font-bold text-gray-900 leading-snug">
                        {headingText}
                      </div>
                      {subParts.length > 0 && (
                        <div className="text-sm font-bold text-gray-800 leading-snug">
                          {subParts.join(" · ")}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 lg:shrink-0 pl-11 lg:pl-0">
                    <div className="flex flex-wrap items-center gap-1.5 mr-1">
                      {g.scheduledCount > 0 && (
                        <Tag color="blue" className="m-0 font-semibold text-xs">
                          {g.scheduledCount} Scheduled
                        </Tag>
                      )}
                      {g.completedCount > 0 && (
                        <Tag color="green" className="m-0 font-semibold text-xs">
                          {g.completedCount} Completed
                        </Tag>
                      )}
                      {g.cancelledCount > 0 && (
                        <Tag color="red" className="m-0 font-semibold text-xs">
                          {g.cancelledCount} Cancelled
                        </Tag>
                      )}
                      <span className="text-xs font-semibold text-gray-700 ml-1">
                        {g.occurrences.length} of {g.total} shown
                      </span>
                    </div>

                    <Space size="small">
                      {onViewSeries && (
                        <Button
                          size="small"
                          icon={<EyeOutlined />}
                          onClick={() => onViewSeries(g.series_id)}
                        >
                          Details
                        </Button>
                      )}
                      {isAdminOrFaculty && g.firstScheduled && onEditSession && (
                        <Button
                          size="small"
                          icon={<EditOutlined />}
                          onClick={() => onEditSession(g.firstScheduled, "THIS_AND_FUTURE", true)}
                        >
                          Edit All
                        </Button>
                      )}
                      {isAdminOrFaculty && g.firstScheduled && onCancelSession && (
                        <Button
                          size="small"
                          danger
                          icon={<CloseCircleOutlined />}
                          onClick={() => onCancelSession(g.firstScheduled, "THIS_AND_FUTURE", true)}
                        >
                          Cancel All
                        </Button>
                      )}
                    </Space>
                  </div>
                </div>
              </div>

              {/* Clean Structured Details Grid */}
              <div className="px-5 py-3.5 border-t border-gray-200 bg-gray-50/50 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-3">
                <div>
                  <div className="text-xs font-semibold text-gray-600">Repeat Schedule</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5">
                    {repeatPatternOnly || "Recurring"}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-600">Time &amp; Duration</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5">
                    {timeAndDurationText || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-600">Date Range</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5">
                    {dateRangeText}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-600">Session Type &amp; Mode</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5">
                    {g.session_type === "ONE_TO_ONE" ? "1 on 1 Session" : "Group Session"} ·{" "}
                    {g.mode === "ONLINE" ? "Online" : `Offline${g.location ? ` (${g.location})` : ""}`}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-600">Faculty</div>
                  <div className="text-sm font-bold text-gray-900 mt-0.5 truncate" title={g.faculty_name || ""}>
                    {g.faculty_name || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-600">
                    {g.session_type === "ONE_TO_ONE" ? "Student" : "Students"}
                  </div>
                  <div
                    className="text-sm font-bold text-gray-900 mt-0.5 truncate"
                    title={studentNames.join(", ")}
                  >
                    {studentNames.length > 0 ? studentNames.join(", ") : "—"}
                  </div>
                </div>
              </div>

              {/* Expanded Occurrences Table */}
              {isExpanded && (
                <div className="border-t border-gray-200 bg-white px-5 py-4">
                  <Table
                    dataSource={g.occurrences}
                    columns={childColumns}
                    rowKey="id"
                    size="small"
                    pagination={false}
                    rowClassName={getSessionRowClassName}
                    className={`tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2.5 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!px-3 [&_.ant-table-thead>tr>th]:!px-3 [&_.ant-table]:!text-sm${SESSION_TABLE_ROW_CLASS_OVERRIDES}`}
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
