"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Switch,
  Radio,
  InputNumber,
  DatePicker,
  TimePicker,
  Button,
  Tag,
  Alert,
  Table,
  Spin,
  Checkbox,
  Tooltip,
} from "antd";
import { ReloadOutlined, CheckCircleOutlined, WarningOutlined, CalendarOutlined, InfoCircleFilled } from "@ant-design/icons";
import dayjs from "dayjs";
import { previewSeries } from "@/app/services/tutoringService";

// Wise-style Sunday-first weekday bar mapped to Python weekday numbers (0=Mon .. 6=Sun)
const WEEKDAY_OPTIONS = [
  { label: "Sun", value: 6 },
  { label: "Mon", value: 0 },
  { label: "Tue", value: 1 },
  { label: "Wed", value: 2 },
  { label: "Thu", value: 3 },
  { label: "Fri", value: 4 },
  { label: "Sat", value: 5 },
];

const ORDINAL_OPTIONS = [
  { label: "First", value: 1 },
  { label: "Second", value: 2 },
  { label: "Third", value: 3 },
  { label: "Fourth", value: 4 },
  { label: "Last", value: -1 },
];

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function formatOrdinalDay(day) {
  const value = Number(day);
  const lastTwoDigits = value % 100;
  const suffix =
    lastTwoDigits >= 11 && lastTwoDigits <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[value % 10] || "th");
  return `${value}${suffix}`;
}

const VIOLATION_LABELS = {
  FACULTY_BUSY: "Faculty already has a session at this time",
  STUDENT_BUSY: "Student already has a session at this time",
  ZOOM_HOSTS_BUSY: "No Zoom host available",
  COURSE_SUBJECT_BUSY: "Session already booked for this course",
  OUTSIDE_AVAILABILITY: "Outside faculty working hours",
  FACULTY_ON_LEAVE: "Faculty is on leave",
  INSTITUTE_HOLIDAY: "Institute holiday",
  PAST_START: "Start time is in the past",
  MINIMUM_NOTICE: "Too close to start time",
};

function formatViolations(row) {
  const codes = row.violations || [];
  if (codes.length > 0) {
    const primary = codes[0];
    return VIOLATION_LABELS[primary] || primary.replace(/_/g, " ").toLowerCase();
  }
  return (row.messages && row.messages[0]) || "Conflict";
}

export function buildSeriesRulePayload(config) {
  const uiFreq = config.uiFrequency || config.frequency || "WEEKLY";
  if (uiFreq === "DAILY") {
    return {
      frequency: "WEEKLY",
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      interval: Math.max(1, Number(config.dailyInterval || 1)),
      month_day: null,
      month_week_ordinal: null,
    };
  }
  if (uiFreq === "WEEKLY") {
    return {
      frequency: "WEEKLY",
      weekdays: config.weekdays && config.weekdays.length > 0 ? config.weekdays : [0],
      month_day: null,
      month_week_ordinal: null,
    };
  }
  // MONTHLY
  const monthlyMode = config.monthlyMode || "SPECIFIC_DATES";
  if (monthlyMode === "DAYS_OF_WEEK") {
    return {
      frequency: "MONTHLY",
      weekdays: [config.monthWeekday !== undefined ? config.monthWeekday : 0],
      month_day: null,
      month_days: [],
      month_day_mode: "SPECIFIC_DATES",
      monthly_day_policy: config.monthlyDayPolicy || "LAST_DAY",
      month_week_ordinal: config.monthWeekOrdinal !== undefined ? config.monthWeekOrdinal : 1,
    };
  }
  const monthDays = Array.from(
    new Set(
      (config.month_days && config.month_days.length
        ? config.month_days
        : [config.month_day || 1]
      ).map(Number)
    )
  ).sort((a, b) => a - b);
  return {
    frequency: "MONTHLY",
    weekdays: [],
    month_day: monthDays[0],
    month_days: monthDays,
    month_day_mode: "SPECIFIC_DATES",
    monthly_day_policy: config.monthlyDayPolicy || "LAST_DAY",
    month_week_ordinal: null,
  };
}

