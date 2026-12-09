"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  Modal,
  Select,
  DatePicker,
  Radio,
  Input,
  Button,
  Checkbox,
  Tag,
  message,
  notification,
  Spin,
  Alert,
  Empty,
  Calendar,
} from "antd";
import {
  CalendarOutlined,
  UserOutlined,
  TeamOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  LeftOutlined,
  RightOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getBookableOptions,
  getEligibleStudents,
  getSchedulableStudents,
  bookSession,
  createGroupSession,
  getAvailableGroupSessions,
  createRequest,
  getFacultySlots,
  createSeries,
  getCourseSubjectTopics,
} from "@/app/services/tutoringService";
import { validateStudentsAvailability } from "@/app/services/availabilityService";
import StudentAvailabilitySlotViewer from "@/components/availability/StudentAvailabilitySlotViewer";
import RecurringSeriesModalSection, { buildSeriesRulePayload } from "@/components/RecurringSeriesModalSection";
import {
  ENABLE_REQUEST_MODULE,
  EXCLUDE_GROUP_CONFLICTS_FOR_1TO1,
  RECURRING_ALLOW_STUDENT,
} from "@/app/constants/featureFlags";

/**
 * Unified SessionScheduleModal for both 1:1 Sessions and Group Sessions.
 * Reused across Admin Login and Student Login with role-based filtering.
 *
 * Props:
 * - open: boolean
 * - onCancel: () => void
 * - onSuccess: () => void
 * - role: "admin" | "student" (default "admin")
 * - studentUser: { id, name, email, balance } (optional, passed in student role)
 * - initialSessionType: "ONE_TO_ONE" | "GROUP" (default "ONE_TO_ONE")
 * - initialFacultyId: number | null
 * - initialDate: string | null (YYYY-MM-DD)
 * - initialStartTime: string | null (HH:mm)
 * - initialCourseId: number | null
 * - initialCourseSubjectId: number | null
 */
import SessionDateTimeSelector from "./SessionDateTimeSelector";


