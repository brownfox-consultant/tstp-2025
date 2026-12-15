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
  CalendarOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getSessionDayCategory,
  sortSessionsTodayUpcomingFirst,
  compareSessionsTodayUpcomingFirst,
  getSessionRowClassName,
  SESSION_TABLE_ROW_CLASS_OVERRIDES,
} from "@/utils/sessionListUtils";

const UPCOMING_WINDOW_DAYS = 2;

const STATUS_TAG_COLOR = {
  SCHEDULED: "processing",
  COMPLETED: "success",
  CANCELLED: "error",
  MISSED: "warning",
};

const FULL_DAY_MAP = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
};

function expandWeekdayAbbreviations(str) {
  return String(str || "").replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g, (m) => FULL_DAY_MAP[m] || m);
}

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/[\s_]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatCompactRepeatSchedule(rawPattern, timeRange) {
  const cleaned = String(rawPattern || "")
    .replace(/,\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s*-\s*\d{1,2}:\d{2}\s*(?:AM|PM)\s*$/i, "")
    .trim();

  let headline = cleaned || "Recurring";
  let note = "";

  if (/^Monthly \(Specific Dates\)\s*—\s*/i.test(cleaned)) {
    const body = cleaned.replace(/^Monthly \(Specific Dates\)\s*—\s*/i, "").trim();
    if (/,\s*last day in shorter months$/i.test(body)) {
      const daysPart = body.replace(/,\s*last day in shorter months$/i, "").replace(/^On\s+/i, "").trim();
      headline = `Monthly on ${daysPart}`;
      note = "Last day in shorter months";
    } else if (/,\s*skip missing days$/i.test(body)) {
      const daysPart = body.replace(/,\s*skip missing days$/i, "").replace(/^On\s+/i, "").trim();
      headline = `Monthly on ${daysPart}`;
      note = "Skips missing dates";
    } else {
      const daysPart = body.replace(/^On\s+/i, "").replace(/\s+of every month$/i, "").trim();
      headline = `Monthly on ${daysPart} of every month`;
    }
  } else if (/^Monthly \(Days of Week\)\s*—\s*/i.test(cleaned)) {
    const body = cleaned.replace(/^Monthly \(Days of Week\)\s*—\s*/i, "").replace(/^On\s+/i, "").trim();
    headline = `Monthly · ${expandWeekdayAbbreviations(body)}`;
  } else if (/^Monthly\s*—\s*/i.test(cleaned)) {
    const body = cleaned.replace(/^Monthly\s*—\s*/i, "").replace(/^On\s+/i, "").trim();
    headline = `Monthly · ${body.charAt(0).toUpperCase()}${body.slice(1)}`;
  } else if (/^Weekly\s*—\s*/i.test(cleaned)) {
    const body = cleaned.replace(/^Weekly\s*—\s*/i, "").trim();
    headline = expandWeekdayAbbreviations(body);
  } else if (/^Daily\s*—\s*/i.test(cleaned)) {
    headline = cleaned.replace(/^Daily\s*—\s*/i, "").trim();
  }

  return {
    headline: timeRange ? `${headline} · ${timeRange}` : headline,
    note,
  };
}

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

    const todayStart = dayjs().startOf("day");
    const result = [];
    for (const g of bySeries.values()) {
      g.occurrences = sortSessionsTodayUpcomingFirst(g.occurrences);
      const scheduledOccs = g.occurrences.filter((o) => o.status === "SCHEDULED");
      g.firstScheduled = scheduledOccs[0] || null;
      g.scheduledCount = scheduledOccs.length;
      g.todayCount = g.occurrences.filter(
        (o) => getSessionDayCategory(o) === "TODAY" && (o.status === "SCHEDULED" || o.status === "LIVE")
      ).length;
      g.liveElsewhereCount = g.occurrences.filter(
        (o) => o.status === "LIVE" && getSessionDayCategory(o) !== "TODAY"
      ).length;
      g.upcomingCount = scheduledOccs.filter((o) => {
        if (!o.start_at) return false;
        const diffDays = dayjs(o.start_at).startOf("day").diff(todayStart, "day");
        return diffDays >= 1 && diffDays <= UPCOMING_WINDOW_DAYS;
      }).length;
      g.futureScheduledCount = scheduledOccs.filter((o) => {
        if (!o.start_at) return true;
        const diffDays = dayjs(o.start_at).startOf("day").diff(todayStart, "day");
        return diffDays < 0 || diffDays > UPCOMING_WINDOW_DAYS;
      }).length;
      g.hasToday = g.occurrences.some(
        (o) => getSessionDayCategory(o) === "TODAY" && o.status !== "CANCELLED"
      );
      g.completedCount = g.occurrences.filter((o) => o.status === "COMPLETED").length;
      g.missedCount = g.occurrences.filter((o) => o.status === "MISSED").length;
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
      width: 85,
      render: (_, r) => (
        <span className="text-xs font-medium text-gray-700 whitespace-nowrap">
          {r._sequence} of {r._total}
        </span>
      ),
    },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, r) => (
        <span className="text-xs font-medium text-gray-700">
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
        <span className="text-xs font-medium text-gray-700 inline-flex items-center gap-1.5">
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
              <span className="text-xs font-medium text-gray-600 max-w-[260px] break-words">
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

          const repeatSchedule = formatCompactRepeatSchedule(
            g.pattern_label || repeatPatternOnly,
            timeRange
          );

          const courseSubject =
            g.course_name && g.subject_name
              ? `${g.course_name} · ${g.subject_name}`
              : g.course_name || g.subject_name || "";
          const normalizedTitle = (g.title || "").trim();
          const headingText = normalizedTitle || courseSubject || "Recurring Session";

          const topicSubtopic = g.topic_name
            ? `${g.topic_name}${g.subtopic_name ? ` / ${g.subtopic_name}` : ""}`
            : "";

          const dateRangeText =
            startStr && endStr
              ? `${startStr} → ${endStr}`
              : startStr
              ? `From ${startStr}`
              : "—";

          const legendSegments = [
            {
              key: "completed",
              label: "Completed",
              count: g.completedCount,
              barClass: "bg-emerald-500",
              dotClass: "bg-emerald-500",
            },
            {
              key: "today",
              label: "Today",
              count: g.todayCount,
              barClass: "bg-amber-400",
              dotClass: "bg-amber-400",
            },
            {
              key: "live",
              label: "Live",
              count: g.liveElsewhereCount,
              barClass: "bg-[#f59403]",
              dotClass: "bg-[#f59403]",
            },
            {
              key: "upcoming",
              label: "Upcoming",
              count: g.upcomingCount,
              barClass: "bg-indigo-500",
              dotClass: "bg-indigo-500",
            },
            {
              key: "missed",
              label: "Missed",
              count: g.missedCount,
              barClass: "bg-orange-500",
              dotClass: "bg-orange-500",
            },
            {
              key: "cancelled",
              label: "Cancelled",
              count: g.cancelledCount,
              barClass: "bg-rose-500",
              dotClass: "bg-rose-500",
            },
            {
              key: "scheduled",
              label: "Scheduled",
              count: g.futureScheduledCount,
              barClass: "bg-sky-500",
              dotClass: "bg-sky-500",
            },
          ].filter((seg) => seg.count > 0);

          const totalBarSlots = Math.max(
            legendSegments.reduce((acc, seg) => acc + seg.count, 0),
            1
          );

          const studentLabel = studentNames.length > 0 ? studentNames.join(", ") : "—";

          return (
            <div
              key={g.series_id}
              className={`rounded-xl border overflow-hidden transition-colors ${
                g.hasToday
                  ? "border-amber-300 bg-amber-50/20 hover:border-amber-400"
                  : "border-gray-200 bg-white hover:border-gray-300"
              }`}
            >
              <div className="px-4 py-3.5 space-y-3">
                {/* Top Header Row: Title, Course pill & Existing Action Buttons */}
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(g.series_id)}
                      className="mt-0.5 w-7 h-7 rounded-md border border-gray-200 bg-white hover:bg-gray-50 flex items-center justify-center text-gray-500 shrink-0 transition-colors"
                      title={isExpanded ? "Collapse sessions" : "Expand sessions"}
                    >
                      {isExpanded ? <DownOutlined className="text-[11px]" /> : <RightOutlined className="text-[11px]" />}
                    </button>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[15px] sm:text-base font-semibold text-gray-800 leading-snug">
                          {headingText}
                        </span>
                        {normalizedTitle && courseSubject && normalizedTitle.toLowerCase() !== courseSubject.toLowerCase().replace(" · ", " - ") && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-xs font-medium">
                            {courseSubject}
                          </span>
                        )}
                        {g.hasToday && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold">
                            Today
                          </span>
                        )}
                      </div>
                      {topicSubtopic && (
                        <div className="text-[13px] text-gray-500 leading-snug">
                          {topicSubtopic}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Keep Existing Button UI */}
                  <div className="flex flex-wrap items-center gap-2 lg:shrink-0 pl-10 lg:pl-0">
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

                {/* Single Clean 4-Column Details Strip (Full Visible, No Ellipsis) */}
                <div className="rounded-xl bg-gray-50/75 border border-gray-100 px-4 py-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-x-5 gap-y-3 items-start">
                  <div className="lg:col-span-2">
                    <div className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                      Format
                    </div>
                    <div className="text-[13px] font-medium text-gray-800 mt-1 flex items-center gap-1.5">
                      {g.mode === "ONLINE" ? (
                        <VideoCameraOutlined className="text-gray-400 shrink-0" />
                      ) : (
                        <EnvironmentOutlined className="text-gray-400 shrink-0" />
                      )}
                      <span>
                        {g.session_type === "ONE_TO_ONE" ? "1 on 1" : "Group"} ·{" "}
                        {g.mode === "ONLINE" ? "Online" : g.location || "Offline"}
                      </span>
                    </div>
                  </div>

                  <div className="lg:col-span-3">
                    <div className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                      Faculty
                    </div>
                    <div className="text-[13px] font-medium text-gray-800 mt-1 flex items-start gap-2">
                      <span className="w-6 h-6 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                        {getInitials(g.faculty_name)}
                      </span>
                      <span className="break-words leading-snug pt-0.5">
                        {g.faculty_name || "—"}
                      </span>
                    </div>
                  </div>

                  <div className="lg:col-span-3">
                    <div className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                      {g.session_type === "ONE_TO_ONE" ? "Student" : "Students"}
                    </div>
                    <div className="text-[13px] font-medium text-gray-800 mt-1 flex items-start gap-2">
                      <span className="w-6 h-6 rounded-full bg-blue-100 text-blue-700 text-[11px] font-semibold inline-flex items-center justify-center shrink-0">
                        {getInitials(studentNames[0])}
                      </span>
                      <span className="break-words leading-snug pt-0.5">
                        {studentLabel}
                      </span>
                    </div>
                  </div>

                  <div className="lg:col-span-4">
                    <div className="text-[11px] font-medium text-gray-400 uppercase tracking-wider">
                      Repeats
                    </div>
                    <div className="text-[13px] font-medium text-gray-800 mt-1 flex items-start gap-1.5">
                      <ClockCircleOutlined className="text-gray-400 shrink-0 mt-1" />
                      <span className="break-words leading-snug">
                        {repeatSchedule.headline}
                        {repeatSchedule.note ? ` (${repeatSchedule.note})` : ""}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Single Full Continuous Progress Bar + Today/Missed/Upcoming Legend & Date Range */}
                <div className="space-y-2 pt-0.5">
                  <div className="h-2 w-full rounded-full overflow-hidden bg-gray-100 flex">
                    {legendSegments.map((seg) => (
                      <Tooltip key={seg.key} title={`${seg.count} ${seg.label}`}>
                        <div
                          className={`h-full transition-all ${seg.barClass}`}
                          style={{ width: `${(seg.count / totalBarSlots) * 100}%` }}
                        />
                      </Tooltip>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      {legendSegments.map((seg) => (
                        <span key={seg.key} className="inline-flex items-center gap-1.5 font-medium text-gray-700">
                          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${seg.dotClass}`} />
                          <span>
                            {seg.count} {seg.label}
                          </span>
                        </span>
                      ))}
                      <span className="text-gray-500 font-medium">
                        {g.occurrences.length} of {g.total} sessions shown
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[13px] font-medium text-gray-700">
                      <CalendarOutlined className="text-gray-400" />
                      <span>{dateRangeText}</span>
                      {durMins ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-gray-100 text-gray-600 text-xs font-medium">
                          {durMins} mins
                        </span>
                      ) : null}
                    </div>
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
