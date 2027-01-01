"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import {
  Button,
  Select,
  Dropdown,
  Drawer,
  Switch,
  Tag,
  Spin,
  Badge,
  Empty,
  Tooltip,
  message,
} from "antd";
import {
  LeftOutlined,
  RightOutlined,
  FilterOutlined,
  PlusOutlined,
  DownOutlined,
  CalendarOutlined,
  ReloadOutlined,
  CheckCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getTutoringCalendar, getBookableOptions } from "@/app/services/tutoringService";
import { getHomeworkCalendarEvents } from "@/app/services/homeworkService";
import { getFacultyList } from "@/app/services/availabilityService";
import { getCalendarSyncStatus } from "@/app/services/calendarSyncService";
import EventDetailModal from "./EventDetailModal";
import SessionScheduleModal from "@/components/SessionScheduleModal";
import GoogleCalendarDrawer, { GoogleGIcon } from "./GoogleCalendarDrawer";
import "./calendar.css";

const VIEW_OPTIONS = [
  { label: "Month (Compact)", value: "dayGridMonth" },
  { label: "Week", value: "timeGridWeek" },
  { label: "Day", value: "timeGridDay" },
  { label: "List", value: "listWeek" },
];

export default function CalendarComponent({
  role = "admin",
  currentUserId,
  studentUser = null,
  linkedChildren = [],
  pageTitle,
  pageSubtitle,
}) {
  const calendarRef = useRef(null);
  const dateRangeRef = useRef({ from: "", to: "" });
  const isFirstMount = useRef(true);

  // Calendar View State
  const [currentView, setCurrentView] = useState("dayGridMonth");
  const [currentTitle, setCurrentTitle] = useState("");
  const [calendarDateRange, setCalendarDateRange] = useState({ from: "", to: "" });

  // Data State
  const [loading, setLoading] = useState(false);
  const [calendarData, setCalendarData] = useState({
    timezone: "UTC",
    sessions: [],
    leaves: [],
    holidays: [],
    working_windows: [],
  });
  const [homeworkEvents, setHomeworkEvents] = useState([]);

  // Filter States
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [selectedFacultyId, setSelectedFacultyId] = useState(null);
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState(null);
  const [selectedSessionType, setSelectedSessionType] = useState(null);
  const [selectedMode, setSelectedMode] = useState(null);
  const [selectedStatus, setSelectedStatus] = useState(null);
  const [selectedChildId, setSelectedChildId] = useState(null);

  // Option lists for filters
  const [facultyList, setFacultyList] = useState([]);
  const [coursesData, setCoursesData] = useState([]);

  // Selected session for detail popover/card
  const [selectedSession, setSelectedSession] = useState(null);
  const [detailModalOpen, setDetailModalOpen] = useState(false);

  // Add / Schedule Session Modal
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [prefilledDate, setPrefilledDate] = useState(null);
  const [prefilledTime, setPrefilledTime] = useState(null);

  // Google Calendar Sync State (Module H)
  const [gcalDrawerOpen, setGcalDrawerOpen] = useState(false);
  const [gcalStatus, setGcalStatus] = useState(null);

  const fetchGcalStatus = useCallback(async () => {
    if (role !== "faculty" && role !== "student" && role !== "parent" && role !== "admin") return;
    try {
      const res = await getCalendarSyncStatus();
      if (res?.data) {
        setGcalStatus(res.data);
      }
    } catch (err) {
      // Feature disabled or forbidden, silently keep null
    }
  }, [role]);

  useEffect(() => {
    fetchGcalStatus();
  }, [fetchGcalStatus]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const gcalParam = url.searchParams.get("gcal");
      if (gcalParam === "connected") {
        message.success("Google Calendar connected successfully! Your upcoming sessions are syncing.");
        url.searchParams.delete("gcal");
        window.history.replaceState({}, "", url.toString());
        fetchGcalStatus();
      } else if (gcalParam === "error") {
        const reason = url.searchParams.get("reason") || "Connection failed";
        message.error(`Google Calendar connection failed: ${reason}`);
        url.searchParams.delete("gcal");
        url.searchParams.delete("reason");
        window.history.replaceState({}, "", url.toString());
      }
    }
  }, [fetchGcalStatus]);

  // Load filter options on mount
  useEffect(() => {
    if (role === "admin") {
      getFacultyList()
        .then((res) => setFacultyList(res.data?.results || res.data || []))
        .catch(() => { });
    }
    if (role === "admin" || role === "faculty") {
      getBookableOptions()
        .then((res) => {
          const list = Array.isArray(res.data)
            ? res.data
            : res.data?.courses || res.data?.results || [];
          setCoursesData(list);
        })
        .catch(() => { });
    }
  }, [role]);

  // Handle Faculty Filter change with cascading reset for Course and Subject
  const handleFacultyFilterChange = (val) => {
    setSelectedFacultyId(val);
    if (val) {
      const validCourses = (coursesData || []).filter((c) =>
        (c.subjects || []).some((s) =>
          (s.faculties || []).some((f) => String(f.id) === String(val))
        )
      );
      if (selectedCourseId && !validCourses.some((c) => (c.course_id || c.id) === selectedCourseId)) {
        setSelectedCourseId(null);
        setSelectedSubjectId(null);
      } else if (selectedSubjectId) {
        const validSubjects = new Set();
        validCourses.forEach((c) => {
          (c.subjects || []).forEach((s) => {
            if ((s.faculties || []).some((f) => String(f.id) === String(val))) {
              validSubjects.add(s.subject_id || s.id);
            }
          });
        });
        if (!validSubjects.has(selectedSubjectId)) {
          setSelectedSubjectId(null);
        }
      }
    }
  };

  // Filter courses based on selected faculty member (in admin login) or current faculty options
  const filteredCourses = useMemo(() => {
    if (!selectedFacultyId) return coursesData || [];
    return (coursesData || []).filter((c) =>
      (c.subjects || []).some((s) =>
        (s.faculties || []).some((f) => String(f.id) === String(selectedFacultyId))
      )
    );
  }, [coursesData, selectedFacultyId]);

  // Derived options for Course dropdown
  const courseOptions = useMemo(() => {
    return filteredCourses.map((c) => ({
      label: c.course_name || c.name,
      value: c.course_id || c.id,
    }));
  }, [filteredCourses]);

  // Derived options for Subject dropdown
  const subjectOptions = useMemo(() => {
    if (selectedCourseId) {
      const c = filteredCourses.find((item) => (item.course_id || item.id) === selectedCourseId);
      return (c?.subjects || [])
        .filter((s) => {
          if (!selectedFacultyId) return true;
          return (s.faculties || []).some(
            (f) => String(f.id) === String(selectedFacultyId)
          );
        })
        .map((s) => ({
          label: s.subject_name || s.name,
          value: s.subject_id || s.id,
        }));
    }

    // All unique subjects across filtered courses
    const seen = new Set();
    const list = [];
    filteredCourses.forEach((c) => {
      (c.subjects || []).forEach((s) => {
        if (selectedFacultyId) {
          const hasFaculty = (s.faculties || []).some(
            (f) => String(f.id) === String(selectedFacultyId)
          );
          if (!hasFaculty) return;
        }
        const id = s.subject_id || s.id;
        if (!seen.has(id)) {
          seen.add(id);
          list.push({
            label: s.subject_name || s.name,
            value: id,
          });
        }
      });
    });
    return list;
  }, [filteredCourses, selectedCourseId, selectedFacultyId]);

  // Count active filters for badge
  const activeFilterCount = [
    selectedFacultyId,
    selectedCourseId,
    selectedSubjectId,
    selectedSessionType,
    selectedMode,
    selectedStatus,
    selectedChildId,
  ].filter(Boolean).length;

  // Fetch Calendar Data
  const fetchCalendar = useCallback(
    async (fromStr, toStr) => {
      const from = fromStr || dateRangeRef.current.from || calendarDateRange.from;
      const to = toStr || dateRangeRef.current.to || calendarDateRange.to;
      if (!from || !to) return;

      setLoading(true);
      try {
        const params = {
          from,
          to,
          include_cancelled: true,
        };
        if (selectedFacultyId) params.faculty_id = selectedFacultyId;
        if (selectedCourseId) params.course_id = selectedCourseId;
        if (selectedSubjectId) params.subject_id = selectedSubjectId;
        if (selectedSessionType) params.session_type = selectedSessionType;
        if (selectedMode) params.mode = selectedMode;
        if (selectedStatus) params.status = selectedStatus;
        if (role === "parent" && selectedChildId) params.student_id = selectedChildId;

        const res = await getTutoringCalendar(params);
        setCalendarData(
          res.data || {
            timezone: "UTC",
            sessions: [],
            leaves: [],
            holidays: [],
            working_windows: [],
          }
        );
        // Fetch homework due dates (silently skipped if backdoor-gated)
        getHomeworkCalendarEvents({
          start: `${from}T00:00:00`,
          end: `${to}T23:59:59`,
        })
          .then((hwRes) => setHomeworkEvents(hwRes?.data?.results || []))
          .catch(() => setHomeworkEvents([]));
      } catch (err) {
        console.error("Failed to fetch tutoring calendar:", err);
      } finally {
        setLoading(false);
      }
    },
    [
      selectedFacultyId,
      selectedCourseId,
      selectedSubjectId,
      selectedSessionType,
      selectedMode,
      selectedStatus,
      selectedChildId,
      role,
      calendarDateRange.from,
      calendarDateRange.to,
    ]
  );

  // Refetch when filters change
  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    const from = dateRangeRef.current.from || calendarDateRange.from;
    const to = dateRangeRef.current.to || calendarDateRange.to;
    if (from && to) {
      fetchCalendar(from, to);
    }
  }, [
    selectedFacultyId,
    selectedCourseId,
    selectedSubjectId,
    selectedSessionType,
    selectedMode,
    selectedStatus,
    selectedChildId,
    fetchCalendar,
  ]);

  // FullCalendar datesSet callback (handles navigation and range changes)
  const handleDatesSet = (dateInfo) => {
    const from = dayjs(dateInfo.start).format("YYYY-MM-DD");
    // dateInfo.end is exclusive in FullCalendar, format as YYYY-MM-DD
    const to = dayjs(dateInfo.end).format("YYYY-MM-DD");

    dateRangeRef.current = { from, to };
    setCalendarDateRange({ from, to });
    setCurrentTitle(dateInfo.view.title);
    fetchCalendar(from, to);
  };

  // Navigation handlers
  const handlePrev = () => {
    const api = calendarRef.current?.getApi();
    if (api) api.prev();
  };

  const handleNext = () => {
    const api = calendarRef.current?.getApi();
    if (api) api.next();
  };

  const handleToday = () => {
    const api = calendarRef.current?.getApi();
    if (api) api.today();
  };

  const handleViewChange = (viewKey) => {
    setCurrentView(viewKey);
    const api = calendarRef.current?.getApi();
    if (api) api.changeView(viewKey);
  };

  // Build events array for FullCalendar
  const calendarEvents = [];

  // 1. Session Events
  (calendarData.sessions || []).forEach((s) => {
    const is1to1 = s.session_type === "ONE_TO_ONE";
    const isCancelled = s.status === "CANCELLED";
    const isCompleted = s.status === "COMPLETED";
    const isMissed = s.status === "MISSED";

    let className = is1to1 ? "fc-event-1to1" : "fc-event-group";
    if (isCancelled) className = "fc-event-cancelled";
    if (isMissed) className = "fc-event-missed";
    if (isCompleted) className += " fc-event-completed";

    let eventTitle = s.faculty_name || "Session";
    if (role === "faculty") {
      eventTitle =
        s.session_type === "GROUP"
          ? `${s.course_name} (${s.participant_count || 0})`
          : s.participants?.[0]?.student_name || "Student Session";
    } else if (role === "student") {
      eventTitle = s.faculty_name || "Faculty Session";
    } else if (role === "admin") {
      eventTitle =
        s.session_type === "GROUP"
          ? `${s.course_name} (Group)`
          : s.participants?.[0]?.student_name
            ? `${s.participants[0].student_name} (${s.faculty_name})`
            : s.faculty_name;
    }

    calendarEvents.push({
      id: `session-${s.id}`,
      title: eventTitle,
      start: s.start_at,
      end: s.end_at,
      className,
      extendedProps: {
        rawSession: s,
        is1to1,
        isCancelled,
        isCompleted,
      },
    });
  });

  // 2. Background Layers: Working Hours Windows
  (calendarData.working_windows || []).forEach((w, idx) => {
    calendarEvents.push({
      id: `window-${idx}`,
      start: w.start_at,
      end: w.end_at,
      display: "background",
      className: "fc-bg-working-window",
    });
  });

  // 3. Background Layers: Leaves
  (calendarData.leaves || []).forEach((l) => {
    calendarEvents.push({
      id: `leave-${l.id}`,
      title: `Leave: ${l.reason || "Faculty Leave"}`,
      start: l.start_at,
      end: l.end_at,
      allDay: l.all_day,
      display: "background",
      className: "fc-bg-leave",
    });
  });

  // 4. Holidays: Both visible event badge and day cell highlight
  (calendarData.holidays || []).forEach((h) => {
    // Visible event badge
    calendarEvents.push({
      id: `holiday-${h.id}`,
      title: h.name,
      start: h.date,
      allDay: true,
      className: "fc-event-holiday",
      extendedProps: {
        isHoliday: true,
        holidayName: h.name,
      },
    });
    // Background highlight
    calendarEvents.push({
      id: `holiday-bg-${h.id}`,
      start: h.date,
      allDay: true,
      display: "background",
      className: "fc-bg-holiday",
    });
  });

  // 5. Homework Due Dates
  (homeworkEvents || []).forEach((hw) => {
    calendarEvents.push({
      id: `hw-due-${hw.id}`,
      title: `HW Due: ${hw.title}`,
      start: hw.due_at,
      allDay: false,
      backgroundColor: "#0071BC",
      borderColor: "#0071BC",
      textColor: "#FFFFFF",
      extendedProps: {
        isHomework: true,
        homeworkId: hw.id,
        homework: hw,
      },
    });
  });

  // Event Click Handler -> opens detail popover
  const handleEventClick = (info) => {
    if (info.event.extendedProps?.isHomework) {
      message.info(`Homework Due: ${info.event.extendedProps.homework?.title || "Homework"}`);
      return;
    }
    const raw = info.event.extendedProps?.rawSession;
    if (raw) {
      setSelectedSession(raw);
      setDetailModalOpen(true);
    }
  };

  // Date Click Handler -> optionally schedule session
  const handleDateClick = (info) => {
    if (role === "admin" || (role === "student" && studentUser) || role === "faculty") {
      setPrefilledDate(info.dateStr);
      setPrefilledTime(info.date ? dayjs(info.date).format("HH:mm") : null);
      setScheduleModalOpen(true);
    }
  };

  // Module H: Render Google Calendar Button for Top Header
  const renderGoogleCalendarButton = () => {
    if (
      !gcalStatus?.feature_enabled &&
      gcalStatus !== null &&
      role !== "admin" &&
      role !== "faculty" &&
      role !== "student"
    ) {
      return null;
    }

    return (
      <Tooltip
        title={
          gcalStatus?.connected
            ? `Google Calendar Sync: ${gcalStatus.google_email || "Connected"}`
            : gcalStatus?.status === "NEEDS_RECONNECT"
              ? "Google Calendar Sync needs reconnect"
              : "Connect Google Calendar Sync"
        }
      >
        <Button
          icon={<GoogleGIcon size={16} />}
          onClick={() => setGcalDrawerOpen(true)}
          className="rounded-md text-xs sm:text-sm font-semibold border-gray-300 bg-white hover:border-[#0071BC] hover:text-[#0071BC] flex items-center gap-2 p-4 shadow-xs transition self-start sm:self-auto"
        >
          <span>Google Calendar Sync</span>
          {gcalStatus?.connected && (
            <span className="flex items-center gap-1.5 text-xs text-emerald-600 font-medium ml-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse" />
              <span className="hidden sm:inline">Connected</span>
            </span>
          )}
          {gcalStatus?.status === "NEEDS_RECONNECT" && (
            <span className="flex items-center gap-1.5 text-xs text-amber-600 font-medium ml-1">
              <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
              <span className="hidden sm:inline">Reconnect</span>
            </span>
          )}
        </Button>
      </Tooltip>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Page Header (next to Calendar / My Calendar page title) */}
      {pageTitle ? (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-1">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 tracking-tight">{pageTitle}</h1>
            {pageSubtitle && (
              <p className="text-xs text-gray-500 mt-0.5">{pageSubtitle}</p>
            )}
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            {renderGoogleCalendarButton()}
          </div>
        </div>
      ) : (
        <div className="flex justify-end pb-1">
          {renderGoogleCalendarButton()}
        </div>
      )}

      {/* Main Calendar Card */}
      <div className="wise-calendar-container bg-white rounded-lg border border-gray-200 shadow-sm overflow-hidden p-4 space-y-3">
        {/* Header Controls (matching Reference Screenshot 1) */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pb-3 border-b border-gray-100">
          {/* Left: Month Title & Navigation */}
          <div className="flex items-center gap-3">
            <h2 className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">
              {currentTitle || "Calendar"}
            </h2>
            <Button
              size="small"
              onClick={handleToday}
              className="rounded-lg text-xs font-semibold px-3 py-1 text-gray-700 hover:text-black border-gray-300"
            >
              Today
            </Button>
            <div className="flex items-center gap-1">
              <Button
                size="small"
                type="text"
                icon={<LeftOutlined style={{ fontSize: 11 }} />}
                onClick={handlePrev}
                className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 text-gray-600"
              />
              <Button
                size="small"
                type="text"
                icon={<RightOutlined style={{ fontSize: 11 }} />}
                onClick={handleNext}
                className="w-7 h-7 flex items-center justify-center rounded hover:bg-gray-100 text-gray-600"
              />
            </div>
          </div>

          {/* Right: View Switcher, Filter, and Add Session */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* View Dropdown */}
            <Dropdown
              menu={{
                items: VIEW_OPTIONS.map((opt) => ({
                  key: opt.value,
                  label: opt.label,
                  onClick: () => handleViewChange(opt.value),
                })),
              }}
              trigger={["click"]}
            >
              <Button className="rounded-lg text-xs font-medium border-gray-300 flex items-center gap-2 px-3 py-1.5">
                <span>
                  {VIEW_OPTIONS.find((v) => v.value === currentView)?.label || "View"}
                </span>
                <DownOutlined style={{ fontSize: 10 }} />
              </Button>
            </Dropdown>

            {/* Filter Button with active count badge */}
            <Badge count={activeFilterCount} size="small" offset={[-2, 2]}>
              <Button
                icon={<FilterOutlined />}
                onClick={() => setFilterDrawerOpen(true)}
                className="rounded-lg text-xs font-medium border-gray-300 flex items-center gap-1.5 px-3 py-1.5"
              >
                Filter
              </Button>
            </Badge>

            {/* Add Button (Admin, Student, Faculty) with unified theme blue styling and single '+' sign */}
            {(role === "admin" || role === "student" || role === "faculty") && (
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  setPrefilledDate(null);
                  setPrefilledTime(null);
                  setScheduleModalOpen(true);
                }}
                style={{ backgroundColor: "#0071BC", color: "#FFFFFF", borderColor: "#0071BC" }}
                className="rounded-lg text-xs font-bold px-3.5 py-1.5 !bg-[#0071BC] hover:!bg-[#005a96] !text-white border-none flex items-center gap-1 shadow-sm"
              >
                Add
              </Button>
            )}

            {/* Refresh button */}
            <Tooltip title="Refresh Calendar">
              <Button
                size="small"
                type="text"
                icon={<ReloadOutlined spin={loading} />}
                onClick={() => fetchCalendar()}
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-gray-100 text-gray-500"
              />
            </Tooltip>
          </div>
        </div>

        {/* Active Filters Summary Bar */}
        {activeFilterCount > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 p-2.5 bg-blue-50/60 border border-blue-100 rounded-xl text-xs">
            <span className="font-semibold text-gray-700 flex items-center gap-1">
              <FilterOutlined className="text-[#0071BC]" /> Active Filters ({activeFilterCount}):
            </span>
            {selectedFacultyId && (
              <Tag
                closable
                onClose={() => handleFacultyFilterChange(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Faculty: {facultyList.find((f) => String(f.id) === String(selectedFacultyId))?.name || "Selected"}
              </Tag>
            )}
            {selectedCourseId && (
              <Tag
                closable
                onClose={() => setSelectedCourseId(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Course: {coursesData.find((c) => String(c.course_id || c.id) === String(selectedCourseId))?.course_name || "Selected"}
              </Tag>
            )}
            {selectedSubjectId && (
              <Tag
                closable
                onClose={() => setSelectedSubjectId(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Subject: {subjectOptions.find((s) => String(s.value) === String(selectedSubjectId))?.label || "Selected"}
              </Tag>
            )}
            {selectedSessionType && (
              <Tag
                closable
                onClose={() => setSelectedSessionType(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Type: {selectedSessionType === "ONE_TO_ONE" ? "1 on 1 Session" : "Group Class"}
              </Tag>
            )}
            {selectedMode && (
              <Tag
                closable
                onClose={() => setSelectedMode(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Mode: {selectedMode === "ONLINE" ? "Online" : "Offline"}
              </Tag>
            )}
            {selectedStatus && (
              <Tag
                closable
                onClose={() => setSelectedStatus(null)}
                className="bg-white border-blue-200 text-blue-700 text-xs rounded-md"
              >
                Status: {selectedStatus}
              </Tag>
            )}
            <Button
              type="link"
              size="small"
              onClick={() => {
                setSelectedFacultyId(null);
                setSelectedCourseId(null);
                setSelectedSubjectId(null);
                setSelectedSessionType(null);
                setSelectedMode(null);
                setSelectedStatus(null);
                setSelectedChildId(null);
              }}
              className="text-xs text-red-600 hover:text-red-700 p-0 font-medium ml-1"
            >
              Clear All
            </Button>
          </div>
        )}

        {/* Main FullCalendar View */}
        <div className="relative min-h-[580px]">
          {loading && (
            <div className="absolute inset-0 bg-white/60 z-20 flex items-center justify-center">
              <Spin tip="Loading calendar sessions..." size="large" />
            </div>
          )}

          <FullCalendar
            ref={calendarRef}
            plugins={[dayGridPlugin, timeGridPlugin, listPlugin]}
            initialView={currentView}
            headerToolbar={false}
            firstDay={1} // Monday first
            dayMaxEvents={3}
            allDaySlot={true}
            events={calendarEvents}
            datesSet={handleDatesSet}
            eventClick={handleEventClick}
            dateClick={handleDateClick}
            height="auto"
            eventContent={(eventInfo) => {
              const extended = eventInfo.event.extendedProps || {};
              if (extended.isHoliday) {
                return (
                  <div className="flex items-center overflow-hidden w-full text-[11px] leading-tight font-semibold text-[#C2410C]">
                    <span className="truncate">Holiday: {eventInfo.event.title}</span>
                  </div>
                );
              }

              const timeText = eventInfo.timeText || "";
              const is1to1 = extended.is1to1;
              const isCancelled = extended.isCancelled;

              return (
                <div className="flex items-center gap-1 overflow-hidden w-full text-[11px] leading-tight px-1 py-0.5">
                  {is1to1 && !isCancelled && (
                    <CheckCircleOutlined className="text-[10px] text-green-700 flex-shrink-0" />
                  )}
                  {timeText ? <span className="font-bold flex-shrink-0">{timeText}</span> : null}
                  <span className="truncate">{eventInfo.event.title}</span>
                </div>
              );
            }}
          />
        </div>

        {/* Visual Color Legend matching Reference UI */}
        <div className="pt-3 border-t border-gray-100 flex items-center justify-between flex-wrap gap-3 text-xs text-gray-600">
          <div className="flex items-center gap-4 flex-wrap">
            <span className="font-semibold text-gray-800">Legend:</span>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#DCFCE7] border border-[#86EFAC]"></span>
              <span>1 on 1 Sessions</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#E0F2FE] border border-[#7DD3FC]"></span>
              <span>Group Sessions</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#FEE2E2] border border-[#FCA5A5]"></span>
              <span className="line-through text-red-700">Cancelled</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#FEF3C7] border border-[#FCD34D]"></span>
              <span className="text-amber-800">Missed / Not Started</span>
            </div>
            {(role === "admin" || role === "faculty") && (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-[#F0FDF4] border border-green-200"></span>
                  <span>Working Hours</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3 h-3 rounded bg-red-50 border border-red-200" style={{ backgroundImage: "repeating-linear-gradient(45deg, rgba(239, 68, 68, 0.2), rgba(239, 68, 68, 0.2) 2px, transparent 2px, transparent 4px)" }}></span>
                  <span>Leaves</span>
                </div>
              </>
            )}
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-orange-100 border border-orange-300"></span>
              <span>Holidays</span>
            </div>
          </div>

          <div className="text-[13px] text-gray-400">
            Timezone: {calendarData.timezone || "Institute Local"}
          </div>
        </div>
      </div>

      {/* Filter Drawer */}
      <Drawer
        title={<span className="font-bold text-gray-800 text-sm">Calendar Filters</span>}
        placement="right"
        width={320}
        onClose={() => setFilterDrawerOpen(false)}
        open={filterDrawerOpen}
        extra={
          <Button
            size="small"
            type="link"
            onClick={() => {
              setSelectedFacultyId(null);
              setSelectedCourseId(null);
              setSelectedSubjectId(null);
              setSelectedSessionType(null);
              setSelectedMode(null);
              setSelectedStatus(null);
              setSelectedChildId(null);
            }}
          >
            Reset
          </Button>
        }
      >
        <div className="space-y-4 text-xs">
          {/* Admin Faculty Filter */}
          {role === "admin" && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Faculty Member</label>
              <Select
                showSearch
                allowClear
                placeholder="All Faculty"
                value={selectedFacultyId}
                onChange={handleFacultyFilterChange}
                className="w-full text-xs"
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                options={facultyList.map((f) => ({
                  label: f.name || f.username,
                  value: f.id,
                }))}
              />
            </div>
          )}

          {/* Course Filter (Admin / Faculty) */}
          {(role === "admin" || role === "faculty") && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Course</label>
              <Select
                showSearch
                allowClear
                placeholder="All Courses"
                value={selectedCourseId}
                onChange={(val) => {
                  setSelectedCourseId(val);
                  if (val && selectedSubjectId) {
                    const c = filteredCourses.find((item) => (item.course_id || item.id) === val);
                    const hasSubj = (c?.subjects || []).some(
                      (s) => (s.subject_id || s.id) === selectedSubjectId
                    );
                    if (!hasSubj) setSelectedSubjectId(null);
                  }
                }}
                className="w-full text-xs"
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                options={courseOptions}
              />
            </div>
          )}

          {/* Subject Filter (Admin / Faculty) */}
          {(role === "admin" || role === "faculty") && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Subject</label>
              <Select
                showSearch
                allowClear
                placeholder={selectedCourseId ? "Select Subject" : "All Subjects"}
                value={selectedSubjectId}
                onChange={(val) => setSelectedSubjectId(val)}
                className="w-full text-xs"
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                options={subjectOptions}
              />
            </div>
          )}

          {/* Session Type */}
          {(role === "admin" || role === "faculty") && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Session Type</label>
              <Select
                allowClear
                placeholder="All Types"
                value={selectedSessionType}
                onChange={(val) => setSelectedSessionType(val)}
                className="w-full text-xs"
                options={[
                  { label: "1 on 1 Sessions", value: "ONE_TO_ONE" },
                  { label: "Group Sessions", value: "GROUP" },
                ]}
              />
            </div>
          )}

          {/* Mode (Admin) */}
          {role === "admin" && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Delivery Mode</label>
              <Select
                allowClear
                placeholder="All Modes"
                value={selectedMode}
                onChange={(val) => setSelectedMode(val)}
                className="w-full text-xs"
                options={[
                  { label: "Online", value: "ONLINE" },
                  { label: "Offline", value: "OFFLINE" },
                ]}
              />
            </div>
          )}

          {/* Status (Admin & Faculty) */}
          {(role === "admin" || role === "faculty") && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Status</label>
              <Select
                allowClear
                placeholder="All Statuses"
                value={selectedStatus}
                onChange={(val) => setSelectedStatus(val)}
                className="w-full text-xs"
                options={[
                  { label: "Scheduled", value: "SCHEDULED" },
                  { label: "Completed", value: "COMPLETED" },
                  { label: "Missed / Not Started", value: "MISSED" },
                  { label: "Cancelled", value: "CANCELLED" },
                ]}
              />
            </div>
          )}

          {/* Parent linked child filter */}
          {role === "parent" && linkedChildren.length > 1 && (
            <div>
              <label className="block font-semibold text-gray-700 mb-1">Select Child</label>
              <Select
                allowClear
                placeholder="All Children"
                value={selectedChildId}
                onChange={(val) => setSelectedChildId(val)}
                className="w-full text-xs"
                options={linkedChildren.map((c) => ({
                  label: c.name || `Student #${c.id}`,
                  value: c.id,
                }))}
              />
            </div>
          )}

          <Button
            type="primary"
            block
            onClick={() => setFilterDrawerOpen(false)}
            className="mt-4 bg-[#0071BC] text-xs font-semibold"
          >
            Apply Filters
          </Button>
        </div>
      </Drawer>

      {/* Event Details Popover/Modal */}
      <EventDetailModal
        session={selectedSession}
        open={detailModalOpen}
        onClose={() => {
          setDetailModalOpen(false);
          setSelectedSession(null);
        }}
        role={role}
        currentUserId={currentUserId}
        onCancelSuccess={() => fetchCalendar()}
      />

      {/* Schedule / Add Session Modal */}
      {(role === "admin" || role === "student" || role === "faculty") && (
        <SessionScheduleModal
          open={scheduleModalOpen}
          onCancel={() => {
            setScheduleModalOpen(false);
            setPrefilledDate(null);
            setPrefilledTime(null);
          }}
          onSuccess={() => {
            setScheduleModalOpen(false);
            fetchCalendar();
          }}
          role={role === "admin" ? "admin" : role === "faculty" ? "faculty" : "student"}
          actorRole={role === "faculty" ? "faculty" : undefined}
          fixedFaculty={role === "faculty" ? { id: currentUserId } : undefined}
          studentUser={studentUser}
          initialDate={prefilledDate}
          initialStartTime={prefilledTime}
          initialFacultyId={role === "faculty" ? currentUserId : (selectedFacultyId || null)}
        />
      )}

      {/* Module H: Google Calendar Sync Drawer */}
      <GoogleCalendarDrawer
        open={gcalDrawerOpen}
        onClose={() => setGcalDrawerOpen(false)}
        syncStatus={gcalStatus}
        onStatusRefresh={fetchGcalStatus}
      />
    </div>
  );
}
