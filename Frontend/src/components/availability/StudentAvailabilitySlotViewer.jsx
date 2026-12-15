"use client";

import React, { useState, useEffect } from "react";
import dayjs from "dayjs";
import { Tag, Spin, Tooltip, Alert } from "antd";
import {
  UserOutlined,
  CalendarOutlined,
  WarningOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  RightOutlined,
  DownOutlined,
  CloseOutlined,
} from "@ant-design/icons";
import { getStudentSlots } from "@/app/services/availabilityService";
import {
  getSlotSelectionState,
  resolveSlotStartDayjs,
} from "@/utils/sessionListUtils";

/**
 * StudentAvailabilitySlotViewer:
 * Dedicated Student Availability & Leave Timings Display.
 * Used for both 1 on 1 Sessions and Group Sessions.
 *
 * Props:
 * - studentId: ID of student
 * - studentName: Name of student
 * - selectedDate: Dayjs date of session
 * - duration: Duration in minutes
 * - selectedStartAt: Dayjs or ISO timestamp of selected start time
 * - onSelectSlot: Callback when slot clicked
 * - onConflictStatusChange: Callback({ studentId, hasConflict, reason })
 * - collapsible: boolean (if true, header shows arrow and can expand/collapse)
 * - defaultCollapsed: boolean (default true when collapsible)
 * - studentTag: optional React node for session type badge (e.g. [Group] or [1 on 1])
 * - onRemove: optional callback(studentId) to remove student
 */
function evaluateStudentSlotConflict(slots, sStart, durationMinutes) {
  if (!sStart || !sStart.isValid()) return null;
  if (sStart.isBefore(dayjs())) {
    return "Session start time must be in the future (past time slot cannot be scheduled)";
  }
  if (!slots || slots.length === 0) return null;

  const exactSlot = slots.find((slot) => {
    const dt = dayjs(slot.start_at);
    return dt.isValid() && dt.isSame(sStart, "minute");
  });
  if (exactSlot) {
    if (!exactSlot.is_available || exactSlot.is_past) {
      return exactSlot.reason || "Outside Available Hours";
    }
    return null;
  }

  const dur = Number(durationMinutes) || 15;
  const sEnd = sStart.add(dur, "minute");
  const coveredSlots = slots.filter((slot) => {
    const slotStart = dayjs(slot.start_at);
    return (
      slotStart.isValid() &&
      !slotStart.isBefore(sStart, "minute") &&
      slotStart.isBefore(sEnd, "minute")
    );
  });
  if (coveredSlots.length === 0) {
    return "Outside Available Hours";
  }
  const conflictedSlot = coveredSlots.find((s) => !s.is_available || s.is_past);
  if (conflictedSlot) {
    return conflictedSlot.reason || "Outside Available Hours";
  }
  return null;
}

