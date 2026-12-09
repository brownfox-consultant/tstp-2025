"use client";

import React, { useState, useEffect } from "react";
import {
  Card,
  Switch,
  TimePicker,
  Button,
  Tag,
  message,
  Spin,
  Space,
  Typography,
} from "antd";
import {
  EditOutlined,
  PlusOutlined,
  DeleteOutlined,
  CheckOutlined,
  CloseOutlined,
  ClockCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { getWorkingHours, updateWorkingHours } from "@/app/services/availabilityService";

dayjs.extend(customParseFormat);

const { Text, Title } = Typography;

// Weekdays ordered as Sunday to Saturday to match UI screenshots
const DISPLAY_WEEKDAYS = [
  { weekday: 6, label: "SUN", fullLabel: "Sunday" },
  { weekday: 0, label: "MON", fullLabel: "Monday" },
  { weekday: 1, label: "TUE", fullLabel: "Tuesday" },
  { weekday: 2, label: "WED", fullLabel: "Wednesday" },
  { weekday: 3, label: "THU", fullLabel: "Thursday" },
  { weekday: 4, label: "FRI", fullLabel: "Friday" },
  { weekday: 5, label: "SAT", fullLabel: "Saturday" },
];

// Two rows for high readability and visibility
const ROW_1_DAYS = DISPLAY_WEEKDAYS.slice(0, 4); // SUN, MON, TUE, WED (4 days)
const ROW_2_DAYS = DISPLAY_WEEKDAYS.slice(4);    // THU, FRI, SAT (3 days)

export default function WeeklyScheduleEditor({ facultyId = null, facultyName = "" }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isCustomSchedule, setIsCustomSchedule] = useState(false);

  // Schedule state: map weekday (0..6) -> { enabled: boolean, ranges: [{ start: dayjs, end: dayjs }] }
  const [schedule, setSchedule] = useState({});
  const [editState, setEditState] = useState({});
  const [errors, setErrors] = useState({});

  const fetchHours = async () => {
    setLoading(true);
    try {
      const res = await getWorkingHours(facultyId);
      const data = res.data;
      const isCustom = Boolean(data.is_custom);
      setIsCustomSchedule(isCustom);

      // Initialize all 7 days
      const initial = {};
      DISPLAY_WEEKDAYS.forEach((d) => {
        initial[d.weekday] = { enabled: false, ranges: [] };
      });

      const hasWorkingHours = Array.isArray(data.working_hours) && data.working_hours.length > 0;

      if (hasWorkingHours) {
        data.working_hours.forEach((item) => {
          const w = item.weekday;
          if (initial[w]) {
            initial[w].enabled = true;
            initial[w].ranges.push({
              start: dayjs(item.start_time, "HH:mm:ss"),
              end: dayjs(item.end_time, "HH:mm:ss"),
            });
          }
        });
      } else {
        // Fallback: If no hours returned, default all 7 days ON
        DISPLAY_WEEKDAYS.forEach((d) => {
          initial[d.weekday] = {
            enabled: true,
            ranges: [{ start: dayjs("09:00:00", "HH:mm:ss"), end: dayjs("17:00:00", "HH:mm:ss") }],
          };
        });
      }

      // Sort ranges per day
      Object.keys(initial).forEach((w) => {
        initial[w].ranges.sort((a, b) => (a.start.isBefore(b.start) ? -1 : 1));
      });

      setSchedule(initial);
      setEditState(JSON.parse(JSON.stringify(initial)));
    } catch (err) {
      console.error("Failed to load working hours:", err);
      message.error("Failed to load working hours.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHours();
  }, [facultyId]);

  const handleStartEdit = () => {
    // Deep clone schedule to editState
    const cloned = {};
    Object.keys(schedule).forEach((w) => {
      cloned[w] = {
        enabled: schedule[w].enabled,
        ranges: schedule[w].ranges.map((r) => ({
          start: dayjs(r.start),
          end: dayjs(r.end),
        })),
      };
      // If enabled but has 0 ranges, give default 09:00 - 17:00
      if (cloned[w].enabled && cloned[w].ranges.length === 0) {
        cloned[w].ranges.push({
          start: dayjs("09:00:00", "HH:mm:ss"),
          end: dayjs("17:00:00", "HH:mm:ss"),
        });
      }
    });
    setEditState(cloned);
    setErrors({});
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    setIsEditing(false);
    setErrors({});
  };

  const toggleDay = (weekday, enabled) => {
    setEditState((prev) => {
      const updated = { ...prev };
      const currentRanges = updated[weekday]?.ranges || [];
      updated[weekday] = {
        enabled,
        ranges: enabled && currentRanges.length === 0
          ? [{ start: dayjs("09:00:00", "HH:mm:ss"), end: dayjs("17:00:00", "HH:mm:ss") }]
          : currentRanges,
      };
      return updated;
    });
    validateDay(weekday, editState[weekday]?.ranges || []);
  };

  const addRange = (weekday) => {
    setEditState((prev) => {
      const updated = { ...prev };
      const currentRanges = updated[weekday]?.ranges || [];
      // Default to 1-hour range after the last range or 13:00-17:00
      let newStart = dayjs("14:00:00", "HH:mm:ss");
      let newEnd = dayjs("18:00:00", "HH:mm:ss");
      if (currentRanges.length > 0) {
        const last = currentRanges[currentRanges.length - 1];
        newStart = last.end.add(1, "hour");
        newEnd = newStart.add(2, "hour");
        if (newEnd.hour() < newStart.hour()) {
          newStart = dayjs("18:00:00", "HH:mm:ss");
          newEnd = dayjs("20:00:00", "HH:mm:ss");
        }
      }
      updated[weekday] = {
        ...updated[weekday],
        ranges: [...currentRanges, { start: newStart, end: newEnd }],
      };
      validateDay(weekday, updated[weekday].ranges);
      return updated;
    });
  };

  const removeRange = (weekday, index) => {
    setEditState((prev) => {
      const updated = { ...prev };
      const newRanges = updated[weekday].ranges.filter((_, idx) => idx !== index);
      updated[weekday] = {
        enabled: newRanges.length > 0,
        ranges: newRanges,
      };
      validateDay(weekday, newRanges);
      return updated;
    });
  };

  const updateRangeTime = (weekday, index, field, timeVal) => {
    setEditState((prev) => {
      const updated = { ...prev };
      const newRanges = [...updated[weekday].ranges];
      newRanges[index] = { ...newRanges[index], [field]: timeVal };
      updated[weekday] = { ...updated[weekday], ranges: newRanges };
      validateDay(weekday, newRanges);
      return updated;
    });
  };

  const validateDay = (weekday, ranges) => {
    if (!editState[weekday]?.enabled || ranges.length === 0) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[weekday];
        return next;
      });
      return true;
    }

    // Check invalid start >= end
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (!r.start || !r.end || !r.end.isAfter(r.start)) {
        setErrors((prev) => ({
          ...prev,
          [weekday]: "End time must be strictly after start time.",
        }));
        return false;
      }
    }

    // Check overlapping ranges (strict overlap: next.start < cur.end)
    const sorted = [...ranges].sort((a, b) => (a.start.isBefore(b.start) ? -1 : 1));
    for (let i = 0; i < sorted.length - 1; i++) {
      if (sorted[i + 1].start.isBefore(sorted[i].end)) {
        setErrors((prev) => ({
          ...prev,
          [weekday]: "Ranges cannot overlap on the same day (touching is permitted).",
        }));
        return false;
      }
    }

    setErrors((prev) => {
      const next = { ...prev };
      delete next[weekday];
      return next;
    });
    return true;
  };

  const applyPreset = (presetType) => {
    let startStr = "09:00:00";
    let endStr = "17:00:00";
    if (presetType === "10-6") {
      startStr = "10:00:00";
      endStr = "18:00:00";
    } else if (presetType === "12-5") {
      startStr = "12:00:00";
      endStr = "17:00:00";
    }
    setEditState((prev) => {
      const updated = { ...prev };
      // All 7 weekdays: 0 to 6
      [0, 1, 2, 3, 4, 5, 6].forEach((w) => {
        updated[w] = {
          enabled: true,
          ranges: [{ start: dayjs(startStr, "HH:mm:ss"), end: dayjs(endStr, "HH:mm:ss") }],
        };
      });
      return updated;
    });
    setErrors({});
  };

  const handleSave = async () => {
    // Validate all active days
    let hasError = false;
    DISPLAY_WEEKDAYS.forEach((d) => {
      if (editState[d.weekday]?.enabled) {
        const valid = validateDay(d.weekday, editState[d.weekday]?.ranges || []);
        if (!valid) hasError = true;
      }
    });

    if (hasError) {
      message.error("Please resolve range validation errors before saving.");
      return;
    }

    // Build payload array
    const payloadRanges = [];
    DISPLAY_WEEKDAYS.forEach((d) => {
      const dayData = editState[d.weekday];
      if (dayData?.enabled) {
        dayData.ranges.forEach((r) => {
          payloadRanges.push({
            weekday: d.weekday,
            start_time: r.start.format("HH:mm:ss"),
            end_time: r.end.format("HH:mm:ss"),
          });
        });
      }
    });

    setSaving(true);
    try {
      await updateWorkingHours(payloadRanges, facultyId);
      message.success("Weekly working hours saved successfully.");
      setIsEditing(false);
      fetchHours();
    } catch (err) {
      console.error("Save working hours error:", err);
      const detail = err?.response?.data?.detail || "Failed to save working hours.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ textAlign: "center", padding: "60px 0" }}>
        <Spin size="large" />
      </div>
    );
  }

  const currentData = isEditing ? editState : schedule;

  const activeDaysCount = DISPLAY_WEEKDAYS.filter(
    (d) => currentData[d.weekday]?.enabled && currentData[d.weekday]?.ranges?.length > 0
  ).length;

  const totalWeeklyMinutes = DISPLAY_WEEKDAYS.reduce((total, d) => {
    const day = currentData[d.weekday];
    if (!day?.enabled) return total;
    return (
      total +
      (day.ranges || []).reduce(
        (sub, r) => sub + Math.max(0, r.end.diff(r.start, "minute")),
        0
      )
    );
  }, 0);
  const totalWeeklyHours = (totalWeeklyMinutes / 60).toFixed(1).replace(/\.0$/, "");

  const renderDayCard = (d) => {
    const dayInfo = currentData[d.weekday] || { enabled: false, ranges: [] };
    const isWorking = dayInfo.enabled && dayInfo.ranges.length > 0;
    const dayMins = isWorking
      ? dayInfo.ranges.reduce((acc, r) => acc + Math.max(0, r.end.diff(r.start, "minute")), 0)
      : 0;
    const dayHrs = (dayMins / 60).toFixed(1).replace(/\.0$/, "");

    return (
      <div
        key={d.weekday}
        className={`rounded-2xl p-3 sm:p-3.5 flex flex-col justify-between border transition-all ${
          isWorking
            ? "bg-white border-amber-200/90 shadow-2xs hover:border-[#f59403] hover:shadow-xs"
            : "bg-gray-50/70 border-gray-200/70"
        }`}
        style={{ minHeight: 125 }}
      >
        {/* Day Header */}
        <div className="flex items-center justify-between pb-2 border-b border-gray-100 gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`text-xs sm:text-sm font-bold tracking-wider ${
                isWorking ? "text-gray-900" : "text-gray-400"
              }`}
            >
              {d.label}
            </span>
            <span className="text-xs text-gray-400 font-medium truncate">
              {d.fullLabel}
            </span>
          </div>
          {isWorking ? (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/60 shrink-0">
              Active
            </span>
          ) : (
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-gray-100 text-gray-400 border border-gray-200/60 shrink-0">
              Off
            </span>
          )}
        </div>

        {/* Time Slots */}
        <div className="py-2.5 flex-1 flex flex-col justify-center gap-1.5">
          {isWorking ? (
            dayInfo.ranges.map((r, idx) => (
              <div
                key={idx}
                className="text-xs font-semibold text-gray-800 bg-amber-50/70 border border-amber-100/90 rounded-lg py-1.5 px-2.5 text-center shadow-2xs whitespace-nowrap"
              >
                {dayjs(r.start).format("h:mma")} - {dayjs(r.end).format("h:mma")}
              </div>
            ))
          ) : (
            <div className="text-xs text-gray-400 italic text-center py-2">
              Unavailable
            </div>
          )}
        </div>

        {/* Day Footer */}
        <div className="pt-2 border-t border-gray-100 text-xs text-center font-medium">
          {isWorking ? (
            <span className="text-gray-500">{dayHrs} {dayHrs === "1" ? "hr" : "hrs"}</span>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <Card
      style={{
        width: "100%",
        borderRadius: 16,
        boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)",
        border: "1px solid #e5e7eb",
      }}
      bodyStyle={{ padding: "clamp(12px, 2.5vw, 24px)" }}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 mb-4 border-b border-gray-100">
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
          <Title level={4} style={{ margin: 0, fontWeight: 700 }} className="!text-base sm:!text-lg">
            {facultyName ? `${facultyName}'s Schedule` : "Weekly Schedule"}
          </Title>
          <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full inline-flex items-center">
            {activeDaysCount} {activeDaysCount === 1 ? "Day" : "Days"} Active
          </span>
        </div>

        {!isEditing ? (
          <Button
            type="primary"
            icon={<EditOutlined />}
            onClick={handleStartEdit}
            style={{
              background: "#f59403",
              borderColor: "#f59403",
              borderRadius: 8,
              fontWeight: 600,
            }}
            className="self-start sm:self-auto"
          >
            Edit
          </Button>
        ) : (
          <Space className="w-full sm:w-auto justify-end">
            <Button onClick={handleCancelEdit} disabled={saving} size="middle" style={{ borderRadius: 8 }}>
              Cancel
            </Button>
            <Button
              type="primary"
              onClick={handleSave}
              loading={saving}
              style={{ background: "#f59403", borderColor: "#f59403", borderRadius: 8, fontWeight: 600 }}
              size="middle"
            >
              Save Schedule
            </Button>
          </Space>
        )}
      </div>

      {!isEditing ? (
        /* 2-Row Layout: Row 1 (4 Days: SUN–WED), Row 2 (3 Days: THU–SAT) */
        <div className="space-y-3">
          {/* Row 1: 4 Days */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {ROW_1_DAYS.map(renderDayCard)}
          </div>
          {/* Row 2: 3 Days */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {ROW_2_DAYS.map(renderDayCard)}
          </div>
        </div>
      ) : (
        /* Edit Mode: 2-Column Responsive Compact Grid (No Scrolling) */
        <div className="space-y-3">
          {/* Quick Presets Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 bg-amber-50/50 border border-amber-200/70 rounded-xl">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-gray-800">Quick Presets:</span>
              <span className="text-xs text-gray-500">Apply to All:</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                size="small"
                className="text-xs rounded-lg"
                onClick={() => applyPreset("9-5")}
              >
                9:00 AM – 5:00 PM
              </Button>
              <Button
                size="small"
                className="text-xs rounded-lg"
                onClick={() => applyPreset("10-6")}
              >
                10:00 AM – 6:00 PM
              </Button>
              <Button
                size="small"
                className="text-xs rounded-lg"
                onClick={() => applyPreset("12-5")}
              >
                12:00 PM – 5:00 PM
              </Button>
            </div>
          </div>

          {/* Days Edit Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {DISPLAY_WEEKDAYS.map((d) => {
              const dayInfo = currentData[d.weekday] || { enabled: false, ranges: [] };
              const dayError = errors[d.weekday];

              return (
                <div
                  key={d.weekday}
                  className={`p-3 rounded-xl border transition-all ${
                    dayInfo.enabled
                      ? "bg-white border-amber-200/80 shadow-xs"
                      : "bg-gray-50/70 border-gray-200/70"
                  } ${dayError ? "border-red-400 ring-1 ring-red-400" : ""}`}
                >
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100">
                    <div className="flex items-center gap-2.5">
                      <Switch
                        checked={dayInfo.enabled}
                        onChange={(checked) => toggleDay(d.weekday, checked)}
                        size="small"
                        style={{
                          backgroundColor: dayInfo.enabled ? "#f59403" : "#d9d9d9",
                        }}
                      />
                      <span
                        className={`text-xs font-bold ${
                          dayInfo.enabled ? "text-gray-900" : "text-gray-400"
                        }`}
                      >
                        {d.fullLabel} ({d.label})
                      </span>
                    </div>
                    {dayInfo.enabled ? (
                      <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 rounded-full">
                        Working Day
                      </span>
                    ) : (
                      <span className="text-[10px] text-gray-400 bg-gray-100 border border-gray-200/60 px-2 py-0.5 rounded-full">
                        Off
                      </span>
                    )}
                  </div>

                  {dayInfo.enabled ? (
                    <div className="space-y-2">
                      {dayInfo.ranges.map((r, idx) => (
                        <div key={idx} className="flex items-center gap-2 flex-wrap">
                          <TimePicker
                            value={r.start}
                            format="h:mm a"
                            minuteStep={15}
                            allowClear={false}
                            use12Hours
                            onChange={(time) => updateRangeTime(d.weekday, idx, "start", time)}
                            className="w-24 sm:w-28 text-xs rounded-lg"
                          />
                          <span className="text-xs text-gray-400 font-medium">to</span>
                          <TimePicker
                            value={r.end}
                            format="h:mm a"
                            minuteStep={15}
                            allowClear={false}
                            use12Hours
                            onChange={(time) => updateRangeTime(d.weekday, idx, "end", time)}
                            className="w-24 sm:w-28 text-xs rounded-lg"
                          />
                          {dayInfo.ranges.length > 1 && (
                            <Button
                              type="text"
                              danger
                              icon={<DeleteOutlined />}
                              onClick={() => removeRange(d.weekday, idx)}
                              size="small"
                              className="text-gray-400 hover:text-red-500"
                            />
                          )}
                        </div>
                      ))}
                      <div className="flex items-center justify-between pt-1">
                        <Button
                          type="dashed"
                          size="small"
                          icon={<PlusOutlined />}
                          onClick={() => addRange(d.weekday)}
                          className="text-xs text-gray-600 rounded-lg"
                        >
                          Add hours
                        </Button>
                        {dayError && (
                          <span className="text-xs text-red-500 font-medium">{dayError}</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-gray-400 italic py-1">
                      No working hours scheduled for this day.
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Bottom Save Schedule Bar for easier access */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100 mt-2">
            <Button onClick={handleCancelEdit} disabled={saving} size="middle" style={{ borderRadius: 8 }}>
              Cancel
            </Button>
            <Button
              type="primary"
              onClick={handleSave}
              loading={saving}
              style={{ background: "#f59403", borderColor: "#f59403", borderRadius: 8, fontWeight: 600 }}
              size="middle"
            >
              Save Schedule
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
