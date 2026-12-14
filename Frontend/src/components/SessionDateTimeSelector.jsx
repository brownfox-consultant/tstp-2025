"use client";

import React, { useState, useEffect, useMemo } from "react";
import dayjs from "dayjs";
import { Calendar, Button, Tag, Alert, Spin, Popover } from "antd";
import {
  CalendarOutlined,
  LeftOutlined,
  RightOutlined,
  UserOutlined,
  ClockCircleOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { getFacultySlots } from "@/app/services/tutoringService";
import {
  getSlotSelectionState,
  resolveSlotStartDayjs,
} from "@/utils/sessionListUtils";

// Constant to match tutoring settings: exclude group conflicts for 1:1 sessions
const EXCLUDE_GROUP_CONFLICTS_FOR_1TO1 = true;
const ENABLE_REQUEST_MODULE = false;

/**
 * Unified SessionDateTimeSelector component for:
 * 1) Create Session (SessionScheduleModal)
 * 2) Faculty Edit / Reschedule Modal
 * 3) Admin Edit / Reschedule Modal
 *
 * Rules:
 * - Faculty login: Only available slots are displayed. Occupied slots are hidden.
 * - Admin login: Both available and occupied slots are displayed, with occupied slots
 *   showing details of who has the session and session information in a Popover.
 * - Student login: Preserves student flow (available slots, booked slots disabled).
 */
export default function SessionDateTimeSelector({
  selectedSlotDate,
  setSelectedSlotDate,
  selectedFacultyId,
  startAt,
  setStartAt,
  setFacultyBusy,
  setAvailableGroupSessions,
  loadingSlots: propLoadingSlots,
  slotStatusMsg: propSlotStatusMsg,
  slotList: propSlotList,
  duration = 15,
  courseSubjectId = null,
  sessionType = "ONE_TO_ONE",
  excludeSessionId = null,
  mode = "ONLINE",
  role = null,
  isAdmin = false,
  isFaculty = false,
  isStudent = false,
  facultyHoliday: propFacultyHoliday,
  facultyOnLeave: propFacultyOnLeave,
  facultyName: propFacultyName = "",
  workingHours: propWorkingHours = [],
}) {
  // Determine role
  const effectiveRole =
    role ||
    (isAdmin ? "admin" : isFaculty ? "faculty" : isStudent ? "student" : "student");
  const roleIsAdmin = effectiveRole === "admin" || (isAdmin && !isFaculty);
  const roleIsFaculty =
    effectiveRole === "faculty" || (!roleIsAdmin && isFaculty);
  const roleIsStudent = !roleIsAdmin && !roleIsFaculty;

  // Auto-resolve faculty ID for faculty role if not explicitly passed
  const effectiveFacultyId = useMemo(() => {
    if (selectedFacultyId) return selectedFacultyId;
    if (roleIsFaculty && typeof window !== "undefined") {
      const stored = window.localStorage.getItem("id");
      if (stored) return parseInt(stored, 10);
    }
    return null;
  }, [selectedFacultyId, roleIsFaculty]);

  // Internal state when slotList is not managed by parent
  const [internalSlotList, setInternalSlotList] = useState([]);
  const [internalLoading, setInternalLoading] = useState(false);
  const [internalMsg, setInternalMsg] = useState("");
  const [internalHoliday, setInternalHoliday] = useState(false);
  const [internalOnLeave, setInternalOnLeave] = useState(false);
  const [internalFacultyName, setInternalFacultyName] = useState("");
  const [internalWorkingHours, setInternalWorkingHours] = useState([]);

  const isSelfManaged = propSlotList === undefined;

  useEffect(() => {
    if (!isSelfManaged) return;
    if (!effectiveFacultyId || !selectedSlotDate) {
      setInternalSlotList([]);
      setInternalMsg("");
      setInternalHoliday(false);
      setInternalOnLeave(false);
      setInternalFacultyName("");
      setInternalWorkingHours([]);
      return;
    }

    let isMounted = true;
    setInternalLoading(true);
    setInternalMsg("");
    setInternalHoliday(false);
    setInternalOnLeave(false);

    getFacultySlots({
      faculty_id: effectiveFacultyId,
      date: selectedSlotDate.format("YYYY-MM-DD"),
      duration: duration || 15,
      course_subject_id: courseSubjectId || undefined,
      session_type: sessionType || "ONE_TO_ONE",
      exclude_session_id: excludeSessionId || undefined,
      mode: mode || undefined,
    })
      .then((res) => {
        if (!isMounted) return;
        const data = res.data || {};
        setInternalFacultyName(data.faculty_name || "");
        setInternalWorkingHours(
          Array.isArray(data.working_hours) ? data.working_hours : []
        );
        if (data.is_holiday) {
          setInternalHoliday(true);
          setInternalMsg(
            data.message || "Institute Holiday — No sessions available."
          );
          setInternalSlotList([]);
        } else if (data.on_leave) {
          setInternalOnLeave(true);
          setInternalMsg(
            roleIsStudent
              ? "No slots available at this time."
              : data.message || "Faculty is on leave on this date."
          );
          setInternalSlotList([]);
        } else if (data.has_working_hours === false) {
          setInternalMsg(
            "No working hours scheduled for this faculty on this day."
          );
          setInternalSlotList([]);
        } else {
          const rawSlots = data.slots || [];
          setInternalSlotList(rawSlots);
          if (rawSlots.length === 0) {
            setInternalMsg("No available time slots remaining for this date.");
          }
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        console.error("Failed to load faculty slots:", err);
        setInternalMsg("Could not check faculty availability.");
        setInternalSlotList([]);
      })
      .finally(() => {
        if (isMounted) setInternalLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [
    isSelfManaged,
    selectedFacultyId,
    selectedSlotDate ? selectedSlotDate.format("YYYY-MM-DD") : null,
    duration,
    courseSubjectId,
    sessionType,
    excludeSessionId,
    mode,
    roleIsStudent,
  ]);

  const activeSlotList = isSelfManaged ? internalSlotList : propSlotList || [];
  const activeLoading = isSelfManaged ? internalLoading : propLoadingSlots;
  const activeMsg = isSelfManaged ? internalMsg : propSlotStatusMsg;
  const activeHoliday = isSelfManaged ? internalHoliday : propFacultyHoliday;
  const activeOnLeave = isSelfManaged ? internalOnLeave : propFacultyOnLeave;
  const activeFacultyName = isSelfManaged ? internalFacultyName : propFacultyName;
  const activeWorkingHours = isSelfManaged
    ? internalWorkingHours
    : Array.isArray(propWorkingHours)
    ? propWorkingHours
    : [];

  // Filter slots according to role:
  // 1. Student login:
  //    - Show only genuinely available slots (keep occupied and Zoom host-busy slots hidden).
  // 2. Admin and Faculty logins:
  //    - Show all slots (available, occupied, and Zoom host-busy) so occupancy & host status are visible.
  const displaySlots = activeSlotList.filter((slot) => {
    if (roleIsStudent) {
      return slot.status === "AVAILABLE";
    }
    return true;
  });

  const effectiveDuration = Number(duration) || 15;
  const selectedStart = useMemo(
    () => resolveSlotStartDayjs(startAt, selectedSlotDate),
    [startAt, selectedSlotDate]
  );
  const selectedEnd = useMemo(
    () => (selectedStart ? selectedStart.add(effectiveDuration, "minute") : null),
    [selectedStart, effectiveDuration]
  );
  const selectedRangeText =
    selectedStart && selectedEnd
      ? `${selectedStart.format("hh:mm A")} – ${selectedEnd.format("hh:mm A")}`
      : "";
  const availableCount = displaySlots.filter((s) => s.status === "AVAILABLE").length;
  const hostBusyCount = displaySlots.filter((s) => s.status === "ZOOM_HOSTS_BUSY").length;
  const occupiedCount = displaySlots.length - availableCount - hostBusyCount;

  return (
    <div className="p-3.5 bg-gray-50/70 border border-gray-200 rounded-2xl space-y-3">
      <div className="flex items-center justify-between gap-1 pb-2 border-b border-gray-200">
        <label className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
          <CalendarOutlined className="text-[#0071BC]" />
          Date & Time Slot <span className="text-red-500">*</span>
        </label>
      </div>

      {/* Calendar Card */}
      <div className="border border-gray-200 rounded-xl bg-white shadow-xs overflow-hidden">
        <Calendar
          fullscreen={false}
          value={selectedSlotDate}
          onSelect={(newDate, info) => {
            const today = dayjs().startOf("day");
            const maxAllowedDate =
              roleIsAdmin || roleIsFaculty
                ? dayjs().add(6, "month").endOf("month")
                : dayjs().endOf("month");

            let targetDate = newDate;
            if (targetDate && targetDate.isBefore(today)) {
              targetDate = today;
            } else if (targetDate && targetDate.isAfter(maxAllowedDate)) {
              targetDate = maxAllowedDate;
            }
            setSelectedSlotDate(targetDate);
            if (!info || info.source === "date") {
              setStartAt(null);
              if (setFacultyBusy) setFacultyBusy(false);
            }
          }}
          disabledDate={(c) => {
            if (!c) return false;
            const today = dayjs().startOf("day");
            if (roleIsAdmin || roleIsFaculty) {
              const maxAdminDate = dayjs().add(6, "month").endOf("month");
              return c.isBefore(today) || c.isAfter(maxAdminDate);
            }
            const endOfCurrentMonth = dayjs().endOf("month");
            return c.isBefore(today) || c.isAfter(endOfCurrentMonth);
          }}
          headerRender={({ value, onChange }) => {
            const currentMonth = value.format("MMMM YYYY");
            const today = dayjs().startOf("day");
            const canGoPrev = value.isAfter(today, "month");
            const maxAdminDate = dayjs().add(6, "month").endOf("month");
            const canGoNext =
              roleIsAdmin || roleIsFaculty
                ? value.isBefore(maxAdminDate, "month")
                : false;

            return (
              <div className="flex items-center justify-between px-3 py-2 bg-gray-50 border-b border-gray-200">
                <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                  <CalendarOutlined className="text-[#0071BC]" /> {currentMonth}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    type="text"
                    icon={<LeftOutlined style={{ fontSize: 10 }} />}
                    disabled={!canGoPrev}
                    onClick={() => onChange(value.subtract(1, "month"))}
                    className="flex items-center justify-center w-6 h-6 p-0 rounded hover:bg-gray-200"
                  />
                  <Button
                    size="small"
                    type="text"
                    icon={<RightOutlined style={{ fontSize: 10 }} />}
                    disabled={!canGoNext}
                    onClick={() => onChange(value.add(1, "month"))}
                    className="flex items-center justify-center w-6 h-6 p-0 rounded hover:bg-gray-200"
                  />
                </div>
              </div>
            );
          }}
        />
        <div className="px-3 py-1.5 bg-gray-50 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
          <span>Selected Date:</span>
          <span className="font-semibold text-gray-800">
            {selectedSlotDate
              ? selectedSlotDate.format("dddd, DD MMMM YYYY")
              : "Today"}
          </span>
        </div>
      </div>

      {/* Available Time Slots Section */}
      <div className="border border-gray-200 rounded-xl bg-white p-3 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-gray-100">
          <div className="flex items-center gap-1.5 text-xs font-bold text-gray-800 truncate">
            <UserOutlined className="text-[#0071BC] flex-shrink-0" />
            <span className="truncate">
              {activeFacultyName || "Faculty"}
            </span>
            <span className="text-[11px] font-normal text-gray-500 whitespace-nowrap">
              ({selectedSlotDate ? selectedSlotDate.format("ddd, DD MMM") : "Today"})
            </span>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            {selectedStart && selectedEnd && (
              <Tag
                color={selectedStart.isBefore(dayjs()) ? "error" : "green"}
                className="m-0 font-semibold text-[10px] px-2 py-0 rounded-full"
              >
                Selected: {selectedRangeText}
                {selectedStart.isBefore(dayjs()) ? " (Past)" : ""}
              </Tag>
            )}
            {activeWorkingHours.length > 0 && (
              <Tag color="blue" className="m-0 text-[10px] font-medium">
                Hours: {activeWorkingHours.map((w) => `${w.start_time} - ${w.end_time}`).join(", ")}
              </Tag>
            )}
          </div>
        </div>

        <div className="pt-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-gray-500 mb-1.5">
            <span className="font-medium text-gray-700">
              Faculty Slots ({effectiveDuration}m):
            </span>
            {effectiveFacultyId && displaySlots.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-[10px]">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded bg-white border border-gray-300"></span>
                  <span>Available ({availableCount})</span>
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded bg-[#0071BC]"></span>
                  <span className="font-semibold text-[#0071BC]">Selected</span>
                </span>
                {!roleIsStudent && (
                  <>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded bg-gray-200 border border-gray-300"></span>
                      <span className="text-gray-600">Occupied ({occupiedCount})</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded bg-amber-100 border border-amber-400"></span>
                      <span className="text-amber-700 font-medium">Host Not Free ({hostBusyCount})</span>
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
          {!effectiveFacultyId ? (
            <div className="py-6 text-center text-xs text-gray-400 italic">
              <UserOutlined className="text-xl mb-1 text-gray-300 block" />
              {roleIsFaculty
                ? "Loading available slots..."
                : "Select a faculty member to view available slots."}
            </div>
          ) : activeLoading ? (
            <div className="py-8 text-center">
              <Spin size="small" />
              <div className="text-xs text-gray-400 mt-2">
                Checking faculty availability...
              </div>
            </div>
          ) : activeHoliday ? (
            <div className="py-3">
              <Alert
                type="warning"
                showIcon
                message="Institute Holiday"
                description={
                  activeMsg ||
                  "The institute is closed on this date. No slots available."
                }
                className="text-xs text-left rounded-lg"
              />
            </div>
          ) : activeOnLeave ? (
            <div className="py-3">
              <Alert
                type="warning"
                showIcon
                message={
                  roleIsStudent
                    ? "No slots available at this time."
                    : "Faculty on Leave"
                }
                description={
                  roleIsStudent
                    ? undefined
                    : activeMsg ||
                      "The selected faculty is on leave on this date."
                }
                className="text-xs text-left rounded-lg"
              />
            </div>
          ) : activeMsg && activeSlotList.length === 0 ? (
            <div className="py-4">
              <Alert
                type="info"
                showIcon
                message={activeMsg}
                description="Please select another date on the calendar above."
                className="text-xs text-left rounded-lg"
              />
            </div>
          ) : displaySlots.length > 0 ? (
            <div className="max-h-[220px] overflow-y-auto pr-1">
              <div className="grid grid-cols-4 sm:grid-cols-4 gap-1.5">
                {displaySlots.map((slot, idx) => {
                  const isAvailable = slot.status === "AVAILABLE";
                  const slotStartDt = dayjs(slot.start_at);
                  const {
                    isPrimarySelected,
                    isInVisualRange: isInBookedRange,
                    isInConflictWindow,
                  } = getSlotSelectionState(
                    slotStartDt,
                    selectedStart,
                    selectedEnd,
                    effectiveDuration
                  );

                  const slotEndDt = slotStartDt.isValid()
                    ? slotStartDt.add(effectiveDuration, "minute")
                    : slot.end_at
                    ? dayjs(slot.end_at)
                    : null;
                  const timeLabel = slotStartDt.isValid()
                    ? slotStartDt.format("hh:mm A")
                    : slot.start_time;
                  const rangeTitle =
                    slotEndDt && slotEndDt.isValid()
                      ? `${timeLabel} – ${slotEndDt.format("hh:mm A")}`
                      : timeLabel;

                  if (isAvailable) {
                    return (
                      <button
                        type="button"
                        key={idx}
                        title={rangeTitle}
                        onClick={() => {
                          setStartAt(slotStartDt);
                          if (setFacultyBusy) setFacultyBusy(false);
                        }}
                        className={`text-xs py-1.5 px-1 rounded-md border font-medium text-center transition-all ${
                          isPrimarySelected
                            ? "bg-[#0071BC] text-white border-[#0071BC] font-bold shadow-sm"
                            : isInBookedRange
                            ? "bg-[#0071BC]/85 text-white border-[#0071BC] font-semibold shadow-2xs"
                            : "bg-white text-gray-700 border-gray-300 hover:border-[#0071BC] hover:text-[#0071BC] hover:bg-blue-50/50"
                        }`}
                      >
                        {timeLabel}
                      </button>
                    );
                  } else if (
                    roleIsStudent &&
                    slot.status === "GROUP_BUSY" &&
                    ENABLE_REQUEST_MODULE &&
                    !EXCLUDE_GROUP_CONFLICTS_FOR_1TO1
                  ) {
                    return (
                      <button
                        type="button"
                        key={idx}
                        onClick={() => {
                          setStartAt(slotStartDt);
                          if (
                            setAvailableGroupSessions &&
                            slot.group_session
                          ) {
                            setAvailableGroupSessions([slot.group_session]);
                          }
                          if (setFacultyBusy) setFacultyBusy(true);
                        }}
                        title="Faculty has a group class at this time. Click to join."
                        className={`text-xs py-1.5 px-1 rounded-md border font-medium text-center transition-all ${
                          isPrimarySelected || isInBookedRange
                            ? "bg-orange-500 text-white border-orange-500 font-bold"
                            : "bg-orange-50 text-orange-700 border-orange-300 hover:bg-orange-100"
                        }`}
                      >
                        {timeLabel} (Grp)
                      </button>
                    );
                  } else if (!roleIsStudent) {
                    // Admin and Faculty views: Show occupied & host-busy slots with hover details. Cannot be booked.
                    const isHostBusy = slot.status === "ZOOM_HOSTS_BUSY";
                    const occ = slot.occupied_info;
                    const popoverTitle = (
                      <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-1.5 pt-0.5">
                        <span
                          className={`font-bold text-xs flex items-center gap-1.5 ${
                            isHostBusy ? "text-amber-700" : "text-red-600"
                          }`}
                        >
                          <UserOutlined className={isHostBusy ? "text-amber-600" : "text-red-500"} />
                          {isHostBusy ? "Host Not Free (Zoom)" : "Occupied Details"}
                        </span>
                        {occ?.session_type && (
                          <Tag
                            color={
                              occ.session_type === "GROUP"
                                ? "blue"
                                : occ.session_type === "ONLINE"
                                ? "orange"
                                : "purple"
                            }
                            className="text-[10px] m-0 font-medium"
                          >
                            {occ.session_type}
                          </Tag>
                        )}
                      </div>
                    );

                    const popoverContent = occ ? (
                      <div className="text-xs space-y-2 py-1 min-w-[260px] max-w-[330px] text-gray-700">
                        {occ.conflict_reason && (
                          <div className="p-2 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold text-[11px] leading-snug">
                            ⚠️ {occ.conflict_reason}
                          </div>
                        )}

                        {occ.concurrent_sessions && occ.concurrent_sessions.length > 0 ? (
                          <div className="space-y-2">
                            <div className="text-[11px] font-bold text-gray-700 border-b border-gray-200 pb-1 flex items-center justify-between">
                              <span>Occupying Session(s):</span>
                              <span className="text-[10px] font-semibold text-gray-500">
                                {occ.concurrent_sessions.length} active
                              </span>
                            </div>
                            {occ.concurrent_sessions.map((cs, cIdx) => (
                              <div
                                key={cIdx}
                                className="p-2 rounded-lg bg-gray-50/90 border border-gray-200 text-xs space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2 pb-1 border-b border-gray-200">
                                  <span className="font-bold text-blue-700 text-[11px] truncate">
                                    {cs.title ||
                                      (cs.course_name && cs.subject_name
                                        ? `${cs.course_name} — ${cs.subject_name}`
                                        : cs.course_name || `Session ${cIdx + 1}`)}{" "}
                                    <Tag className="text-[9px] m-0 py-0 px-1 font-medium" color={cs.session_type === "GROUP" ? "blue" : "purple"}>
                                      {cs.session_type}
                                    </Tag>
                                  </span>
                                  <span className="text-gray-600 font-semibold text-[10px] shrink-0">
                                    {cs.session_date ? `${cs.session_date} · ` : ""}
                                    {cs.start_time} – {cs.end_time}
                                  </span>
                                </div>
                                <div className="text-[11px]">
                                  <span className="text-gray-500 font-medium">Course:</span>{" "}
                                  <span className="font-bold text-gray-900">
                                    {cs.course_name || "Course N/A"}
                                    {cs.subject_name ? ` — ${cs.subject_name}` : ""}
                                  </span>
                                </div>
                                <div className="text-[11px]">
                                  <span className="text-gray-500 font-medium">Faculty:</span>{" "}
                                  <span className="font-bold text-indigo-700">
                                    {cs.faculty_name || "Faculty Member"}
                                  </span>
                                </div>
                                <div className="text-[11px]">
                                  <span className="text-gray-500 font-medium">Student(s):</span>{" "}
                                  <span className="font-bold text-blue-800">
                                    {cs.student_name || "Enrolled Student"}
                                  </span>
                                </div>
                                {cs.host_email ? (
                                  <div className="text-[10px]">
                                    <span className="text-gray-500 font-medium">Zoom Host:</span>{" "}
                                    <span className="text-gray-600 font-mono">
                                      {cs.host_email}
                                    </span>
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="space-y-1.5 p-2 rounded-lg bg-gray-50/90 border border-gray-200 text-xs">
                            {occ.title && (
                              <div className="font-bold text-gray-900 pb-1 border-b border-gray-200">
                                {occ.title}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-2 pb-1 border-b border-gray-200">
                              <span className="text-gray-500 font-medium">Time Slot:</span>
                              <span className="font-bold text-gray-900">
                                {occ.session_date ? `${occ.session_date} · ` : ""}
                                {occ.start_time} – {occ.end_time}
                              </span>
                            </div>
                            <div>
                              <span className="text-gray-500 font-medium">Course:</span>{" "}
                              <span className="font-bold text-gray-900">
                                {occ.course_name || "Course not assigned"}
                                {occ.subject_name ? ` — ${occ.subject_name}` : ""}
                              </span>
                            </div>
                            <div>
                              <span className="text-gray-500 font-medium">Faculty:</span>{" "}
                              <span className="font-bold text-indigo-700">
                                {occ.faculty_name || "Faculty Member"}
                              </span>
                            </div>
                            <div>
                              <span className="text-gray-500 font-medium">Student(s):</span>{" "}
                              <span className="font-bold text-blue-800">
                                {occ.student_name || "Enrolled Student"}
                              </span>
                            </div>
                            {occ.mode && (
                              <div>
                                <span className="text-gray-500 font-medium">Mode:</span>{" "}
                                <span className="text-gray-700 font-medium">
                                  {occ.mode}
                                  {occ.location ? ` (${occ.location})` : ""}
                                </span>
                              </div>
                            )}
                          </div>
                        )}

                        <div className={`pt-1.5 border-t border-gray-100 text-[10px] font-medium italic text-center ${isHostBusy ? "text-amber-700" : "text-red-500"}`}>
                          {isHostBusy
                            ? "Cannot be booked — all Zoom hosts are busy at this time."
                            : "Cannot be booked — this slot is occupied."}
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs py-1 text-gray-500">
                        {isHostBusy
                          ? "Host not free — all Zoom hosts are busy at this time."
                          : "Slot unavailable / occupied by another session."}
                      </div>
                    );

                    return (
                      <Popover
                        key={idx}
                        title={popoverTitle}
                        content={popoverContent}
                        trigger="hover"
                        placement="top"
                      >
                        <button
                          type="button"
                          disabled
                          title={rangeTitle}
                          className={`text-xs py-1.5 px-1 rounded-md border text-center cursor-not-allowed opacity-90 transition-colors ${
                            isInConflictWindow
                              ? "bg-red-100 text-red-700 border-red-400 font-semibold"
                              : isHostBusy
                              ? "bg-amber-50 text-amber-700 border-amber-300 font-medium"
                              : "bg-gray-100 text-gray-400 border-gray-300"
                          }`}
                        >
                          {timeLabel}
                        </button>
                      </Popover>
                    );
                  } else {
                    // In Student login: keep occupied and host-busy slots hidden
                    return null;
                  }
                })}
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-gray-400 italic">
              <ClockCircleOutlined className="text-xl mb-1 text-gray-300 block" />
              No slots available for this date.
            </div>
          )}
        </div>

        {selectedStart && (
          <div className="mt-2 pt-2 border-t border-gray-100 flex flex-col gap-1 text-[11px] text-gray-600">
            <div className="flex items-center justify-between">
              <span>Selected Slot:</span>
              <span className={`font-semibold ${selectedStart.isBefore(dayjs()) ? "text-red-600" : "text-gray-900"}`}>
                {selectedRangeText || String(startAt)}
              </span>
            </div>
            {selectedStart.isBefore(dayjs()) && (
              <div className="text-[11px] text-red-600 font-semibold flex items-center gap-1">
                ⚠️ Selected time is in the past. Please select an upcoming slot.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