export default function SessionScheduleModal({
  open,
  onCancel,
  onSuccess,
  role = "admin",
  actorRole = null,
  fixedFaculty = null,
  studentUser = null,
  initialSessionType = "ONE_TO_ONE",
  initialFacultyId = null,
  initialFacultyName = "",
  initialDate = null,
  initialStartTime = null,
  initialCourseId = null,
  initialCourseSubjectId = null,
}) {
  const effectiveRole = actorRole || role;
  const isAdmin = effectiveRole === "admin";
  const isFaculty = effectiveRole === "faculty";
  const isStudent = !isAdmin && !isFaculty;
  const [sessionType, setSessionType] = useState(initialSessionType);

  // Common Tree State
  const [bookableTree, setBookableTree] = useState([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Auto-identify logged-in faculty if in faculty portal
  const resolvedFacultyId = useMemo(() => {
    if (!isFaculty) return null;
    if (fixedFaculty?.id) return parseInt(fixedFaculty.id, 10);
    if (initialFacultyId) return parseInt(initialFacultyId, 10);
    if (typeof window !== "undefined") {
      const storedId = window.localStorage.getItem("id");
      if (storedId) return parseInt(storedId, 10);
    }
    return null;
  }, [isFaculty, fixedFaculty, initialFacultyId]);

  const resolvedFacultyName = useMemo(() => {
    if (!isFaculty) return "";
    if (fixedFaculty?.name) return fixedFaculty.name;
    if (initialFacultyName) return initialFacultyName;
    if (typeof window !== "undefined") {
      const storedName = window.localStorage.getItem("name");
      const storedEmail = window.localStorage.getItem("email");
      if (storedName) {
        return storedEmail ? `${storedName} (${storedEmail})` : storedName;
      }
    }
    return "";
  }, [isFaculty, fixedFaculty, initialFacultyName]);

  // Form Fields State
  const [sessionTitle, setSessionTitle] = useState("");
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [selectedCourseSubjectId, setSelectedCourseSubjectId] = useState(null);
  const [topicsList, setTopicsList] = useState([]);
  const [loadingTopics, setLoadingTopics] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState(null);
  const [selectedSubtopicId, setSelectedSubtopicId] = useState(null);
  const [selectedFacultyId, setSelectedFacultyId] = useState(
    isFaculty ? (resolvedFacultyId || (initialFacultyId ? parseInt(initialFacultyId, 10) : null)) : (initialFacultyId ? parseInt(initialFacultyId, 10) : null)
  );
  const effectiveFacultyId = isFaculty
    ? (selectedFacultyId || resolvedFacultyId || (fixedFaculty?.id ? parseInt(fixedFaculty.id, 10) : null) || (initialFacultyId ? parseInt(initialFacultyId, 10) : null))
    : selectedFacultyId;
  const [startAt, setStartAt] = useState(null);
  const [mode, setMode] = useState("ONLINE");
  const [location, setLocation] = useState("");

  // 1:1 Session Specific State
  const [oneToOneDuration, setOneToOneDuration] = useState(15);
  const [selected1to1StudentId, setSelected1to1StudentId] = useState(
    !isAdmin && !isFaculty && studentUser ? studentUser.id : null
  );

  // Slot states (Module D)
  const [selectedSlotDate, setSelectedSlotDate] = useState(
    initialDate ? dayjs(initialDate) : dayjs()
  );
  const [slotList, setSlotList] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotStatusMsg, setSlotStatusMsg] = useState("");
  const slotFetchIdRef = useRef(0);
  const [adminManualTime, setAdminManualTime] = useState(false);
  const [facultyHoliday, setFacultyHoliday] = useState(false);
  const [facultyOnLeave, setFacultyOnLeave] = useState(false);
  const [facultySlotMeta, setFacultySlotMeta] = useState({
    faculty_name: "",
    working_hours: [],
  });

  // Group Session Specific State
  const [groupDuration, setGroupDuration] = useState(15);
  const [enableGroupStudents, setEnableGroupStudents] = useState(true);
  const [enableOneToOneStudents, setEnableOneToOneStudents] = useState(true);
  const [selectedGroupStudentIds, setSelectedGroupStudentIds] = useState([]);
  const [selectedOneToOneStudentIds, setSelectedOneToOneStudentIds] = useState([]);

  // Enrolled Students list from API
  const [enrolledStudents, setEnrolledStudents] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  // Faculty Busy View state (for 1:1 sessions)
  const [facultyBusy, setFacultyBusy] = useState(false);
  const [availableGroupSessions, setAvailableGroupSessions] = useState([]);
  const [loadingGroupSessions, setLoadingGroupSessions] = useState(false);
  const [joiningGroupId, setJoiningGroupId] = useState(null);
  const [groupJoinNotes, setGroupJoinNotes] = useState({});

  // Student availability validation state
  const [studentAvailabilityConflicts, setStudentAvailabilityConflicts] = useState([]);
  const [checkingStudentAvailability, setCheckingStudentAvailability] = useState(false);
  const [oneToOneStudentConflict, setOneToOneStudentConflict] = useState(false);
  const [oneToOneConflictReason, setOneToOneConflictReason] = useState("");
  const [groupConflictsMap, setGroupConflictsMap] = useState({});
  const [allGroupExpanded, setAllGroupExpanded] = useState(false);

  // Recurring Series (Module K)
  const canUseRecurring = isAdmin || isFaculty || RECURRING_ALLOW_STUDENT;
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurringConfig, setRecurringConfig] = useState({
    uiFrequency: "WEEKLY",
    frequency: "WEEKLY",
    weekdays: [((dayjs().day() + 6) % 7)],
    monthlyMode: "SPECIFIC_DATES",
    month_day: dayjs().date(),
    month_days: [dayjs().date()],
    monthlyDayPolicy: "LAST_DAY",
    monthWeekOrdinal: 1,
    monthWeekday: ((dayjs().day() + 6) % 7),
    end_type: "COUNT",
    occurrences_requested: 4,
    end_date: null,
    conflict_policy: "FAIL",
    override_availability: false,
  });
  const [recurringPreview, setRecurringPreview] = useState(null);
  const [recurringPreviewError, setRecurringPreviewError] = useState(null);

  const recurringBasePayload = useMemo(() => {
    const activeGroupIds = enableGroupStudents ? selectedGroupStudentIds : [];
    const activeOneToOneIds = enableOneToOneStudents ? selectedOneToOneStudentIds : [];
    const combinedGroupIds = Array.from(new Set([...activeGroupIds, ...activeOneToOneIds]));
    const target1to1StudentId = (isAdmin || isFaculty) ? selected1to1StudentId : studentUser?.id;

    return {
      session_type: sessionType,
      mode,
      location: location || "",
      duration_minutes: sessionType === "ONE_TO_ONE" ? oneToOneDuration : groupDuration,
      course_subject_id: selectedCourseSubjectId,
      faculty_id: effectiveFacultyId,
      title: (sessionTitle || "").trim(),
      topic_id: selectedTopicId || null,
      subtopic_id: selectedSubtopicId || null,
      start_date: recurringConfig.start_date || (startAt ? startAt.format("YYYY-MM-DD") : null),
      start_time: recurringConfig.start_time || (startAt ? startAt.format("HH:mm") : null),
      student_id: sessionType === "ONE_TO_ONE" ? target1to1StudentId : null,
      student_ids: sessionType === "GROUP" ? combinedGroupIds : [],
    };
  }, [
    sessionType,
    mode,
    location,
    oneToOneDuration,
    groupDuration,
    selectedCourseSubjectId,
    effectiveFacultyId,
    sessionTitle,
    selectedTopicId,
    selectedSubtopicId,
    startAt,
    isAdmin,
    isFaculty,
    selected1to1StudentId,
    studentUser,
    enableGroupStudents,
    enableOneToOneStudents,
    selectedGroupStudentIds,
    selectedOneToOneStudentIds,
    recurringConfig.start_date,
    recurringConfig.start_time,
  ]);

  const canPreviewRecurring = Boolean(
    canUseRecurring &&
      selectedCourseSubjectId &&
      effectiveFacultyId &&
      recurringBasePayload.start_date &&
      recurringBasePayload.start_time &&
      (sessionType === "ONE_TO_ONE"
        ? recurringBasePayload.student_id
        : recurringBasePayload.student_ids.length > 0)
  );

  const handleOneToOneConflictChange = useCallback(({ hasConflict, reason }) => {
    setOneToOneStudentConflict((prev) => (prev !== hasConflict ? hasConflict : prev));
    setOneToOneConflictReason((prev) => (prev !== reason ? reason : prev));
  }, []);

  const wasOpenRef = useRef(false);

  // Reset & initialize form when modal opens (only when transitioning from closed to open)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      setSessionType(initialSessionType);
      const cId = initialCourseId || null;
      const csId = initialCourseSubjectId || null;
      const fId = isFaculty
        ? (resolvedFacultyId || fixedFaculty?.id || (initialFacultyId ? parseInt(initialFacultyId, 10) : null))
        : (initialFacultyId ? parseInt(initialFacultyId, 10) : null);

      setSessionTitle("");
      setSelectedCourseId(cId);
      setSelectedCourseSubjectId(csId);
      setTopicsList([]);
      setSelectedTopicId(null);
      setSelectedSubtopicId(null);
      setSelectedFacultyId(fId);
      setMode("ONLINE");
      setLocation("");
      setOneToOneDuration(15);
      setGroupDuration(15);
      setSelected1to1StudentId(!isAdmin && !isFaculty && studentUser ? studentUser.id : null);
      setEnableGroupStudents(true);
      setEnableOneToOneStudents(true);
      setSelectedGroupStudentIds([]);
      setSelectedOneToOneStudentIds([]);
      setFacultyBusy(false);
      setAvailableGroupSessions([]);
      setGroupJoinNotes({});
      setAdminManualTime(false);
      setFacultyHoliday(false);
      setFacultyOnLeave(false);
      setStudentAvailabilityConflicts([]);
      setOneToOneStudentConflict(false);
      setOneToOneConflictReason("");
      setGroupConflictsMap({});
      setAllGroupExpanded(false);
      setIsRecurring(false);
      setRecurringPreview(null);
      setRecurringPreviewError(null);

      if (isFaculty && csId) {
        setLoadingStudents(true);
        const sType = initialSessionType === "ONE_TO_ONE" ? "ONE_TO_ONE" : "GROUP";
        getSchedulableStudents({ course_subject_id: csId, session_type: sType, all: true })
          .then((res) => setEnrolledStudents(res.data?.results || res.data || []))
          .catch((err) => console.error("Failed to load schedulable students:", err))
          .finally(() => setLoadingStudents(false));
      }

      if (initialDate) {
        let d = dayjs(initialDate);
        const today = dayjs().startOf("day");
        const maxAllowedDate = (isAdmin || isFaculty)
          ? dayjs().add(6, "month").endOf("month")
          : dayjs().endOf("month");

        if (d.isBefore(today)) {
          d = today;
        } else if (d.isAfter(maxAllowedDate)) {
          d = maxAllowedDate;
        }
        setSelectedSlotDate(d);
        if (initialStartTime && d.isSame(dayjs(initialDate), "day")) {
          const parts = initialStartTime.split(":");
          const candStart = d.hour(parseInt(parts[0], 10)).minute(parseInt(parts[1], 10)).second(0);
          setStartAt(candStart.isBefore(dayjs()) ? null : candStart);
        } else {
          setStartAt(null);
        }
      } else {
        setSelectedSlotDate(dayjs());
        setStartAt(null);
      }

      loadBookableOptions(cId);
    } else if (!open) {
      wasOpenRef.current = false;
    }
  }, [
    open,
    initialCourseId,
    initialCourseSubjectId,
    initialFacultyId,
    initialFacultyName,
    initialDate,
    initialStartTime,
    initialSessionType,
    isFaculty,
  ]);

  // Real-time student availability validation
  useEffect(() => {
    let active = true;
    const runCheck = async () => {
      if (!startAt) {
        setStudentAvailabilityConflicts([]);
        return;
      }

      let studentIdsToCheck = [];
      let dur = 15;

      if (sessionType === "ONE_TO_ONE") {
        const targetId = (isAdmin || isFaculty) ? selected1to1StudentId : studentUser?.id;
        if (!targetId) {
          setStudentAvailabilityConflicts([]);
          return;
        }
        studentIdsToCheck = [targetId];
        dur = oneToOneDuration || 15;
      } else {
        const activeGroupIds = enableGroupStudents ? selectedGroupStudentIds : [];
        const activeOneToOneIds = enableOneToOneStudents ? selectedOneToOneStudentIds : [];
        studentIdsToCheck = Array.from(new Set([...activeGroupIds, ...activeOneToOneIds]));
        if (studentIdsToCheck.length === 0) {
          setStudentAvailabilityConflicts([]);
          return;
        }
        dur = groupDuration || 15;
      }

      try {
        setCheckingStudentAvailability(true);
        const endAtIso = startAt.add(dur, "minute").toISOString();
        const res = await validateStudentsAvailability(studentIdsToCheck, startAt.toISOString(), endAtIso);
        if (active) {
          if (res.data && !res.data.all_available) {
            setStudentAvailabilityConflicts(res.data.conflicts || []);
          } else {
            setStudentAvailabilityConflicts([]);
          }
        }
      } catch (err) {
        console.warn("Student availability check error:", err);
      } finally {
        if (active) setCheckingStudentAvailability(false);
      }
    };

    const timer = setTimeout(runCheck, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    sessionType,
    startAt,
    oneToOneDuration,
    groupDuration,
    selected1to1StudentId,
    studentUser?.id,
    selectedGroupStudentIds.join(","),
    selectedOneToOneStudentIds.join(","),
    enableGroupStudents,
    enableOneToOneStudents,
    isAdmin,
    isFaculty,
  ]);

  // Fetch slots whenever faculty, date, duration, or selected student changes
  useEffect(() => {
    const currentDuration = sessionType === "ONE_TO_ONE" ? oneToOneDuration : groupDuration;
    if (
      effectiveFacultyId &&
      selectedSlotDate
    ) {
      const fetchId = ++slotFetchIdRef.current;
      setLoadingSlots(true);
      setSlotStatusMsg("");
      setFacultyHoliday(false);
      setFacultyOnLeave(false);

      let studentIdsParam = undefined;
      if (sessionType === "ONE_TO_ONE") {
        const targetId = (isAdmin || isFaculty) ? selected1to1StudentId : studentUser?.id;
        if (targetId) studentIdsParam = String(targetId);
      } else {
        const activeGroupIds = enableGroupStudents ? selectedGroupStudentIds : [];
        const activeOneToOneIds = enableOneToOneStudents ? selectedOneToOneStudentIds : [];
        const allGroupStudentIds = Array.from(new Set([...activeGroupIds, ...activeOneToOneIds]));
        if (allGroupStudentIds.length > 0) studentIdsParam = allGroupStudentIds.join(",");
      }

      const dateStr = dayjs.isDayjs(selectedSlotDate)
        ? selectedSlotDate.format("YYYY-MM-DD")
        : dayjs(selectedSlotDate).format("YYYY-MM-DD");

      getFacultySlots({
        faculty_id: effectiveFacultyId,
        date: dateStr,
        duration: currentDuration,
        course_subject_id: selectedCourseSubjectId || undefined,
        session_type: sessionType,
        mode: mode || undefined,
        student_ids: studentIdsParam,
      })
        .then((res) => {
          if (slotFetchIdRef.current !== fetchId) return;
          const data = res.data || {};
          setFacultySlotMeta({
            faculty_name: data.faculty_name || "",
            working_hours: Array.isArray(data.working_hours) ? data.working_hours : [],
          });
          if (data.is_holiday) {
            setFacultyHoliday(true);
            setFacultyOnLeave(false);
            setSlotStatusMsg(data.message || "Institute Holiday — No sessions available.");
            setSlotList([]);
          } else if (data.on_leave) {
            setFacultyHoliday(false);
            setFacultyOnLeave(true);
            setSlotStatusMsg(
              isStudent
                ? "No slots available at this time."
                : (data.message || "Faculty is on leave on this date.")
            );
            setSlotList([]);
          } else if (data.has_working_hours === false) {
            setFacultyHoliday(false);
            setFacultyOnLeave(false);
            setSlotStatusMsg("No working hours scheduled for this faculty on this day.");
            setSlotList([]);
          } else {
            setFacultyHoliday(false);
            setFacultyOnLeave(false);
            setSlotList(data.slots || []);
            if ((data.slots || []).length === 0) {
              setSlotStatusMsg("No available time slots remaining for this date.");
            }
          }
        })
        .catch((err) => {
          if (slotFetchIdRef.current !== fetchId) return;
          console.error("Failed to load faculty slots:", err);
          setFacultyHoliday(false);
          setFacultyOnLeave(false);
          setSlotStatusMsg("Failed to load time slots.");
          setSlotList([]);
          setFacultySlotMeta({ faculty_name: "", working_hours: [] });
        })
        .finally(() => {
          if (slotFetchIdRef.current === fetchId) {
            setLoadingSlots(false);
          }
        });
    } else {
      slotFetchIdRef.current += 1;
      setSlotList([]);
      setSlotStatusMsg("");
      setFacultyHoliday(false);
      setFacultyOnLeave(false);
      setLoadingSlots(false);
      setFacultySlotMeta({ faculty_name: "", working_hours: [] });
    }
  }, [
    sessionType,
    effectiveFacultyId,
    selectedSlotDate ? (dayjs.isDayjs(selectedSlotDate) ? selectedSlotDate.format("YYYY-MM-DD") : String(selectedSlotDate)) : null,
    oneToOneDuration,
    groupDuration,
    selectedCourseSubjectId,
    mode,
    selected1to1StudentId,
    studentUser?.id,
    selectedGroupStudentIds.join(","),
    selectedOneToOneStudentIds.join(","),
    enableGroupStudents,
    enableOneToOneStudents,
    isAdmin,
    isFaculty,
    isStudent,
  ]);


  const loadBookableOptions = async (prefilledCourseId = null) => {
    setLoadingOptions(true);
    try {
      const res = await getBookableOptions();
      const tree = res.data || [];
      setBookableTree(tree);

      if (isFaculty) {
        const treeFac = tree.flatMap((c) => c.subjects || []).flatMap((s) => s.faculties || [])[0];
        if (treeFac?.id && !selectedFacultyId && !resolvedFacultyId) {
          setSelectedFacultyId(treeFac.id);
        }
      }

      const targetCourseId = prefilledCourseId || initialCourseId || selectedCourseId;
      if (targetCourseId && isAdmin) {
        setLoadingStudents(true);
        try {
          const sRes = await getEligibleStudents({ course_id: targetCourseId });
          setEnrolledStudents(sRes.data || []);
        } catch (e) {
          console.error("Failed to load eligible students for course:", e);
        } finally {
          setLoadingStudents(false);
        }
      }
    } catch (err) {
      console.error("Failed to load bookable options:", err);
      const isNot1to1 = err?.response?.data?.error_code === "NOT_ONE_TO_ONE" || err?.response?.status === 403;
      notification.warning({
        message: isNot1to1 ? "1 on 1 Privileges Required" : "Failed to load options",
        description: isNot1to1
          ? "1 on 1 tutoring privileges are required to schedule 1 on 1 sessions. You can submit a request from the Tutoring Sessions page."
          : (err?.response?.data?.detail || "Could not retrieve courses and faculty mappings."),
      });
    } finally {
      setLoadingOptions(false);
    }
  };

  const handleCourseChange = async (courseId) => {
    setSelectedCourseId(courseId);
    setSelectedCourseSubjectId(null);
    setSelectedTopicId(null);
    setSelectedSubtopicId(null);
    setTopicsList([]);
    if (!isFaculty) {
      setSelectedFacultyId(null);
    }
    setSelectedGroupStudentIds([]);
    setSelectedOneToOneStudentIds([]);
    setEnrolledStudents([]);
    if (isAdmin) {
      setSelected1to1StudentId(null);
    }

    if (courseId && isAdmin) {
      setLoadingStudents(true);
      try {
        const res = await getEligibleStudents({ course_id: courseId });
        setEnrolledStudents(res.data || []);
      } catch (err) {
        console.error("Failed to load enrolled students:", err);
      } finally {
        setLoadingStudents(false);
      }
    }
  };

  const handleSubjectChange = async (csId) => {
    setSelectedCourseSubjectId(csId);
    setSelectedTopicId(null);
    setSelectedSubtopicId(null);
    if (!isFaculty) {
      setSelectedFacultyId(null);
    } else {
      const fId = selectedFacultyId || resolvedFacultyId || (fixedFaculty?.id ? parseInt(fixedFaculty.id, 10) : null) || (initialFacultyId ? parseInt(initialFacultyId, 10) : null);
      if (fId) {
        setSelectedFacultyId(fId);
      }
    }
    setSelected1to1StudentId(null);
    setSelectedGroupStudentIds([]);
    setSelectedOneToOneStudentIds([]);
    if (csId && isFaculty) {
      setLoadingStudents(true);
      try {
        const sType = sessionType === "ONE_TO_ONE" ? "ONE_TO_ONE" : "GROUP";
        const res = await getSchedulableStudents({ course_subject_id: csId, session_type: sType, all: true });
        setEnrolledStudents(res.data?.results || res.data || []);
      } catch (err) {
        console.error("Failed to load schedulable students:", err);
      } finally {
        setLoadingStudents(false);
      }
    }
  };

  useEffect(() => {
    if (!open || !selectedCourseSubjectId) {
      setTopicsList([]);
      setSelectedTopicId(null);
      setSelectedSubtopicId(null);
      return;
    }
    setLoadingTopics(true);
    getCourseSubjectTopics(selectedCourseSubjectId)
      .then((res) => setTopicsList(Array.isArray(res.data) ? res.data : []))
      .catch(() => setTopicsList([]))
      .finally(() => setLoadingTopics(false));
  }, [open, selectedCourseSubjectId]);

  const availableSubtopics = useMemo(() => {
    const found = topicsList.find((t) => t.id === selectedTopicId);
    return found?.subtopics || [];
  }, [topicsList, selectedTopicId]);

  useEffect(() => {
    if (isFaculty && selectedCourseSubjectId) {
      setLoadingStudents(true);
      const sType = sessionType === "ONE_TO_ONE" ? "ONE_TO_ONE" : "GROUP";
      getSchedulableStudents({ course_subject_id: selectedCourseSubjectId, session_type: sType, all: true })
        .then((res) => {
          setEnrolledStudents(res.data?.results || res.data || []);
        })
        .catch((err) => console.error("Failed to reload schedulable students:", err))
        .finally(() => setLoadingStudents(false));
    }
  }, [sessionType, isFaculty, selectedCourseSubjectId]);

  // Derived course, subjects, and faculties (string-coerced for safe type matching)
  const selectedCourse = bookableTree.find(
    (c) => String(c.course_id) === String(selectedCourseId)
  );
  const availableSubjects = selectedCourse?.subjects || [];
  const selectedSubject = availableSubjects.find(
    (s) => String(s.course_subject_id) === String(selectedCourseSubjectId)
  );
  let availableFaculties = selectedSubject?.faculties || [];

  // Fallback: If selectedFacultyId is present but not yet in availableFaculties list (e.g. initialFacultyId)
  if (
    selectedFacultyId &&
    !availableFaculties.some((f) => String(f.id) === String(selectedFacultyId))
  ) {
    availableFaculties = [
      ...availableFaculties,
      {
        id: selectedFacultyId,
        name: initialFacultyName || `Faculty #${selectedFacultyId}`,
        email: "",
      },
    ];
  }

  const displayFacultyName = useMemo(() => {
    if (!isFaculty) return "";
    if (fixedFaculty?.name) return fixedFaculty.name;
    if (initialFacultyName) return initialFacultyName;
    if (availableFaculties.length > 0) {
      const f = availableFaculties.find((fac) => String(fac.id) === String(effectiveFacultyId)) || availableFaculties[0];
      return `${f.name}${f.email ? ` (${f.email})` : ""}`;
    }
    if (resolvedFacultyName) return resolvedFacultyName;
    return "Your Faculty Account";
  }, [isFaculty, fixedFaculty, initialFacultyName, availableFaculties, effectiveFacultyId, resolvedFacultyName]);

  // Filter 1:1 and Group students
  const oneToOneStudentsList = enrolledStudents.filter((s) => s.is_one_to_one);
  const groupStudentsList = enrolledStudents.filter((s) => Boolean(s.is_group));
  const groupOneToOneStudentsList = enrolledStudents.filter(
    (s) => Boolean(s.is_one_to_one) && !Boolean(s.is_group)
  );

  // Combined selected students list for Group Session
  const allSelectedGroupStudents = React.useMemo(() => {
    const activeGroupIds = enableGroupStudents ? selectedGroupStudentIds : [];
    const activeOneToOneIds = enableOneToOneStudents ? selectedOneToOneStudentIds : [];
    const combinedIds = Array.from(new Set([...activeGroupIds, ...activeOneToOneIds]));

    const map = new Map();
    groupStudentsList.forEach((s) => map.set(s.id, { ...s, is_group: true }));
    groupOneToOneStudentsList.forEach((s) => {
      const existing = map.get(s.id);
      if (existing) {
        map.set(s.id, { ...existing, is_one_to_one: true });
      } else {
        map.set(s.id, { ...s, is_one_to_one: true });
      }
    });

    return combinedIds.map((id) => map.get(id) || { id, name: `Student #${id}` });
  }, [
    selectedGroupStudentIds,
    selectedOneToOneStudentIds,
    enableGroupStudents,
    enableOneToOneStudents,
    groupStudentsList,
    groupOneToOneStudentsList,
  ]);

  // Prune groupConflictsMap for removed students
  useEffect(() => {
    const activeIds = allSelectedGroupStudents.map((s) => s.id);
    setGroupConflictsMap((prev) => {
      let changed = false;
      const next = {};
      Object.entries(prev).forEach(([id, val]) => {
        if (activeIds.includes(Number(id))) {
          next[id] = val;
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [allSelectedGroupStudents]);

  const groupConflictsCount = React.useMemo(() => {
    return allSelectedGroupStudents.filter((s) => groupConflictsMap[s.id]?.hasConflict).length;
  }, [allSelectedGroupStudents, groupConflictsMap]);

  // Active student for 1:1 session balance display
  let active1to1Student = null;
  if (isAdmin || isFaculty) {
    active1to1Student = oneToOneStudentsList.find((s) => s.id === selected1to1StudentId);
  } else if (studentUser) {
    active1to1Student = studentUser;
  }

  const DURATION_OPTIONS = [
    { label: "15 minutes", value: 15 },
    { label: "30 minutes", value: 30 },
    { label: "60 minutes (1 hour)", value: 60 },
    { label: "90 minutes (1.5 hours)", value: 90 },
    { label: "120 minutes (2 hours)", value: 120 },
  ];

  const oneToOneCost = Math.round((oneToOneDuration / 60) * 60);
  const current1to1Balance =
    active1to1Student?.balance ?? active1to1Student?.credit_balance ?? 0;
  const oneToOneBalanceAfter = current1to1Balance - oneToOneCost;

  // Group Session Credit Calculations (50% of duration in minutes)
  const groupCreditsPerOneToOne = Math.round(groupDuration * 0.5);

  // Load available group sessions when faculty is busy
  const loadAvailableGroupSessions = async (csId, facId, sessionStart, cId) => {
    setLoadingGroupSessions(true);
    try {
      const params = {};
      if (csId) params.course_subject_id = csId;
      if (cId || selectedCourseId) params.course_id = cId || selectedCourseId;
      if (facId || effectiveFacultyId) params.faculty_id = facId || effectiveFacultyId;
      if (sessionStart || startAt) {
        const sTime = sessionStart || startAt;
        params.start_at = sTime.toISOString ? sTime.toISOString() : sTime;
      }
      const res = await getAvailableGroupSessions(params);
      const incoming = res.data || [];
      setAvailableGroupSessions((prev) => {
        const map = new Map();
        (prev || []).forEach((item) => map.set(item.id, item));
        incoming.forEach((item) => map.set(item.id, item));
        return Array.from(map.values());
      });
    } catch (err) {
      console.error("Failed to load group sessions:", err);
    } finally {
      setLoadingGroupSessions(false);
    }
  };

  const handleRequestJoinGroup = async (groupSession) => {
    setJoiningGroupId(groupSession.id);
    const note = (groupJoinNotes[groupSession.id] || "").trim() || "Requested to join group class because faculty was busy for 1 on 1 scheduling.";
    try {
      await createRequest({
        request_type: "GROUP_JOIN",
        session_id: groupSession.id,
        course_subject_id: groupSession.course_subject_id || selectedCourseSubjectId,
        note: note,
      });
      notification.success({
        message: "Join Request Submitted",
        description:
          "Your request to join this group class has been sent to the Admin.",
      });
      setFacultyBusy(false);
      setGroupJoinNotes({});
      if (onSuccess) onSuccess();
      onCancel();
    } catch (err) {
      if (err?.response?.data?.error_code === "REQUEST_DUPLICATE") {
        notification.warning({
          message: "Request Already Submitted",
          description: "You already have a pending join request for this group session. The Admin will review it shortly.",
        });
      } else {
        notification.error({
          message: "Request Failed",
          description: err?.response?.data?.detail || err?.response?.data?.error || "Could not submit group join request.",
        });
      }
    } finally {
      setJoiningGroupId(null);
    }
  };

  // Submit Handler
  const handleConfirmSubmit = async () => {
    const submitFacultyId = effectiveFacultyId;
    const cleanTitle = (sessionTitle || "").trim();

    // Shared mandatory checks
    if (!cleanTitle) {
      message.error("Please enter a Session Name.");
      return;
    }
    if (!selectedCourseId) {
      message.error("Please select a Course.");
      return;
    }
    if (!selectedCourseSubjectId) {
      message.error("Please select a Subject.");
      return;
    }
    if (!submitFacultyId) {
      message.error("Please select a Faculty member.");
      return;
    }
    if (facultyHoliday) {
      message.warning(
        slotStatusMsg || "The selected date is an institute holiday. Please choose an available date."
      );
      return;
    }
    if (facultyOnLeave) {
      message.warning(
        isStudent
          ? "No slots available at this time."
          : (slotStatusMsg || "The selected faculty is on leave on this date. Please choose an available date.")
      );
      return;
    }
    if (!startAt && !(canUseRecurring && isRecurring && recurringBasePayload.start_date && recurringBasePayload.start_time)) {
      if (slotList.length === 0) {
        message.error(
          slotStatusMsg || "No available time slots for the selected date. Please choose another date or time slot."
        );
      } else {
        message.error("Please select a time slot from the available slots list on the left.");
      }
      return;
    }
    const recurringReady = canUseRecurring && isRecurring && recurringBasePayload.start_date && recurringBasePayload.start_time;
    if (!recurringReady && startAt && startAt.isBefore(dayjs())) {
      message.error("Session start time must be in the future.");
      return;
    }
    if (!recurringReady && !isAdmin && !isFaculty && startAt && startAt.isAfter(dayjs().endOf("month"))) {
      message.error("Students can only schedule sessions within the current month.");
      return;
    }
    if (!recurringReady && (isAdmin || isFaculty) && startAt && startAt.isAfter(dayjs().add(6, "month").endOf("month"))) {
      message.error("Sessions can only be scheduled up to 6 months in advance.");
      return;
    }
    if (!mode) {
      message.error("Please select Session Mode (Online or Offline).");
      return;
    }

    if (canUseRecurring && isRecurring) {
      if (sessionType === "ONE_TO_ONE" && !recurringBasePayload.student_id) {
        message.error("Please select an eligible 1 on 1 Student.");
        return;
      }
      if (sessionType === "GROUP" && recurringBasePayload.student_ids.length === 0) {
        message.error("Students field is mandatory. Please select at least one student.");
        return;
      }
      setSubmitting(true);
      try {
        const ruleFields = buildSeriesRulePayload(recurringConfig);
        const seriesPayload = {
          ...recurringBasePayload,
          ...ruleFields,
          end_type: recurringConfig.end_type,
          occurrences_requested: recurringConfig.end_type === "COUNT" ? recurringConfig.occurrences_requested : null,
          end_date:
            recurringConfig.end_type === "END_DATE" && recurringConfig.end_date
              ? dayjs(recurringConfig.end_date).format("YYYY-MM-DD")
              : null,
          conflict_policy: "SKIP",
          override_availability: isAdmin ? Boolean(recurringConfig.override_availability) : false,
        };
        const res = await createSeries(seriesPayload);
        const createdCount = res?.data?.occurrences?.length || recurringPreview?.ok_count || "";
        notification.success({
          message: "Recurring Sessions Scheduled",
          description: `Successfully created recurring sessions (${createdCount} session(s)).`,
        });
        if (onSuccess) onSuccess();
        onCancel();
      } catch (err) {
        const errDetail =
          err?.response?.data?.detail ||
          err?.response?.data?.error ||
          err?.response?.data?.error_code ||
          "Failed to schedule recurring sessions.";
        notification.error({
          message: "Recurring Sessions Failed",
          description: typeof errDetail === "object" ? JSON.stringify(errDetail) : errDetail,
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (sessionType === "ONE_TO_ONE") {
      // 1:1 Specific Validations
      const targetStudentId = (isAdmin || isFaculty) ? selected1to1StudentId : studentUser?.id;
      if ((isAdmin || isFaculty) && !targetStudentId) {
        message.error("Please select an eligible 1 on 1 Student.");
        return;
      }
      if (!oneToOneDuration) {
        message.error("Please select a session duration.");
        return;
      }

      // Credit balance check
      if (current1to1Balance < oneToOneCost) {
        message.error(
          `Insufficient credit balance. Student has ${current1to1Balance} credits, but ${oneToOneCost} credits are required.`
        );
        return;
      }

      // Student Availability Validation
      try {
        const endAtIso = startAt.add(oneToOneDuration, "minute").toISOString();
        const valRes = await validateStudentsAvailability([targetStudentId], startAt.toISOString(), endAtIso);
        if (valRes.data && !valRes.data.all_available) {
          setStudentAvailabilityConflicts(valRes.data.conflicts || []);
          const conflictMsg = valRes.data.conflicts.map((c) => c.message).join("\n");
          notification.error({
            message: "Student Availability Conflict",
            description: conflictMsg,
          });
          return;
        }
      } catch (valErr) {
        console.warn("Student availability check error:", valErr);
      }

      setSubmitting(true);
      try {
        const payload = {
          course_subject_id: selectedCourseSubjectId,
          faculty_id: effectiveFacultyId,
          title: cleanTitle,
          topic_id: selectedTopicId || null,
          subtopic_id: selectedSubtopicId || null,
          start_at: startAt.toISOString(),
          mode: mode,
          location: location || "",
          duration_minutes: oneToOneDuration,
        };
        if (isAdmin || isFaculty) {
          payload.student_id = targetStudentId;
        }

        await bookSession(payload);
        notification.success({
          message: "1 on 1 Session Scheduled",
          description: `Successfully scheduled 1 on 1 session (${oneToOneDuration} mins). ${oneToOneCost} credits deducted.`,
        });
        if (onSuccess) onSuccess();
        onCancel();
      } catch (err) {
        if (err?.response?.data?.error_code === "ZOOM_HOSTS_BUSY") {
          notification.error({
            message: "Host Limit Reached",
            description: "All live class hosts are currently busy for this time slot. Please pick another time or choose Offline mode.",
          });
        } else if (err?.response?.data?.error_code === "FACULTY_BUSY" && !isAdmin && !isFaculty) {
          const directSessions = err?.response?.data?.group_sessions || [];
          if (directSessions.length > 0) {
            setAvailableGroupSessions(directSessions);
          }
          setFacultyBusy(true);
          loadAvailableGroupSessions(selectedCourseSubjectId, effectiveFacultyId, startAt, selectedCourseId);
        } else {
          const errDetail =
            err?.response?.data?.detail ||
            err?.response?.data?.error ||
            err?.response?.data?.error_code ||
            "Failed to schedule 1 on 1 session.";
          notification.error({
            message: "Scheduling Failed",
            description: typeof errDetail === "object" ? JSON.stringify(errDetail) : errDetail,
          });
        }
      } finally {
        setSubmitting(false);
      }
    } else {
      // Group Session Validations
      if (!groupDuration) {
        message.error("Please select a session duration.");
        return;
      }

      const activeGroupIds = enableGroupStudents ? selectedGroupStudentIds : [];
      const activeOneToOneIds = enableOneToOneStudents ? selectedOneToOneStudentIds : [];
      const deduplicatedGroupIds = activeGroupIds.filter((id) => !activeOneToOneIds.includes(id));
      const totalSelected = deduplicatedGroupIds.length + activeOneToOneIds.length;

      if (totalSelected === 0) {
        message.error("Students field is mandatory. Please select at least one student.");
        return;
      }

      const combinedIds = Array.from(new Set([...deduplicatedGroupIds, ...activeOneToOneIds]));

      if (combinedIds.length === 0) {
        message.error("Students field is mandatory. Please select at least one student.");
        return;
      }

      // Check credit balance for 1:1 students
      const insufficientStudent = groupOneToOneStudentsList.find(
        (s) =>
          activeOneToOneIds.includes(s.id) &&
          (s.balance ?? s.credit_balance ?? 0) < groupCreditsPerOneToOne
      );
      if (insufficientStudent) {
        const bal = insufficientStudent.balance ?? insufficientStudent.credit_balance ?? 0;
        message.error(
          `Student "${insufficientStudent.name}" has insufficient credits (${bal} available, ${groupCreditsPerOneToOne} required).`
        );
        return;
      }

      // Check if any selected student has an active conflict
      const conflictedStudents = allSelectedGroupStudents.filter(
        (s) => groupConflictsMap[s.id]?.hasConflict
      );

      if (conflictedStudents.length > 0) {
        const conflictMsg = conflictedStudents
          .map((s) => `${s.name || s.email}: ${groupConflictsMap[s.id]?.reason || "Unavailable"}`)
          .join("; ");
        notification.error({
          message: "Student Availability Conflict",
          description: `The following student(s) have conflicts: ${conflictMsg}. Please remove them from the selection to proceed.`,
        });
        return;
      }

      setSubmitting(true);
      try {
        const groupPayload = {
          course_subject_id: selectedCourseSubjectId,
          faculty_id: effectiveFacultyId,
          title: cleanTitle,
          topic_id: selectedTopicId || null,
          subtopic_id: selectedSubtopicId || null,
          start_at: startAt.toISOString(),
          duration_minutes: groupDuration,
          mode: mode,
          location: location || "",
          one_to_one_student_ids: activeOneToOneIds,
          group_student_ids: deduplicatedGroupIds,
          student_ids: combinedIds,
          override_availability: false,
        };
        await createGroupSession(groupPayload);

        const totalCredits = activeOneToOneIds.length * groupCreditsPerOneToOne;
        notification.success({
          message: "Group Session Scheduled",
          description: `Successfully scheduled group session with ${combinedIds.length} student(s) (${deduplicatedGroupIds.length} Group, ${activeOneToOneIds.length} 1 on 1 with ${totalCredits} credits deducted).`,
        });
        if (onSuccess) onSuccess();
        onCancel();
      } catch (err) {
        if (err?.response?.data?.error_code === "ZOOM_HOSTS_BUSY") {
          notification.error({
            message: "Host Limit Reached",
            description: "All live class hosts are currently busy for this time slot. Please pick another time or choose Offline mode.",
          });
        } else {
          const errDetail =
            err?.response?.data?.detail ||
            err?.response?.data?.students ||
            "Failed to schedule group session.";
          notification.error({
            message: "Failed to schedule group session",
            description: typeof errDetail === "object" ? JSON.stringify(errDetail) : errDetail,
          });
        }
      } finally {
        setSubmitting(false);
      }
    }
  };

  return (
    <Modal
      title={
        <div className="text-lg font-bold text-gray-800 flex items-center gap-2">
          <CalendarOutlined className="text-[#0071BC]" /> Session Schedule
        </div>
      }
      open={open}
      onCancel={onCancel}
      onOk={handleConfirmSubmit}
      confirmLoading={submitting}
      okText={
        canUseRecurring && isRecurring
          ? "Schedule Recurring Sessions"
          : sessionType === "ONE_TO_ONE"
          ? "Schedule 1 on 1 Session"
          : "Schedule Group Session"
      }
      okButtonProps={{
        className: "bg-[#f59403] hover:bg-[#e08500] text-white border-none",
        disabled:
          (!(canUseRecurring && isRecurring && recurringBasePayload.start_date && recurringBasePayload.start_time) &&
            (!startAt || (startAt && dayjs(startAt).isBefore(dayjs())))) ||
          (canUseRecurring && isRecurring && recurringPreview && recurringPreview.ok_count < 2) ||
          facultyBusy ||
          (sessionType === "ONE_TO_ONE" &&
            ((active1to1Student && oneToOneBalanceAfter < 0) || oneToOneStudentConflict)) ||
          (sessionType === "GROUP" &&
            (allSelectedGroupStudents.length === 0 ||
              (isFaculty && groupConflictsCount > 0))),
      }}
      footer={facultyBusy ? null : undefined}
      width={1120}
      style={{ maxWidth: "96vw" }}
      destroyOnClose
      centered
      className="rounded-2xl"
    >
      <Spin spinning={loadingOptions}>
        {facultyBusy ? (
          /* FACULTY BUSY VIEW: Show Available Group Classes */
          <div className="space-y-4 my-2">
            <Alert
              type="warning"
              showIcon
              message="Selected Faculty is Busy"
              description="The faculty member has an overlapping session during this time. You can request to join an upcoming group class for this subject."
              className="rounded-xl"
            />

            {/* Prompt asking student whether they would like to join */}
            <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200 space-y-1">
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <TeamOutlined className="text-[#f59403]" /> Would you like to join this Group Session instead?
              </div>
              <p className="text-xs text-amber-800">
                The faculty member already has a Group Session scheduled for this course and time. You can request to join this session.
              </p>
            </div>

            <div className="font-semibold text-gray-800 text-xs flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <TeamOutlined className="text-[#f59403]" /> Available Group Classes
              </span>
            </div>

            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {loadingGroupSessions && availableGroupSessions.length === 0 ? (
                <div className="py-8 text-center"><Spin /></div>
              ) : availableGroupSessions.length > 0 ? (
                availableGroupSessions.map((gs) => {
                  const isPending = Boolean(gs.has_pending_request);
                  const isJoining = joiningGroupId === gs.id;
                  const currentNote = groupJoinNotes[gs.id] || "";

                  return (
                    <div
                      key={gs.id}
                      className="p-3.5 border border-gray-200 rounded-2xl bg-white hover:border-[#f59403] shadow-sm transition space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="text-xs space-y-1">
                          <div className="font-bold text-sm text-gray-800">
                            {gs.course_name ? `${gs.course_name} - ` : ""}{gs.subject_name}
                          </div>
                          <div className="text-gray-600">
                            <span className="font-medium text-gray-500">Faculty:</span> {gs.faculty_name}
                          </div>
                          <div className="text-gray-600 flex items-center gap-1.5">
                            <ClockCircleOutlined className="text-gray-400" />
                            <span>
                              {dayjs(gs.start_at).format("DD MMM YYYY, hh:mm A")} to {dayjs(gs.end_at).format("hh:mm A")}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 pt-0.5">
                            <Tag color="blue" className="rounded font-medium text-[11px] uppercase">
                              {gs.mode}
                            </Tag>
                            <Tag color="purple" className="rounded font-medium text-[11px]">
                              {gs.duration_minutes || 60} mins
                            </Tag>
                          </div>
                        </div>

                        {ENABLE_REQUEST_MODULE && (
                          <div>
                            {isPending ? (
                              <Tag color="processing" className="rounded-lg px-2.5 py-1 font-semibold text-xs">
                                Request Pending
                              </Tag>
                            ) : (
                              <Button
                                type="primary"
                                size="middle"
                                loading={isJoining}
                                onClick={() => handleRequestJoinGroup(gs)}
                                className="bg-[#f59403] hover:bg-[#e08500] text-white border-none rounded-xl font-medium shadow-sm text-xs px-3.5 h-9"
                              >
                                Request to Join
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Optional Note for Admin */}
                      {!isPending && ENABLE_REQUEST_MODULE && (
                        <div className="pt-2 border-t border-gray-100">
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Note for Admin (Optional):
                          </label>
                          <Input.TextArea
                            rows={2}
                            placeholder="Add an optional note for the administrator..."
                            value={currentNote}
                            onChange={(e) =>
                              setGroupJoinNotes((prev) => ({
                                ...prev,
                                [gs.id]: e.target.value,
                              }))
                            }
                            maxLength={300}
                            className="rounded-lg text-xs"
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    <span className="text-xs text-gray-500">
                      No matching group sessions found for this specific subject/time. You may return to the form and select an alternate time slot.
                    </span>
                  }
                />
              )}
            </div>

            <div className="flex justify-between items-center pt-3 border-t border-gray-100">
              <Button onClick={() => setFacultyBusy(false)} className="rounded-xl text-xs font-medium">
                Back to Scheduling Form
              </Button>
              <Button onClick={onCancel} className="rounded-xl text-xs">
                Close
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-1">
            {/* Top Session Type Radio (Admin or Faculty) or Indicator Tag (Student) */}
            {isAdmin || isFaculty ? (
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <span className="text-xs font-semibold text-gray-700 tracking-wider">
                  Select Session Type <span className="text-red-500">*</span>
                </span>
                <Radio.Group
                  value={sessionType}
                  onChange={(e) => setSessionType(e.target.value)}
                  className="flex items-center gap-6"
                >
                  <Radio value="ONE_TO_ONE" className="font-semibold text-gray-800 text-sm">
                    <UserOutlined className="mr-1 text-purple-600" /> 1 on 1 Session
                  </Radio>
                  <Radio value="GROUP" className="font-semibold text-gray-800 text-sm">
                    <TeamOutlined className="mr-1 text-blue-600" /> Group Session
                  </Radio>
                </Radio.Group>
              </div>
            ) : (
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <span className="text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  Session Type
                </span>
                <Tag color="purple" className="px-3 py-1 font-semibold text-xs rounded-lg">
                  <UserOutlined className="mr-1" /> 1 on 1 Session
                </Tag>
              </div>
            )}

            {/* Main 2-Column Responsive Layout: Left = Date & Time Selector, Right = All Selection Fields */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Column: Single Session Date/Time Selector OR Recurring Session */}
              <div className="lg:col-span-5 space-y-3">
                {canUseRecurring && (
                  <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1 w-full">
                    <button
                      type="button"
                      onClick={() => setIsRecurring(false)}
                      className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition ${
                        !isRecurring
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Single Session
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsRecurring(true)}
                      className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition ${
                        isRecurring
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Recurring Session
                    </button>
                  </div>
                )}

                {(!canUseRecurring || !isRecurring) ? (
                  <SessionDateTimeSelector
                    selectedSlotDate={selectedSlotDate}
                    setSelectedSlotDate={setSelectedSlotDate}
                    selectedFacultyId={effectiveFacultyId}
                    startAt={startAt}
                    setStartAt={setStartAt}
                    setFacultyBusy={setFacultyBusy}
                    setAvailableGroupSessions={setAvailableGroupSessions}
                    loadingSlots={loadingSlots}
                    slotStatusMsg={slotStatusMsg}
                    slotList={slotList}
                    duration={sessionType === "ONE_TO_ONE" ? oneToOneDuration : groupDuration}
                    role={effectiveRole}
                    isAdmin={isAdmin}
                    isFaculty={isFaculty}
                    isStudent={isStudent}
                    facultyHoliday={facultyHoliday}
                    facultyOnLeave={facultyOnLeave}
                    facultyName={facultySlotMeta.faculty_name}
                    workingHours={facultySlotMeta.working_hours}
                    sessionType={sessionType}
                    courseSubjectId={selectedCourseSubjectId}
                    mode={mode}
                    studentId={sessionType === "ONE_TO_ONE" ? (active1to1Student?.id || selected1to1StudentId) : null}
                    studentIds={sessionType === "GROUP" ? Array.from(new Set([...(enableGroupStudents ? selectedGroupStudentIds : []), ...(enableOneToOneStudents ? selectedOneToOneStudentIds : [])])) : []}
                  />
                ) : (
                  <RecurringSeriesModalSection
                    isRecurring={isRecurring}
                    setIsRecurring={setIsRecurring}
                    config={recurringConfig}
                    setConfig={setRecurringConfig}
                    basePayload={recurringBasePayload}
                    canPreview={canPreviewRecurring}
                    onPreviewChange={(data, err) => {
                      setRecurringPreview(data);
                      setRecurringPreviewError(err);
                    }}
                    isAdmin={isAdmin}
                  />
                )}
              </div>

              {/* Right Column: All Selection Fields */}
              <div className="lg:col-span-7">
                {sessionType === "ONE_TO_ONE" ? (
                  /* ======================= 1:1 SESSION FORM ======================= */
                  <div className="space-y-3">
                    {/* Session Name */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Session Name <span className="text-red-500">*</span>
                      </label>
                      <Input
                        placeholder="Enter session name..."
                        value={sessionTitle}
                        onChange={(e) => setSessionTitle(e.target.value)}
                        maxLength={255}
                        className="w-full"
                      />
                    </div>

                    {/* Duration & Mode */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Duration <span className="text-red-500">*</span>
                        </label>
                        <Select
                          value={oneToOneDuration}
                          onChange={(d) => setOneToOneDuration(d)}
                          className="w-full"
                          options={DURATION_OPTIONS}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Mode <span className="text-red-500">*</span>
                        </label>
                        <Select
                          value={mode}
                          onChange={(m) => setMode(m)}
                          className="w-full"
                          options={[
                            { label: "Online", value: "ONLINE" },
                            { label: "Offline", value: "OFFLINE" },
                          ]}
                        />
                      </div>
                    </div>

                    {/* Classroom Location (Offline only) */}
                    {mode === "OFFLINE" && (
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Classroom / Physical Location
                        </label>
                        <Input
                          placeholder="e.g. Room 204, Campus A"
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                        />
                      </div>
                    )}

                    {/* Course */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Course <span className="text-red-500">*</span>
                      </label>
                      <Select
                        placeholder="Choose course..."
                        value={selectedCourseId}
                        onChange={handleCourseChange}
                        className="w-full"
                        options={bookableTree.map((c) => ({
                          value: c.course_id,
                          label: c.course_name,
                        }))}
                      />
                    </div>

                    {/* Field 2: Subject */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Subject <span className="text-red-500">*</span>
                      </label>
                      <Select
                        placeholder="Choose subject..."
                        value={selectedCourseSubjectId}
                        onChange={handleSubjectChange}
                        disabled={!selectedCourseId}
                        className="w-full"
                        options={availableSubjects.map((s) => ({
                          value: s.course_subject_id,
                          label: s.subject_name,
                        }))}
                      />
                    </div>

                    {/* Topic & Subtopic */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Topic
                        </label>
                        <Select
                          allowClear
                          showSearch
                          placeholder="Select topic..."
                          value={selectedTopicId}
                          onChange={(tid) => {
                            setSelectedTopicId(tid || null);
                            setSelectedSubtopicId(null);
                          }}
                          disabled={!selectedCourseSubjectId}
                          loading={loadingTopics}
                          className="w-full"
                          filterOption={(input, option) =>
                            (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                          }
                          options={topicsList.map((t) => ({
                            value: t.id,
                            label: t.name,
                          }))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Subtopic
                        </label>
                        <Select
                          allowClear
                          showSearch
                          placeholder="Select subtopic..."
                          value={selectedSubtopicId}
                          onChange={(sid) => setSelectedSubtopicId(sid || null)}
                          disabled={!selectedTopicId || availableSubtopics.length === 0}
                          className="w-full"
                          filterOption={(input, option) =>
                            (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                          }
                          options={availableSubtopics.map((st) => ({
                            value: st.id,
                            label: st.name,
                          }))}
                        />
                      </div>
                    </div>

                    {/* Field 3: Faculty (Show Faculty FIRST after Subject!) */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Faculty <span className="text-red-500">*</span>
                      </label>
                      {isFaculty ? (
                        <div className="p-2.5 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 flex items-center justify-between">
                          <span className="font-semibold text-gray-800">{displayFacultyName}</span>
                          <Tag color="blue" className="m-0 font-medium">Assigned</Tag>
                        </div>
                      ) : (
                        <Select
                          placeholder="Choose faculty mapped to this subject..."
                          value={selectedFacultyId}
                          onChange={(fid) => {
                            setSelectedFacultyId(fid);
                            setStartAt(null);
                          }}
                          disabled={!selectedCourseSubjectId || availableFaculties.length === 0}
                          className="w-full"
                          options={availableFaculties.map((f) => ({
                            value: f.id,
                            label: `${f.name}${f.email ? ` (${f.email})` : ""}`,
                          }))}
                        />
                      )}
                      {!isFaculty && selectedCourseSubjectId && availableFaculties.length === 0 && (
                        <div className="text-xs text-red-500 mt-1">
                          No faculty mapped to this subject.
                        </div>
                      )}
                    </div>

                    {/* Field 4: Student (Show Student NEXT after Faculty! Gated if faculty is on leave or holiday) */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Student <span className="text-red-500">*</span>
                      </label>
                      {!effectiveFacultyId && !isFaculty ? (
                        <div className="p-2.5 bg-gray-50 border border-dashed border-gray-300 rounded-xl text-xs text-gray-400 italic">
                          Please select a Faculty member first to view student availability.
                        </div>
                      ) : facultyHoliday ? (
                        <Alert
                          type="warning"
                          showIcon
                          message="Institute Holiday"
                          description={slotStatusMsg || "The institute is closed on this date. Please pick another date on the calendar to select students."}
                          className="rounded-xl text-xs"
                        />
                      ) : facultyOnLeave ? (
                        <Alert
                          type="warning"
                          showIcon
                          message={isStudent ? "No slots available at this time." : "Faculty on Leave"}
                          description={
                            isStudent
                              ? undefined
                              : (slotStatusMsg || "The selected faculty is on leave on this date. Please pick an available date on the calendar to view eligible students.")
                          }
                          className="rounded-xl text-xs"
                        />
                      ) : (
                        <>
                          {isAdmin || isFaculty ? (
                            <Select
                              placeholder={
                                isFaculty && !selectedCourseSubjectId
                                  ? "Select subject first to view 1 on 1 students"
                                  : selectedCourseId
                                  ? "Select eligible 1 on 1 student..."
                                  : "Select course first to view 1 on 1 students"
                              }
                              value={selected1to1StudentId}
                              onChange={(id) => setSelected1to1StudentId(id)}
                              disabled={!selectedCourseId || (isFaculty && !selectedCourseSubjectId)}
                              loading={loadingStudents}
                              className="w-full"
                              showSearch
                              filterOption={(input, option) =>
                                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                              }
                              options={oneToOneStudentsList.map((s) => {
                                const bal = s.balance ?? s.credit_balance ?? 0;
                                const badge = s.is_one_to_one && s.is_group ? " [Both]" : " [1 on 1]";
                                return {
                                  value: s.id,
                                  label: `${s.name}${s.email ? ` (${s.email})` : ""}${badge} — Balance: ${bal} cr`,
                                };
                              })}
                            />
                          ) : (
                            <Select
                              value={studentUser?.id || "student"}
                              disabled
                              className="w-full"
                              options={[
                                {
                                  value: studentUser?.id || "student",
                                  label: `${studentUser?.name || "Student"}${studentUser?.email ? ` (${studentUser.email})` : ""} — Available: ${studentUser?.balance ?? 0} cr`,
                                },
                              ]}
                            />
                          )}

                          {/* Credit Balance Card & Deduction Preview */}
                          {active1to1Student && (
                            <div className="mt-2 p-3 bg-purple-50/70 rounded-xl border border-purple-100 space-y-1.5 text-xs">
                              <div className="flex justify-between items-center text-gray-700">
                                <span>Available Credit Balance:</span>
                                <span className="font-semibold text-gray-900">
                                  {current1to1Balance} credits
                                </span>
                              </div>
                              {(() => {
                                const isRec = canUseRecurring && isRecurring && recurringPreview;
                                const recOkCount = isRec ? (recurringPreview.ok_count ?? recurringPreview.counts?.ok ?? 0) : 1;
                                const effectiveCost = isRec ? (recurringPreview.total_credits ?? oneToOneCost) : oneToOneCost;
                                const effectiveAfter = current1to1Balance - effectiveCost;
                                return (
                                  <>
                                    <div className="flex justify-between items-center text-purple-700">
                                      <span>
                                        {isRec
                                          ? `Cost for ${recOkCount} Recurring Sessions (${oneToOneDuration} mins each):`
                                          : `Cost for 1 on 1 Session (${oneToOneDuration} mins):`}
                                      </span>
                                      <span className="font-bold">-{effectiveCost} credits</span>
                                    </div>
                                    <div className="border-t border-purple-200/60 pt-1.5 flex justify-between items-center font-bold">
                                      <span>Balance After Booking:</span>
                                      <span
                                        className={
                                          effectiveAfter < 0
                                            ? "text-red-600 font-extrabold"
                                            : "text-green-700 font-bold"
                                        }
                                      >
                                        {effectiveAfter} credits{" "}
                                        {effectiveAfter < 0 ? "(Insufficient)" : ""}
                                      </span>
                                    </div>
                                    {effectiveAfter < 0 && (
                                      <div className="text-red-600 font-semibold pt-1 text-[11px]">
                                        ⚠️ Insufficient credit balance. Student requires {effectiveCost} credits (
                                        {Math.abs(effectiveAfter)} more needed).
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                            </div>
                          )}

                          {/* Student Availability & Leave Timings Display (Single Session only) */}
                          {active1to1Student && !(canUseRecurring && isRecurring) && (
                            <StudentAvailabilitySlotViewer
                              studentId={active1to1Student.id}
                              studentName={active1to1Student.name || active1to1Student.email}
                              selectedDate={selectedSlotDate}
                              duration={oneToOneDuration}
                              selectedStartAt={startAt}
                              facultySlotList={slotList}
                              onSelectSlot={(newDt) => setStartAt(newDt)}
                              onConflictStatusChange={handleOneToOneConflictChange}
                            />
                          )}

                          {startAt && dayjs(startAt).isValid() && dayjs(startAt).isBefore(dayjs()) && (
                            <Alert
                              type="error"
                              showIcon
                              message="Session Start Time In The Past"
                              description="Session start time must be in the future. Please select an upcoming time slot."
                              className="mt-2 text-xs rounded-lg"
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  /* ======================= GROUP SESSION FORM ======================= */
                  <div className="space-y-3">
                    {/* Session Name */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Session Name <span className="text-red-500">*</span>
                      </label>
                      <Input
                        placeholder="Enter session name..."
                        value={sessionTitle}
                        onChange={(e) => setSessionTitle(e.target.value)}
                        maxLength={255}
                        className="w-full"
                      />
                    </div>

                    {/* Duration & Mode */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Duration <span className="text-red-500">*</span>
                        </label>
                        <Select
                          value={groupDuration}
                          onChange={(d) => setGroupDuration(d)}
                          className="w-full"
                          options={DURATION_OPTIONS}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Mode <span className="text-red-500">*</span>
                        </label>
                        <Select
                          value={mode}
                          onChange={(m) => setMode(m)}
                          className="w-full"
                          options={[
                            { label: "Online", value: "ONLINE" },
                            { label: "Offline", value: "OFFLINE" },
                          ]}
                        />
                      </div>
                    </div>

                    {/* Classroom Location (Offline only) */}
                    {mode === "OFFLINE" && (
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Classroom Location
                        </label>
                        <Input
                          placeholder="e.g. Room 204, Campus A"
                          value={location}
                          onChange={(e) => setLocation(e.target.value)}
                        />
                      </div>
                    )}

                    {/* Course */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Select Course <span className="text-red-500">*</span>
                      </label>
                      <Select
                        placeholder="Choose course..."
                        value={selectedCourseId}
                        onChange={handleCourseChange}
                        className="w-full"
                        options={bookableTree.map((c) => ({
                          value: c.course_id,
                          label: c.course_name,
                        }))}
                      />
                    </div>

                    {/* Field 2: Subject */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Select Subject <span className="text-red-500">*</span>
                      </label>
                      <Select
                        placeholder="Choose subject..."
                        value={selectedCourseSubjectId}
                        onChange={handleSubjectChange}
                        disabled={!selectedCourseId}
                        className="w-full"
                        options={availableSubjects.map((s) => ({
                          value: s.course_subject_id,
                          label: s.subject_name,
                        }))}
                      />
                    </div>

                    {/* Topic & Subtopic */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Topic
                        </label>
                        <Select
                          allowClear
                          showSearch
                          placeholder="Select topic..."
                          value={selectedTopicId}
                          onChange={(tid) => {
                            setSelectedTopicId(tid || null);
                            setSelectedSubtopicId(null);
                          }}
                          disabled={!selectedCourseSubjectId}
                          loading={loadingTopics}
                          className="w-full"
                          filterOption={(input, option) =>
                            (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                          }
                          options={topicsList.map((t) => ({
                            value: t.id,
                            label: t.name,
                          }))}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Subtopic
                        </label>
                        <Select
                          allowClear
                          showSearch
                          placeholder="Select subtopic..."
                          value={selectedSubtopicId}
                          onChange={(sid) => setSelectedSubtopicId(sid || null)}
                          disabled={!selectedTopicId || availableSubtopics.length === 0}
                          className="w-full"
                          filterOption={(input, option) =>
                            (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                          }
                          options={availableSubtopics.map((st) => ({
                            value: st.id,
                            label: st.name,
                          }))}
                        />
                      </div>
                    </div>

                    {/* Field 3: Faculty (Show Faculty FIRST after Subject!) */}
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Faculty <span className="text-red-500">*</span>
                      </label>
                      {isFaculty ? (
                        <div className="p-2.5 bg-gray-50 border border-gray-200 rounded-lg text-xs font-medium text-gray-700 flex items-center justify-between">
                          <span className="font-semibold text-gray-800">{displayFacultyName}</span>
                          <Tag color="blue" className="m-0 font-medium">Assigned</Tag>
                        </div>
                      ) : (
                        <Select
                          placeholder="Choose faculty mapped to this subject..."
                          value={selectedFacultyId}
                          onChange={(fid) => {
                            setSelectedFacultyId(fid);
                            setStartAt(null);
                          }}
                          disabled={!selectedCourseSubjectId || availableFaculties.length === 0}
                          className="w-full"
                          options={availableFaculties.map((f) => ({
                            value: f.id,
                            label: `${f.name}${f.email ? ` (${f.email})` : ""}`,
                          }))}
                        />
                      )}
                      {!isFaculty && selectedCourseSubjectId && availableFaculties.length === 0 && (
                        <div className="text-xs text-red-500 mt-1">
                          No faculty mapped to this subject.
                        </div>
                      )}
                    </div>

                    {/* Field 4: Select Students (Show Students NEXT after Faculty! Gated if faculty is on leave or holiday) */}
                    <div className="p-3 bg-gray-50 rounded-xl border border-gray-200 space-y-3">
                      <div className="flex justify-between items-center">
                        <label className="block text-xs font-semibold text-gray-800">
                          Select Students <span className="text-red-500">*</span>
                        </label>
                        {loadingStudents ? (
                          <span className="text-xs text-gray-400">Loading enrolled students...</span>
                        ) : selectedCourseId && !facultyHoliday && !facultyOnLeave ? (
                          <span className="text-xs text-gray-500 font-medium">
                            {enrolledStudents.length} student(s) enrolled in course
                          </span>
                        ) : null}
                      </div>

                      {!effectiveFacultyId && !isFaculty ? (
                        <div className="text-xs text-gray-400 italic">
                          Please select a Faculty member first to view student availability.
                        </div>
                      ) : facultyHoliday ? (
                        <Alert
                          type="warning"
                          showIcon
                          message="Institute Holiday"
                          description={slotStatusMsg || "The institute is closed on this date. Please pick another date on the calendar to select students."}
                          className="rounded-xl text-xs"
                        />
                      ) : facultyOnLeave ? (
                        <Alert
                          type="warning"
                          showIcon
                          message={isStudent ? "No slots available at this time." : "Faculty on Leave"}
                          description={
                            isStudent
                              ? undefined
                              : (slotStatusMsg || "The selected faculty is on leave on this date. Please pick an available date on the calendar to view eligible students.")
                          }
                          className="rounded-xl text-xs"
                        />
                      ) : (
                        <>
                          {/* Two Checkbox Options */}
                          <div className="flex items-center gap-6 pt-1 pb-1 border-b border-gray-200">
                            <Checkbox
                              checked={enableGroupStudents}
                              onChange={(e) => {
                                setEnableGroupStudents(e.target.checked);
                                if (!e.target.checked) setSelectedGroupStudentIds([]);
                              }}
                              disabled={!selectedCourseId}
                            >
                              <span className="text-xs font-semibold text-blue-700">
                                Group Students ({groupStudentsList.length})
                              </span>
                            </Checkbox>

                            <Checkbox
                              checked={enableOneToOneStudents}
                              onChange={(e) => {
                                setEnableOneToOneStudents(e.target.checked);
                                if (!e.target.checked) setSelectedOneToOneStudentIds([]);
                              }}
                              disabled={!selectedCourseId}
                            >
                              <span className="text-xs font-semibold text-purple-700">
                                1 on 1 Students ({groupOneToOneStudentsList.length})
                              </span>
                            </Checkbox>
                          </div>

                          {!selectedCourseId && (
                            <div className="text-xs text-gray-400 italic">
                              Please select a course above to view and choose students.
                            </div>
                          )}

                          {/* Group Students Multi-Select */}
                          {selectedCourseId && enableGroupStudents && (
                            <div className="space-y-1.5 pt-1">
                              <div className="flex justify-between items-center text-xs">
                                <span className="font-semibold text-gray-700 flex items-center gap-1.5">
                                  <span className="inline-block w-2 h-2 rounded-full bg-blue-500"></span>
                                  Group Students
                                  <span className="text-gray-400 font-normal">
                                    (No credits deducted)
                                  </span>
                                </span>
                                <div className="space-x-2">
                                  <button
                                    type="button"
                                    className="text-[11px] text-[#0071BC] hover:underline font-medium"
                                    onClick={() =>
                                      setSelectedGroupStudentIds(groupStudentsList.map((s) => s.id))
                                    }
                                  >
                                    Select All
                                  </button>
                                  <span className="text-gray-300">|</span>
                                  <button
                                    type="button"
                                    className="text-[11px] text-gray-500 hover:underline"
                                    onClick={() => setSelectedGroupStudentIds([])}
                                  >
                                    Clear
                                  </button>
                                </div>
                              </div>
                              <Select
                                mode="multiple"
                                placeholder="Select group students..."
                                value={selectedGroupStudentIds}
                                onChange={(ids) => setSelectedGroupStudentIds(ids)}
                                className="w-full"
                                showSearch
                                filterOption={(input, option) =>
                                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                                }
                                options={groupStudentsList.map((s) => {
                                  const badge = s.is_one_to_one ? " [Both]" : " [Group]";
                                  return {
                                    value: s.id,
                                    label: `${s.name}${s.email ? ` (${s.email})` : ""}${badge}`,
                                  };
                                })}
                              />
                            </div>
                          )}

                          {/* 1:1 Students Multi-Select */}
                          {selectedCourseId && enableOneToOneStudents && (
                            <div className="space-y-1.5 pt-1">
                              <div className="flex justify-between items-center text-xs">
                                <span className="font-semibold text-purple-800 flex items-center gap-1.5">
                                  <span className="inline-block w-2 h-2 rounded-full bg-purple-500"></span>
                                  1 on 1 Students
                                  <Tag color="purple" className="text-[10px] px-1.5 py-0 leading-tight">
                                    {groupCreditsPerOneToOne} cr / student ({groupDuration} mins)
                                  </Tag>
                                </span>
                                <div className="space-x-2">
                                  <button
                                    type="button"
                                    className="text-[11px] text-purple-700 hover:underline font-medium"
                                    onClick={() =>
                                      setSelectedOneToOneStudentIds(
                                        groupOneToOneStudentsList.map((s) => s.id)
                                      )
                                    }
                                  >
                                    Select All
                                  </button>
                                  <span className="text-gray-300">|</span>
                                  <button
                                    type="button"
                                    className="text-[11px] text-gray-500 hover:underline"
                                    onClick={() => setSelectedOneToOneStudentIds([])}
                                  >
                                    Clear
                                  </button>
                                </div>
                              </div>
                              <Select
                                mode="multiple"
                                placeholder="Select 1 on 1 students (credits will be deducted)..."
                                value={selectedOneToOneStudentIds}
                                onChange={(ids) => setSelectedOneToOneStudentIds(ids)}
                                className="w-full"
                                showSearch
                                filterOption={(input, option) =>
                                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                                }
                                options={groupOneToOneStudentsList.map((s) => {
                                  const bal = s.balance ?? s.credit_balance ?? 0;
                                  const isLow = bal < groupCreditsPerOneToOne;
                                  const badge = s.is_group ? " [Both]" : " [1 on 1]";
                                  return {
                                    value: s.id,
                                    label: `${s.name}${s.email ? ` (${s.email})` : ""}${badge} — Balance: ${bal} cr${isLow ? " ⚠️ Insufficient" : ""}`,
                                  };
                                })}
                              />
                              {selectedOneToOneStudentIds.length > 0 && (
                                <div className="text-[11px] text-purple-700 bg-purple-50 px-2.5 py-1.5 rounded-lg flex items-center justify-between border border-purple-100">
                                  <span>
                                    Deducting <strong>{groupCreditsPerOneToOne} credits</strong> per 1 on 1 student for {groupDuration} min session.
                                  </span>
                                  <span className="font-semibold">
                                    Total: {selectedOneToOneStudentIds.length * groupCreditsPerOneToOne} credits
                                  </span>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Group Summary Footer */}
                          {selectedCourseId && (enableGroupStudents || enableOneToOneStudents) && (
                            <div className="pt-2 border-t border-gray-200 flex items-center justify-between text-xs text-gray-600">
                              <span>
                                Total Enrolling:{" "}
                                <strong className="text-gray-900">
                                  {(enableGroupStudents ? selectedGroupStudentIds.length : 0) +
                                    (enableOneToOneStudents ? selectedOneToOneStudentIds.length : 0)}
                                </strong>{" "}
                                students
                                {enableGroupStudents && ` (${selectedGroupStudentIds.length} Group)`}
                                {enableOneToOneStudents && ` (${selectedOneToOneStudentIds.length} 1 on 1)`}
                              </span>
                              {enableOneToOneStudents && selectedOneToOneStudentIds.length > 0 && (
                                <span className="text-purple-700 font-semibold">
                                  Total Deduction: {selectedOneToOneStudentIds.length * groupCreditsPerOneToOne} cr
                                </span>
                              )}
                            </div>
                          )}

                          {/* Selected Students Availability Details (Unified with 1 on 1 design) */}
                          {allSelectedGroupStudents.length > 0 && !(canUseRecurring && isRecurring) && (
                            <div className="mt-3 space-y-2">
                              <div className="flex items-center justify-between pb-1 border-b border-gray-100 text-xs">
                                <span className="font-bold text-gray-700 flex items-center gap-1.5">
                                  <TeamOutlined className="text-[#0071BC]" />
                                  Students Availability ({allSelectedGroupStudents.length})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setAllGroupExpanded((prev) => !prev)}
                                  className="text-[11px] text-[#0071BC] hover:underline cursor-pointer font-medium"
                                >
                                  {allGroupExpanded ? "Collapse All" : "Expand All"}
                                </button>
                              </div>

                              <div className="max-h-[300px] overflow-y-auto pr-1 space-y-2">
                                {allSelectedGroupStudents.map((student) => {
                                  const isOneToOne = Boolean(student.is_one_to_one);
                                  return (
                                    <StudentAvailabilitySlotViewer
                                      key={student.id}
                                      studentId={student.id}
                                      studentName={student.name || student.email}
                                      selectedDate={selectedSlotDate}
                                      duration={groupDuration}
                                      selectedStartAt={startAt}
                                      facultySlotList={slotList}
                                      onSelectSlot={(newDt) => setStartAt(newDt)}
                                      collapsible={true}
                                      defaultCollapsed={!allGroupExpanded}
                                      studentTag={
                                        isOneToOne ? (
                                          <Tag color="purple" className="m-0 text-[10px] px-1 py-0 leading-normal">
                                            1 on 1 ({groupCreditsPerOneToOne} cr)
                                          </Tag>
                                        ) : (
                                          <Tag color="blue" className="m-0 text-[10px] px-1 py-0 leading-normal">
                                            Group
                                          </Tag>
                                        )
                                      }
                                      onRemove={(id) => {
                                        setSelectedGroupStudentIds((prev) => prev.filter((sid) => sid !== id));
                                        setSelectedOneToOneStudentIds((prev) => prev.filter((sid) => sid !== id));
                                      }}
                                      onConflictStatusChange={({ studentId, hasConflict, reason }) => {
                                        setGroupConflictsMap((prev) => ({
                                          ...prev,
                                          [studentId]: { hasConflict, reason },
                                        }));
                                      }}
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Spin>
    </Modal>
  );
}