export default function RecurringSeriesModalSection({
  isRecurring,
  setIsRecurring,
  config,
  setConfig,
  basePayload,
  canPreview,
  onPreviewChange,
  isAdmin = false,
}) {
  const [loading, setLoading] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [previewError, setPreviewError] = useState(null);

  const uiFrequency = config.uiFrequency || config.frequency || "WEEKLY";
  const monthlyMode = config.monthlyMode || "SPECIFIC_DATES";
  const selectedMonthDays = Array.from(
    new Set(
      (config.month_days && config.month_days.length
        ? config.month_days
        : [config.month_day || 1]
      ).map(Number)
    )
  ).sort((a, b) => a - b);

  const effectiveStartDate = config.start_date || basePayload?.start_date || null;
  const effectiveStartTime = config.start_time || basePayload?.start_time || null;

  const startDateObj = effectiveStartDate ? dayjs(effectiveStartDate, "YYYY-MM-DD") : null;
  const startTimeObj = effectiveStartTime ? dayjs(`2000-01-01 ${effectiveStartTime}`, "YYYY-MM-DD HH:mm") : null;
  const isPm = startTimeObj ? startTimeObj.hour() >= 12 : false;

  const updateConfig = (patch) => {
    setConfig((prev) => ({ ...prev, ...patch }));
  };

  const handleToggleAmPm = () => {
    const baseTime = startTimeObj || dayjs("2000-01-01 09:00", "YYYY-MM-DD HH:mm");
    const nextTime = isPm ? baseTime.subtract(12, "hour") : baseTime.add(12, "hour");
    updateConfig({ start_time: nextTime.format("HH:mm") });
  };

  const toggleWeekday = (wd) => {
    const current = config.weekdays || [];
    if (current.includes(wd)) {
      if (current.length === 1) return;
      updateConfig({ weekdays: current.filter((d) => d !== wd) });
    } else {
      updateConfig({ weekdays: [...current, wd].sort((a, b) => a - b) });
    }
  };

  const runPreview = useCallback(async () => {
    if (!isRecurring || !canPreview || !basePayload) return;
    if (config.end_type === "END_DATE" && !config.end_date) {
      setPreviewData(null);
      setPreviewError("Please select an end date to preview occurrences.");
      if (onPreviewChange) onPreviewChange(null, "Please select an end date.");
      return;
    }
    setLoading(true);
    setPreviewError(null);
    try {
      const ruleFields = buildSeriesRulePayload(config);
      const payload = {
        ...basePayload,
        ...ruleFields,
        start_date: effectiveStartDate,
        start_time: effectiveStartTime,
        end_type: config.end_type,
        occurrences_requested: config.end_type === "COUNT" ? config.occurrences_requested : null,
        end_date: config.end_type === "END_DATE" && config.end_date ? dayjs(config.end_date).format("YYYY-MM-DD") : null,
        conflict_policy: "SKIP",
        override_availability: isAdmin ? Boolean(config.override_availability) : false,
      };
      const res = await previewSeries(payload);
      setPreviewData(res.data);
      if (onPreviewChange) onPreviewChange(res.data, null);
    } catch (err) {
      const errMsg =
        err?.response?.data?.detail ||
        err?.response?.data?.error ||
        err?.response?.data?.error_code ||
        "Could not generate recurring preview.";
      const msgStr = typeof errMsg === "object" ? JSON.stringify(errMsg) : errMsg;
      setPreviewError(msgStr);
      setPreviewData(null);
      if (onPreviewChange) onPreviewChange(null, msgStr);
    } finally {
      setLoading(false);
    }
  }, [isRecurring, canPreview, basePayload, config, isAdmin, onPreviewChange]);

  useEffect(() => {
    if (!isRecurring) {
      setPreviewData(null);
      setPreviewError(null);
      if (onPreviewChange) onPreviewChange(null, null);
      return;
    }
    if (canPreview) {
      const t = setTimeout(() => {
        runPreview();
      }, 250);
      return () => clearTimeout(t);
    }
  }, [
    isRecurring,
    canPreview,
    uiFrequency,
    monthlyMode,
    JSON.stringify(config.weekdays),
    JSON.stringify(config.month_days),
    config.month_day,
    config.monthlyDayPolicy,
    config.dailyInterval,
    config.monthWeekOrdinal,
    config.monthWeekday,
    config.end_type,
    config.occurrences_requested,
    config.end_date,
    config.conflict_policy,
    config.override_availability,
    effectiveStartDate,
    effectiveStartTime,
    basePayload?.duration_minutes,
    basePayload?.mode,
    basePayload?.faculty_id,
    basePayload?.student_id,
    JSON.stringify(basePayload?.student_ids),
  ]);

  const columns = [
    {
      title: "#",
      dataIndex: "sequence",
      key: "sequence",
      width: 36,
    },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, row) => (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <span className="whitespace-nowrap text-xs text-gray-800">
            {dayjs(row.start_at).format("ddd, DD MMM YYYY · hh:mm A")}
          </span>
          {row.adjusted_from_day && (
            <Tag color="blue" className="m-0 whitespace-nowrap text-[10px]">
              Adjusted from {formatOrdinalDay(row.adjusted_from_day)}
            </Tag>
          )}
        </div>
      ),
    },
    {
      title: "Status",
      key: "status",
      width: 185,
      align: "right",
      render: (_, row) => {
        if (row.status === "OK") {
          return <Tag color="green" icon={<CheckCircleOutlined />} className="m-0">OK</Tag>;
        }
        const msg = formatViolations(row);
        return (
          <Tooltip title={msg}>
            <div className="flex flex-col items-end">
              <Tag color="red" icon={<WarningOutlined />} className="m-0">CONFLICT</Tag>
              <span className="text-[11px] text-red-600 mt-0.5 truncate max-w-[175px] block">
                {msg}
              </span>
            </div>
          </Tooltip>
        );
      },
    },
  ];

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm p-3.5">
      <div className="mb-3">
        <div className="text-sm font-bold text-gray-900">Recurring Schedule</div>
        <div className="text-xs text-gray-500">
          Schedule a daily, weekly, or monthly recurring schedule of sessions
        </div>
      </div>

      {isRecurring && (
        <div className="pt-3 border-t border-gray-100 space-y-3.5">
          {/* Repeats every: Daily / Weekly / Monthly */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">
              Repeats every
            </label>
            <div className="inline-flex w-full rounded-lg border border-gray-200 bg-gray-50 p-0.5">
              {[
                { label: "Daily", value: "DAILY" },
                { label: "Weekly", value: "WEEKLY" },
                { label: "Monthly", value: "MONTHLY" },
              ].map((opt) => {
                const active = uiFrequency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => updateConfig({ uiFrequency: opt.value })}
                    className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition ${
                      active
                        ? "bg-[#f59403] text-white shadow-sm"
                        : "text-gray-600 hover:text-gray-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* DAILY */}
          {uiFrequency === "DAILY" && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center gap-2">
              <span>Repeat every</span>
              <InputNumber
                min={1}
                max={30}
                size="small"
                value={config.dailyInterval || 1}
                onChange={(val) => updateConfig({ dailyInterval: Math.max(1, Number(val || 1)) })}
                style={{ width: 64 }}
              />
              <span>
                {(config.dailyInterval || 1) === 1
                  ? "day (every day)"
                  : `days (every ${config.dailyInterval} days)`}
              </span>
            </div>
          )}

          {/* WEEKLY */}
          {uiFrequency === "WEEKLY" && (
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                On days
              </label>
              <div className="grid grid-cols-7 rounded-lg border border-gray-200 overflow-hidden divide-x divide-gray-200">
                {WEEKDAY_OPTIONS.map((opt) => {
                  const active = (config.weekdays || []).includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleWeekday(opt.value)}
                      className={`py-2 text-xs font-semibold transition ${
                        active
                          ? "bg-slate-100 text-gray-900 ring-1 ring-inset ring-gray-400"
                          : "bg-white text-gray-500 hover:bg-gray-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* MONTHLY (Days of Week | Specific Dates) */}
          {uiFrequency === "MONTHLY" && (
            <div className="space-y-3">
              {/* Segmented Tabs: equal-width monthly options */}
              <div className="grid grid-cols-2 rounded-lg border border-gray-200 overflow-hidden divide-x divide-gray-200">
                {[
                  { label: "Days of Week", value: "DAYS_OF_WEEK" },
                  { label: "Specific Dates", value: "SPECIFIC_DATES" },
                ].map((tab) => {
                  const active = monthlyMode === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => updateConfig({ monthlyMode: tab.value })}
                      className={`py-2 text-xs font-semibold transition ${
                        active
                          ? "bg-slate-100 text-gray-900"
                          : "bg-white text-gray-500 hover:bg-gray-50"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {monthlyMode === "DAYS_OF_WEEK" ? (
                <div className="space-y-2.5">
                  {/* First | Second | Third | Fourth | Last */}
                  <div className="grid grid-cols-5 rounded-lg border border-gray-200 overflow-hidden divide-x divide-gray-200">
                    {ORDINAL_OPTIONS.map((ord) => {
                      const active = (config.monthWeekOrdinal ?? 1) === ord.value;
                      return (
                        <button
                          key={ord.value}
                          type="button"
                          onClick={() => updateConfig({ monthWeekOrdinal: ord.value })}
                          className={`py-2 text-xs font-semibold transition ${
                            active
                              ? "bg-slate-100 text-gray-900"
                              : "bg-white text-gray-500 hover:bg-gray-50"
                          }`}
                        >
                          {ord.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Sun | Mon | Tue | Wed | Thu | Fri | Sat */}
                  <div className="grid grid-cols-7 rounded-lg border border-gray-200 overflow-hidden divide-x divide-gray-200">
                    {WEEKDAY_OPTIONS.map((opt) => {
                      const active = (config.monthWeekday ?? 0) === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => updateConfig({ monthWeekday: opt.value })}
                          className={`py-2 text-xs font-semibold transition ${
                            active
                              ? "bg-slate-100 text-gray-900"
                              : "bg-white text-gray-500 hover:bg-gray-50"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1.5">
                    On days
                  </label>
                  <div className="grid grid-cols-7 gap-1.5">
                    {MONTH_DAYS.map((dayNum) => {
                      const active = selectedMonthDays.includes(dayNum);
                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() => {
                            const nextDays = selectedMonthDays.includes(dayNum)
                              ? selectedMonthDays.filter((day) => day !== dayNum)
                              : [...selectedMonthDays, dayNum].sort((a, b) => a - b);
                            if (nextDays.length === 0) return;
                            updateConfig({ month_days: nextDays, month_day: nextDays[0] });
                          }}
                          className={`py-1.5 text-xs rounded-lg transition ${
                            active
                              ? "border border-gray-800 bg-slate-100 font-bold text-gray-900"
                              : "border border-transparent text-gray-700 hover:bg-gray-100"
                          }`}
                        >
                          {dayNum}
                        </button>
                      );
                    })}
                  </div>
                  {selectedMonthDays.some((day) => day >= 29) && (
                    <div className="mt-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 space-y-2">
                      <div className="text-xs text-slate-700">
                        Months with fewer days will use the last day of the month
                      </div>
                      <Radio.Group
                        size="small"
                        value={config.monthlyDayPolicy || "LAST_DAY"}
                        onChange={(e) => updateConfig({ monthlyDayPolicy: e.target.value })}
                      >
                        <Radio.Button value="LAST_DAY">Use last day</Radio.Button>
                        <Radio.Button value="SKIP">Skip that month</Radio.Button>
                      </Radio.Group>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Starts on (Wise-style 3-segment bar: Date | Time | AM/PM) */}
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1.5">
              Starts on
            </label>
            <div className="grid grid-cols-12 rounded-lg border border-gray-200 bg-white overflow-hidden divide-x divide-gray-200">
              <div className="col-span-6 flex items-center px-2.5 py-1 gap-1.5">
                <CalendarOutlined className="text-gray-500 text-xs flex-shrink-0" />
                <DatePicker
                  bordered={false}
                  size="small"
                  allowClear={false}
                  suffixIcon={null}
                  format="ddd, DD MMM"
                  placeholder="Select date"
                  value={startDateObj}
                  onChange={(d) => updateConfig({ start_date: d ? d.format("YYYY-MM-DD") : null })}
                  disabledDate={(cur) => {
                    if (!cur) return false;
                    return cur.isBefore(dayjs(), "day") || cur.isAfter(dayjs().add(1, "year"), "day");
                  }}
                  className="w-full p-0 font-semibold text-gray-900"
                />
              </div>
              <div className="col-span-4 flex items-center justify-center px-2 py-1">
                <TimePicker
                  bordered={false}
                  size="small"
                  allowClear={false}
                  suffixIcon={null}
                  showNow={false}
                  format="hh:mm"
                  minuteStep={15}
                  placeholder="09:00"
                  value={startTimeObj}
                  onChange={(t) => updateConfig({ start_time: t ? t.format("HH:mm") : null })}
                  className="w-full p-0 text-center font-medium text-gray-800"
                />
              </div>
              <button
                type="button"
                onClick={handleToggleAmPm}
                className="col-span-2 py-1.5 text-xs font-semibold text-gray-900 hover:bg-gray-50 transition text-center"
              >
                {isPm ? "PM" : "AM"}
              </button>
            </div>
          </div>

          {/* Ends (2 columns in 1 row: On [Date] | After [N] occurrences) */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-gray-600">
              Ends
            </label>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Radio
                  checked={config.end_type === "END_DATE"}
                  onChange={() => updateConfig({ end_type: "END_DATE" })}
                  className="mr-0"
                >
                  <span className="text-xs font-medium text-gray-800 w-10 inline-block">On</span>
                </Radio>
                <DatePicker
                  size="small"
                  placeholder="Select date"
                  disabled={config.end_type !== "END_DATE"}
                  value={config.end_date ? dayjs(config.end_date) : null}
                  onChange={(d) => updateConfig({ end_date: d ? d.format("YYYY-MM-DD") : null })}
                  disabledDate={(cur) => {
                    if (!cur) return false;
                    const minDate = basePayload?.start_date ? dayjs(basePayload.start_date) : dayjs();
                    const maxDate = minDate.add(1, "year");
                    return cur.isBefore(dayjs(), "day") || cur.isAfter(maxDate, "day");
                  }}
                  suffixIcon={<CalendarOutlined />}
                  className="w-36"
                />
              </div>
              <div className="flex items-center gap-2">
                <Radio
                  checked={config.end_type === "COUNT"}
                  onChange={() => updateConfig({ end_type: "COUNT" })}
                  className="mr-0"
                >
                  <span className="text-xs font-medium text-gray-800 w-10 inline-block">After</span>
                </Radio>
                <InputNumber
                  min={2}
                  max={52}
                  controls={false}
                  disabled={config.end_type !== "COUNT"}
                  value={config.occurrences_requested}
                  onChange={(v) => updateConfig({ occurrences_requested: v || 2 })}
                  size="small"
                  className="w-16 text-center"
                />
                <span className="text-xs text-gray-500 whitespace-nowrap">occurrences (2-52)</span>
              </div>
            </div>
          </div>

          {isAdmin && (
            <div className="inline-flex items-center gap-1">
              <Checkbox
                checked={Boolean(config.override_availability)}
                onChange={(e) => updateConfig({ override_availability: e.target.checked })}
                className="[&>span:last-child]:!pe-0"
              >
                <span className="text-xs text-gray-700">Override faculty availability (Admin)</span>
              </Checkbox>
              <Tooltip
                placement="top"
                overlayStyle={{ maxWidth: 320 }}
                title={
                  <div className="text-xs space-y-1">
                    <div>
                      <strong>Allowed with override:</strong> Faculty outside working hours &amp; 15-min rest period.
                    </div>
                    <div>
                      <strong>Still blocked:</strong> Faculty leave, institute holidays, student working hours / leave conflicts, overlapping booked sessions &amp; Zoom host limit.
                    </div>
                  </div>
                }
              >
                <span
                  className="inline-flex items-center cursor-default"
                  style={{ color: "#f59403", cursor: "default" }}
                >
                  <InfoCircleFilled
                    style={{ color: "#f59403", fontSize: "13px", cursor: "default" }}
                  />
                </span>
              </Tooltip>
            </div>
          )}

          {/* Preview Header & Results */}
          <div className="pt-2 border-t border-gray-100">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-gray-700">
                Occurrence Preview
              </span>
              <Button
                size="small"
                icon={<ReloadOutlined />}
                onClick={runPreview}
                loading={loading}
                disabled={!canPreview}
              >
                Refresh Preview
              </Button>
            </div>

            {!canPreview && (
              <Alert
                type="info"
                showIcon
                message={
                  isAdmin
                    ? "Select course, subject, faculty, student(s), date and start time to preview occurrences."
                    : "Select course, subject, student(s), date and start time to preview occurrences."
                }
              />
            )}

            {previewError && (
              <Alert type="error" showIcon message={previewError} className="mb-2" />
            )}

            <Spin spinning={loading}>
              {previewData && (() => {
                const visibleOccurrences = (previewData.occurrences || []).filter(
                  (row) => !(row.status === "CONFLICT" && Array.isArray(row.violations) && row.violations.length === 1 && row.violations[0] === "PAST_START")
                );
                const totalCount = visibleOccurrences.length;
                const okCount = visibleOccurrences.filter((r) => r.status === "OK").length;
                const conflictCount = visibleOccurrences.filter((r) => r.status === "CONFLICT").length;
                return (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2 text-xs">
                    <Tag color="blue">Total: {totalCount}</Tag>
                    <Tag color="green">Ready: {okCount}</Tag>
                    {conflictCount > 0 && (
                      <Tag color="orange">Auto-Skipped: {conflictCount}</Tag>
                    )}
                    <Tag color="gold">Total Credits: {previewData.total_credits}</Tag>
                  </div>

                  {conflictCount > 0 && okCount < 2 && (
                    <Alert
                      type="error"
                      showIcon
                      message="Fewer than 2 valid occurrences remain after skipping conflicts. Recurring sessions cannot be created and no credits will be deducted."
                    />
                  )}

                  {conflictCount > 0 && okCount >= 2 && (
                    <Alert
                      type="warning"
                      showIcon
                      message={`${conflictCount} conflicting date(s) will be automatically skipped. Credits are charged only for the ${okCount} available session(s).`}
                    />
                  )}

                  {basePayload?.session_type === "GROUP" && Array.isArray(previewData.credit_summary) && previewData.credit_summary.length > 0 && (
                    <div className="rounded-lg bg-slate-50 border border-gray-200 p-2 text-xs space-y-1">
                      {previewData.credit_summary.map((cs) => (
                        <div key={cs.student_id} className="flex items-center justify-between">
                          <span className="font-medium text-gray-700">
                            {cs.student_name || cs.name || `Student #${cs.student_id}`}
                          </span>
                          <span>
                            Required: <strong>{cs.required}</strong>
                            {cs.balance !== null && cs.balance !== undefined && (
                              <> · Balance: <strong>{cs.balance}</strong></>
                            )}{" "}
                            {cs.ok ? (
                              <Tag color="green" className="ml-1">OK</Tag>
                            ) : (
                              <Tag color="red" className="ml-1">Insufficient</Tag>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <Table
                    size="small"
                    pagination={false}
                    scroll={{ y: 200 }}
                    rowKey="sequence"
                    columns={columns}
                    dataSource={visibleOccurrences}
                  />
                </div>
                );
              })()}
            </Spin>
          </div>
        </div>
      )}
    </div>
  );
}