export default function StudentAvailabilitySlotViewer({
  studentId = null,
  studentName = "",
  selectedDate = null,
  duration = 15,
  selectedStartAt = null,
  onSelectSlot = null,
  onConflictStatusChange = null,
  collapsible = false,
  defaultCollapsed = true,
  studentTag = null,
  onRemove = null,
  facultySlotList = null,
}) {
  const [loading, setLoading] = useState(false);
  const [slotData, setSlotData] = useState(null);
  const [collapsed, setCollapsed] = useState(collapsible ? defaultCollapsed : false);

  const safeDate = React.useMemo(() => {
    if (!selectedDate) return null;
    const d = dayjs.isDayjs(selectedDate) ? selectedDate : dayjs(selectedDate);
    return d.isValid() ? d : null;
  }, [selectedDate]);

  const effectiveDuration = Number(duration) || 15;
  const safeStartAt = React.useMemo(
    () => resolveSlotStartDayjs(selectedStartAt, safeDate),
    [selectedStartAt, safeDate]
  );
  const selectedEnd = React.useMemo(
    () => (safeStartAt ? safeStartAt.add(effectiveDuration, "minute") : null),
    [safeStartAt, effectiveDuration]
  );
  const selectedRangeText =
    safeStartAt && selectedEnd
      ? `${safeStartAt.format("hh:mm A")} – ${selectedEnd.format("hh:mm A")}`
      : "";

  useEffect(() => {
    if (collapsible) {
      setCollapsed(defaultCollapsed);
    }
  }, [defaultCollapsed, collapsible]);

  useEffect(() => {
    if (!studentId || !safeDate) {
      setSlotData(null);
      if (onConflictStatusChange) {
        onConflictStatusChange({ studentId, hasConflict: false, reason: "" });
      }
      return;
    }

    let active = true;
    setLoading(true);

    getStudentSlots({
      student_id: studentId,
      date: safeDate.format("YYYY-MM-DD"),
      duration: duration || 15,
    })
      .then((res) => {
        if (!active) return;
        setSlotData(res.data || null);
      })
      .catch((err) => {
        if (!active) return;
        console.error("Failed to load student availability slots:", err);
        setSlotData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId, safeDate ? safeDate.format("YYYY-MM-DD") : null, duration]);

  // Compute live conflict with safeStartAt and duration window
  useEffect(() => {
    const slots = slotData?.slots || [];
    if (!slotData || !safeStartAt || slots.length === 0) {
      if (onConflictStatusChange) {
        onConflictStatusChange({ studentId, hasConflict: false, reason: "" });
      }
      return;
    }

    const reason = evaluateStudentSlotConflict(slots, safeStartAt, duration);
    if (onConflictStatusChange) {
      onConflictStatusChange({
        studentId,
        hasConflict: Boolean(reason),
        reason: reason || "",
      });
    }
  }, [slotData, safeStartAt, duration, studentId]);

  if (!safeDate || !studentId) return null;

  const now = dayjs();
  const isSlotPastCheck = (slot) => {
    if (slot.is_past || slot.status === "PAST") return true;
    if (slot.start_at) {
      const dt = dayjs(slot.start_at);
      if (dt.isValid() && dt.isBefore(now)) return true;
    }
    return false;
  };

  const allSlots = slotData?.slots || [];
  const visibleSlots = allSlots.filter(
    (s) => s.status === "AVAILABLE" && !isSlotPastCheck(s)
  );
  const leaves = slotData?.leaves || [];
  const sessions = slotData?.sessions || [];
  const isHoliday = slotData?.is_holiday;
  const workingHours = slotData?.working_hours || [];

  const classifiedVisibleSlots = visibleSlots.map((slot) => {
    const slotStartDt = dayjs(slot.start_at);
    const isSlotPast = isSlotPastCheck(slot);
    const isStudentAvail = Boolean(slot.is_available) && !isSlotPast;
    let isFacultyUnavailable = false;

    if (facultySlotList && Array.isArray(facultySlotList) && facultySlotList.length > 0) {
      const facultyHasSlot = facultySlotList.some((fs) => {
        if (!fs.is_available && fs.status !== "AVAILABLE") return false;
        const fsDt = dayjs(fs.start_at);
        return fsDt.isValid() && fsDt.isSame(slotStartDt, "minute");
      });
      if (!facultyHasSlot) {
        isFacultyUnavailable = true;
      }
    }

    const isClickable = isStudentAvail && !isFacultyUnavailable;
    return {
      slot,
      slotStartDt,
      isSlotPast,
      isStudentAvail,
      isFacultyUnavailable,
      isClickable,
    };
  });

  const availableCount = classifiedVisibleSlots.filter((item) => item.isClickable).length;
  const facultyNotFreeCount = classifiedVisibleSlots.filter(
    (item) => item.isStudentAvail && item.isFacultyUnavailable
  ).length;
  const studentUnavailableCount = classifiedVisibleSlots.filter(
    (item) => !item.isStudentAvail
  ).length;

  const currentConflict = selectedStartAt
    ? evaluateStudentSlotConflict(allSlots, safeStartAt || dayjs(selectedStartAt), duration)
    : null;

  return (
    <div className={`mt-2.5 p-3 rounded-xl border transition-all w-full box-border overflow-hidden ${
      currentConflict
        ? "bg-red-50/40 border-red-200"
        : "bg-white border-gray-200 shadow-xs"
    }`}>
      {/* Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-1.5 ${
          !collapsed ? "pb-2 border-b border-gray-100" : ""
        } ${collapsible ? "cursor-pointer select-none" : ""}`}
        onClick={collapsible ? () => setCollapsed(!collapsed) : undefined}
      >
        <div className="flex items-center gap-1.5 text-xs font-bold text-gray-800 truncate">
          {collapsible && (
            <span className="text-gray-400 hover:text-gray-700 transition-transform duration-200 mr-0.5 flex-shrink-0">
              {collapsed ? (
                <RightOutlined className="text-[10px]" />
              ) : (
                <DownOutlined className="text-[10px]" />
              )}
            </span>
          )}
          <UserOutlined className="text-[#0071BC] flex-shrink-0" />
          <span className="truncate">
            {slotData?.student_name || studentName || "Student"}
          </span>
          {studentTag}
          <span className="text-[11px] font-normal text-gray-500 whitespace-nowrap">
            ({safeDate ? safeDate.format("ddd, DD MMM") : ""})
          </span>
          {loading && <Spin size="small" className="ml-1" />}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Status badge when safeStartAt is chosen */}
          {safeStartAt && (
            currentConflict ? (
              <Tag color="error" className="m-0 text-[10px] font-semibold flex items-center gap-1">
                ⚠️ Conflict{collapsed ? `: ${currentConflict}` : ""}
              </Tag>
            ) : visibleSlots.length > 0 ? (
              <Tag color="success" className="m-0 text-[10px] font-semibold flex items-center gap-1">
                ✓ Available
              </Tag>
            ) : null
          )}

          {isHoliday && (
            <Tag color="volcano" className="m-0 text-[10px] font-medium">
              Institute Holiday
            </Tag>
          )}
          {slotData?.on_leave && (
            <Tag color="error" className="m-0 text-[10px] font-semibold">
              ⚠️ On Leave
            </Tag>
          )}
          {workingHours.length > 0 && (
            <Tag color="blue" className="m-0 text-[10px] font-medium">
              Hours: {workingHours.map((w) => `${w.start_time} - ${w.end_time}`).join(", ")}
            </Tag>
          )}

          {onRemove && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(studentId);
              }}
              className="text-gray-400 hover:text-red-500 text-xs px-1 py-0.5 rounded ml-1 transition"
              title="Remove student"
            >
              <CloseOutlined className="text-[11px]" />
            </button>
          )}
        </div>
      </div>

      {/* Expanded Details Body */}
      {!collapsed && (
        <div className="space-y-2.5 pt-1">
          {/* Leave details if any */}
          {leaves.length > 0 && (
            <div className="p-2 bg-amber-50/80 rounded-lg border border-amber-200 text-xs text-amber-800 space-y-0.5">
              {leaves.map((l, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-[11px]">
                  <WarningOutlined className="text-amber-600 flex-shrink-0" />
                  <span className="font-semibold">Leave:</span>
                  <span>{l.all_day ? "Full Day" : `${l.start_time} – ${l.end_time}`}</span>
                  <span className="text-gray-500 italic">({l.reason})</span>
                </div>
              ))}
            </div>
          )}

          {/* Existing session details if any */}
          {sessions.length > 0 && (
            <div className="p-2 bg-purple-50/80 rounded-lg border border-purple-200 text-xs text-purple-800 space-y-0.5">
              {sessions.map((s, idx) => (
                <div key={idx} className="flex items-center gap-1.5 text-[11px]">
                  <CalendarOutlined className="text-purple-600 flex-shrink-0" />
                  <span className="font-semibold">Scheduled Class:</span>
                  <span>{s.start_time} – {s.end_time}</span>
                  {(s.title || s.course_name) && (
                    <span className="text-gray-500 font-medium truncate">
                      ({s.title || `${s.course_name}${s.subject_name ? ` — ${s.subject_name}` : ""}`})
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Real-time Conflict Alert when current safeStartAt is chosen */}
          {currentConflict ? (
            <Alert
              type="error"
              showIcon
              message={
                <span className="font-semibold text-xs">
                  Student Availability Conflict
                </span>
              }
              description={
                <span className="text-xs">
                  Selected time <strong>{selectedRangeText || (safeStartAt ? safeStartAt.format("hh:mm A") : "")}</strong> conflicts with student&apos;s schedule: {currentConflict}. Please pick another time slot.
                </span>
              }
              className="rounded-lg text-xs"
            />
          ) : safeStartAt && visibleSlots.length > 0 && (
            <div className="p-1.5 bg-green-50 rounded-lg border border-green-200 text-xs text-green-800 flex items-center gap-1.5 font-medium">
              <CheckCircleOutlined className="text-green-600 flex-shrink-0" />
              <span>{slotData?.student_name || studentName} is available for {selectedRangeText} ({effectiveDuration} mins).</span>
            </div>
          )}

          {/* Slots Section */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-gray-500 mb-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-gray-700">
                  Student Slots ({effectiveDuration}m):
                </span>
                {selectedRangeText && (
                  <Tag
                    color={currentConflict ? "error" : "blue"}
                    className="m-0 font-semibold text-[10px] px-2 py-0 rounded-full"
                  >
                    Selected: {selectedRangeText}
                  </Tag>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded bg-white border border-gray-300"></span>
                  <span>Available ({availableCount})</span>
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded bg-[#0071BC]"></span>
                  <span className="font-semibold text-[#0071BC]">Selected</span>
                </span>
                {facultyNotFreeCount > 0 && (
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded bg-gray-200 border border-gray-300"></span>
                    <span className="text-gray-600">Faculty Not Free ({facultyNotFreeCount})</span>
                  </span>
                )}
                {studentUnavailableCount > 0 && (
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded bg-rose-50 border border-rose-300"></span>
                    <span className="text-rose-700">Student Not Available ({studentUnavailableCount})</span>
                  </span>
                )}
                {currentConflict && (
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded bg-red-600"></span>
                    <span className="font-semibold text-red-600">Conflict</span>
                  </span>
                )}
              </div>
            </div>

            {classifiedVisibleSlots.length === 0 ? (
              <div className="text-xs text-gray-400 italic py-2 text-center">
                {loading ? "Loading student slots..." : "No available slots remaining for this date."}
              </div>
            ) : (
              <div className="max-h-[160px] overflow-y-auto pr-1">
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                  {classifiedVisibleSlots.map(({ slot, slotStartDt, isSlotPast, isStudentAvail, isFacultyUnavailable, isClickable }, idx) => {
                    const isAvail = isClickable;

                    const {
                      isPrimarySelected,
                      isInVisualRange: isInBookedRange,
                      isInConflictWindow,
                    } = getSlotSelectionState(
                      slotStartDt,
                      safeStartAt,
                      selectedEnd,
                      effectiveDuration
                    );

                    let btnStyle = "bg-white text-gray-700 border-gray-300 hover:border-[#0071BC] hover:text-[#0071BC]";
                    if (isPrimarySelected && isAvail) {
                      btnStyle = "bg-[#0071BC] text-white border-[#0071BC] font-bold shadow-xs";
                    } else if (isInBookedRange && isAvail) {
                      btnStyle = "bg-[#0071BC]/85 text-white border-[#0071BC] font-semibold shadow-2xs";
                    } else if (isInConflictWindow && !isAvail) {
                      btnStyle = "bg-red-600 text-white border-red-600 font-bold ring-2 ring-red-300";
                    } else if (isSlotPast) {
                      btnStyle = "bg-gray-100 text-gray-400 border-gray-200 opacity-60 cursor-not-allowed";
                    } else if (isFacultyUnavailable && isStudentAvail) {
                      btnStyle = "bg-gray-100 text-gray-400 border-gray-200 opacity-75 cursor-not-allowed";
                    } else if (!isStudentAvail) {
                      if (slot.status === "ON_LEAVE") {
                        btnStyle = "bg-red-50 text-red-600 border-red-200 line-through opacity-80 cursor-not-allowed";
                      } else if (slot.status === "STUDENT_BUSY") {
                        btnStyle = "bg-purple-50 text-purple-700 border-purple-200 opacity-80 cursor-not-allowed";
                      } else {
                        btnStyle = "bg-rose-50 text-rose-600 border-rose-200 opacity-80 cursor-not-allowed";
                      }
                    }

                    let slotTooltip = "";
                    if (isSlotPast) {
                      slotTooltip = `${slot.start_time} – ${slot.end_time}: Past time slot (cannot be selected)`;
                    } else if (isFacultyUnavailable && isStudentAvail) {
                      slotTooltip = `${slot.start_time} – ${slot.end_time}: Faculty not free at this time`;
                    } else {
                      slotTooltip = `${slot.start_time} – ${slot.end_time}: ${slot.reason || (isAvail ? "Available" : "Student Not Available")}`;
                    }

                    return (
                      <Tooltip
                        key={idx}
                        title={slotTooltip}
                        mouseEnterDelay={0.1}
                      >
                        <button
                          type="button"
                          disabled={!isAvail}
                          onClick={() => {
                            if (isAvail && onSelectSlot) {
                              onSelectSlot(slotStartDt);
                            }
                          }}
                          className={`text-[11px] py-1 px-0.5 rounded border text-center transition-all truncate w-full ${btnStyle}`}
                        >
                          {slot.start_time}
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
