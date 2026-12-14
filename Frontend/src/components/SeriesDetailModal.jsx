"use client";

import React, { useEffect, useState } from "react";
import { Modal, Spin, Tag, Table, Alert } from "antd";
import dayjs from "dayjs";
import { getSeriesDetail } from "@/app/services/tutoringService";

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formatOrdinalDay(day) {
  const value = Number(day);
  const lastTwoDigits = value % 100;
  const suffix =
    lastTwoDigits >= 11 && lastTwoDigits <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[value % 10] || "th");
  return `${value}${suffix}`;
}

function formatDayList(days) {
  const labels = days.map(formatOrdinalDay);
  if (labels.length < 2) return labels[0] || "";
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

export default function SeriesDetailModal({ open, seriesId, onClose }) {
  const [loading, setLoading] = useState(false);
  const [series, setSeries] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || !seriesId) return;
    setLoading(true);
    setError(null);
    getSeriesDetail(seriesId)
      .then((res) => setSeries(res.data))
      .catch((err) => {
        setError(err?.response?.data?.detail || "Failed to load recurring sessions.");
      })
      .finally(() => setLoading(false));
  }, [open, seriesId]);

  const formatRule = (s) => {
    if (!s) return "";
    if (s.frequency === "WEEKLY") {
      const sorted = [...(s.weekdays || [])].sort((a, b) => a - b);
      if (sorted.length === 7) {
        return `Daily at ${s.start_time}`;
      }
      const days = sorted.map((d) => WEEKDAY_NAMES[d] || d).join(", ");
      return `Weekly (${days}) at ${s.start_time}`;
    }
    if (s.month_week_ordinal !== null && s.month_week_ordinal !== undefined) {
      const ordMap = { 1: "First", 2: "Second", 3: "Third", 4: "Fourth", "-1": "Last" };
      const days = (s.weekdays || []).map((d) => WEEKDAY_NAMES[d] || d).join(", ");
      return `Monthly (${ordMap[s.month_week_ordinal] || s.month_week_ordinal} ${days}) at ${s.start_time}`;
    }
    if (s.month_day_mode === "LAST_DAY") {
      return `Monthly on the last day of every month at ${s.start_time}`;
    }
    const days =
      Array.isArray(s.month_days) && s.month_days.length > 0
        ? s.month_days
        : s.month_day
        ? [s.month_day]
        : [];
    const intendedDays = `Monthly on the ${formatDayList(days)}`;
    if (
      days.some((day) => Number(day) >= 29) &&
      s.monthly_day_policy === "LAST_DAY"
    ) {
      return `${intendedDays}, last day in shorter months at ${s.start_time}`;
    }
    if (
      days.some((day) => Number(day) >= 29) &&
      s.monthly_day_policy === "SKIP"
    ) {
      return `${intendedDays}, skip missing days at ${s.start_time}`;
    }
    return `${intendedDays} of every month at ${s.start_time}`;
  };

  const columns = [
    { title: "#", dataIndex: "sequence", key: "sequence", width: 55 },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, row) => {
        const start = row.start_at || row.session_start_at || row.original_start_at;
        const end = row.end_at;
        return end
          ? `${dayjs(start).format("ddd, DD MMM YYYY · hh:mm A")} - ${dayjs(end).format("hh:mm A")}`
          : dayjs(start).format("ddd, DD MMM YYYY · hh:mm A");
      },
    },
    {
      title: "Status",
      dataIndex: "session_status",
      key: "session_status",
      render: (st, row) => {
        const color =
          st === "SCHEDULED" ? "blue" : st === "COMPLETED" ? "green" : st === "CANCELLED" ? "red" : "default";
        return (
          <div className="flex flex-col items-start gap-0.5">
            <Tag color={color} className="m-0 font-semibold">
              {st}
            </Tag>
            {st === "CANCELLED" && row?.cancel_reason ? (
              <span className="text-xs text-gray-600">{row.cancel_reason}</span>
            ) : null}
          </div>
        );
      },
    },
  ];

  const occurrencesList = series?.occurrences || [];
  const scheduledCount = occurrencesList.filter((o) => o.session_status === "SCHEDULED").length;
  const completedCount = occurrencesList.filter((o) => o.session_status === "COMPLETED").length;
  const cancelledCount = occurrencesList.filter((o) => o.session_status === "CANCELLED").length;
  const modalTitle = series
    ? series.title ||
      (series.course_name && series.subject_name
        ? `${series.course_name} — ${series.subject_name}`
        : series.course_name || "Recurring Sessions")
    : "Recurring Sessions";

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      title={modalTitle}
      width={680}
      destroyOnClose
    >
      <Spin spinning={loading}>
        {error && <Alert type="error" showIcon message={error} className="mb-3" />}
        {series && (
          <div className="space-y-3">
            <div className="rounded-lg bg-gray-50 border border-gray-200 p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-sm text-gray-800">
                  {series.title ? `${series.title} · ` : ""}{series.course_name} — {series.subject_name}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {scheduledCount > 0 && <Tag color="blue" className="m-0 font-semibold">{scheduledCount} Scheduled</Tag>}
                  {completedCount > 0 && <Tag color="green" className="m-0 font-semibold">{completedCount} Completed</Tag>}
                  {cancelledCount > 0 && <Tag color="red" className="m-0 font-semibold">{cancelledCount} Cancelled</Tag>}
                  <Tag color={series.status === "ACTIVE" ? "green" : "red"} className="m-0 font-semibold">{series.status}</Tag>
                </div>
              </div>
              <div className="text-gray-600">
                Faculty: <strong>{series.faculty_name}</strong> · Type: <strong>{series.session_type === "ONE_TO_ONE" ? "1 on 1 Session" : "Group Session"}</strong> · Mode: <strong>{series.mode}</strong> · {series.duration_minutes} mins
              </div>
              <div className="text-gray-700">
                Rule: <strong>{formatRule(series)}</strong>
              </div>
            </div>

            <Alert
              type="info"
              showIcon
              message="To change weekdays, frequency, or end date, cancel future occurrences and create a new recurring schedule."
            />

            <Table
              size="small"
              rowKey="id"
              pagination={{ pageSize: 10 }}
              columns={columns}
              dataSource={occurrencesList}
            />
          </div>
        )}
      </Spin>
    </Modal>
  );
}
