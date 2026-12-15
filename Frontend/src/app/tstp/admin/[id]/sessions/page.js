"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  Card,
  Table,
  Tag,
  Button,
  Modal,
  Input,
  InputNumber,
  Select,
  DatePicker,
  message,
  notification,
  Empty,
  Alert,
  Space,
  Popconfirm,
  Badge,
  Checkbox,
  Spin,
  Radio,
  Tooltip,
  Tabs,
} from "antd";
import {
  CalendarOutlined,
  VideoCameraOutlined,
  EnvironmentOutlined,
  CloseCircleOutlined,
  UserOutlined,
  FilterOutlined,
  ReloadOutlined,
  SyncOutlined,
  PlusOutlined,
  TeamOutlined,
  InfoCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  EyeOutlined,
  SearchOutlined,
  CheckCircleOutlined,
  PoweroffOutlined,
  ArrowLeftOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  WalletOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getSessions,
  getSessionDetail,
  cancelSession,
  rescheduleSession,
  createGroupSession,
  getBookableOptions,
  getEligibleStudents,
  addSessionParticipant,
  removeSessionParticipant,
  getStudentLedger,
  adjustSessionMinutes,
  getSessionMinutesHistory,
  reconcileSessionZoom,
  lookupSeriesForSessions,
  getCourseSubjectTopics,
} from "@/app/services/tutoringService";
import { endSession } from "@/app/services/liveclassService";

import SessionScheduleModal from "@/components/SessionScheduleModal";
import SessionOverviewTab from "@/components/SessionOverviewTab";
import SessionReportsTab from "@/components/SessionReportsTab";
import SessionFilterBar from "@/components/SessionFilterBar";
import useSessionModuleControls from "@/hooks/useSessionModuleControls";
import LiveClassPanel from "@/components/liveclass/LiveClassPanel";
import SessionDateTimeSelector from "@/components/SessionDateTimeSelector";
import SeriesDetailModal from "@/components/SeriesDetailModal";
import RecurringSessionsGroupTable from "@/components/RecurringSessionsGroupTable";
import SessionParticipantCredits from "@/components/SessionParticipantCredits";
import { encodeSessionToken, decodeSessionToken } from "@/utils/secureSessionUrl";
import {
  sortSessionsTodayUpcomingFirst,
  getSessionRowClassName,
  SESSION_TABLE_ROW_CLASS_OVERRIDES,
  buildSessionColumnFilters,
} from "@/utils/sessionListUtils";

const { RangePicker } = DatePicker;

export default function AdminSessionsPage() {
  const [seriesMap, setSeriesMap] = useState({});
  const [seriesModalId, setSeriesModalId] = useState(null);
  const [cancelScope, setCancelScope] = useState("THIS");
  const [cancelScopeLocked, setCancelScopeLocked] = useState(false);
  const [editScope, setEditScope] = useState("THIS");
  const [editScopeLocked, setEditScopeLocked] = useState(false);
  const [sessionListView, setSessionListView] = useState("ALL");
  const [tabCounts, setTabCounts] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 15, total: 0 });

  const controls = useSessionModuleControls({ role: "ADMIN", defaultTab: "overview" });
  const {
    mainTab,
    setMainTab,
    monthValue,
    setMonthValue,
    facultyId,
    setFacultyId,
    studentId,
    setStudentId,
    search,
    setSearch,
    debouncedSearch,
    sessionType: sessionTypeFilter,
    setSessionType: setSessionTypeFilter,
    status: statusFilter,
    setStatus: setStatusFilter,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    courseId,
    handleCourseChange,
    courseSubjectId,
    handleCourseSubjectChange,
    topicId,
    handleTopicChange,
    subtopicId,
    setSubtopicId,
    reportType,
    setReportType,
    exporting,
    handleExportAnalytics,
    filterOptions,
    setFilterOptions,
    handleReset,
  } = controls;
  const sessionsReqRef = useRef(0);

  // Cancel state
  const [cancelModalVisible, setCancelModalVisible] = useState(false);
  const [sessionToCancel, setSessionToCancel] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);

  // Edit / Reschedule state
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [sessionToEdit, setSessionToEdit] = useState(null);
  const [editDate, setEditDate] = useState(null);
  const [editStartAt, setEditStartAt] = useState(null);
  const [editTime, setEditTime] = useState("10:00");
  const [editDuration, setEditDuration] = useState(15);
  const [editFacultyId, setEditFacultyId] = useState(null);
  const [editMode, setEditMode] = useState("ONLINE");
  const [editLocation, setEditLocation] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editTopicId, setEditTopicId] = useState(null);
  const [editSubtopicId, setEditSubtopicId] = useState(null);
  const [editTopicsList, setEditTopicsList] = useState([]);
  const [loadingEditTopics, setLoadingEditTopics] = useState(false);
  const [editingSession, setEditingSession] = useState(false);

  // Credit adjustment state for group sessions
  const [creditAdjustmentMode, setCreditAdjustmentMode] = useState("apply"); // "apply" | "skip" | "custom"
  const [customCreditAdjustments, setCustomCreditAdjustments] = useState({}); // { [studentId]: delta }
  const [availableFaculties, setAvailableFaculties] = useState([]);
  const [loadingFaculties, setLoadingFaculties] = useState(false);

  // Adjust Completed Minutes state (Online & Offline, 1 on 1 & Group)
  const [adjustModalVisible, setAdjustModalVisible] = useState(false);
  const [sessionToAdjust, setSessionToAdjust] = useState(null);
  const [addOnMinutes, setAddOnMinutes] = useState(null);
  const [adjustReason, setAdjustReason] = useState("");
  const [adjustingMinutes, setAdjustingMinutes] = useState(false);
  const [adjustHistory, setAdjustHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // End Session state
  const [endingSessionId, setEndingSessionId] = useState(null);
  const [endConfirmModalVisible, setEndConfirmModalVisible] = useState(false);
  const [sessionToEnd, setSessionToEnd] = useState(null);
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setClockTick((t) => t + 1), 10000);
    return () => clearInterval(timer);
  }, []);
  const [reconcilingZoom, setReconcilingZoom] = useState(false);

  const handleReconcileZoom = async (sessionRecord, force = true) => {
    if (!sessionRecord || !sessionRecord.id) return;
    setReconcilingZoom(true);
    try {
      const res = await reconcileSessionZoom(sessionRecord.id, { force });
      message.success(res?.data?.message || "Zoom session duration reconciled successfully.");
      if (res?.data?.session) {
        setActiveSession(res.data.session);
      }
      fetchSessions(pagination.current);
    } catch (err) {
      notification.error({
        message: "Zoom Reconciliation Failed",
        description: err?.response?.data?.error || err?.response?.data?.detail || "Could not reconcile Zoom session duration.",
      });
    } finally {
      setReconcilingZoom(false);
    }
  };

  const handleEndSession = async (sessionId) => {
    setEndingSessionId(sessionId);
    try {
      const res = await endSession(sessionId);
      message.success(res?.data?.message || "Session ended and marked as completed successfully.");
      setEndConfirmModalVisible(false);
      setSessionToEnd(null);
      fetchSessions(pagination.current);
      if (viewMode === "VIEW" && activeSession?.id === sessionId) {
        const detailRes = await getSessionDetail(sessionId);
        setActiveSession(detailRes.data);
      }
    } catch (err) {
      notification.error({
        message: "Failed to End Session",
        description: err?.response?.data?.detail || err?.response?.data?.message || "Could not end session.",
      });
    } finally {
      setEndingSessionId(null);
    }
  };

  const handleInitiateEndSession = (record) => {
    setSessionToEnd(record);
    setEndConfirmModalVisible(true);
  };

  const handleOpenStudentLedger = (studentId) => {
    if (!studentId) return;
    if (typeof window !== "undefined") {
      const creditsUrl =
        window.location.pathname.replace(/\/sessions.*$/, "/credits") +
        `?student_id=${encodeURIComponent(studentId)}`;
      window.open(creditsUrl, "_blank", "noopener,noreferrer");
    }
  };

  // Session Schedule Modal state
  const [scheduleModalVisible, setScheduleModalVisible] = useState(false);

  // Manage / View page state (replaces side panel with dedicated full page)
  const [viewMode, setViewMode] = useState("LIST"); // "LIST" | "VIEW"
  const [activeSession, setActiveSession] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(false);

  const searchParams = useSearchParams();

  const openSessionById = useCallback(async (sessionId) => {
    if (!sessionId) return;
    setViewMode("VIEW");
    setSessionLoading(true);
    try {
      const res = await getSessionDetail(sessionId);
      setActiveSession(res.data);
    } catch (err) {
      notification.error({
        message: "Failed to load session details",
        description: err?.response?.data?.detail || "Could not fetch details.",
      });
    } finally {
      setSessionLoading(false);
    }
  }, []);

  const handleOpenSessionView = async (sessionRecord) => {
    setActiveSession(sessionRecord);
    setViewMode("VIEW");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const token = encodeSessionToken(sessionRecord.id);
      url.searchParams.delete("session_id");
      url.searchParams.delete("sessionId");
      url.searchParams.set("session", token);
      window.history.pushState({}, "", url.toString());
    }
    setSessionLoading(true);
    try {
      const res = await getSessionDetail(sessionRecord.id);
      setActiveSession(res.data);
    } catch (err) {
      notification.error({
        message: "Failed to load session details",
        description: err?.response?.data?.detail || "Could not fetch details.",
      });
    } finally {
      setSessionLoading(false);
    }
  };

  const backToSessionsList = () => {
    setViewMode("LIST");
    setActiveSession(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("session");
      url.searchParams.delete("session_id");
      url.searchParams.delete("sessionId");
      window.history.pushState({}, "", url.toString());
    }
    fetchSessions(pagination.current);
  };

  const handleOpenDrawer = handleOpenSessionView;

  useEffect(() => {
    const rawParam = searchParams?.get("session") || searchParams?.get("sessionId") || searchParams?.get("session_id");
    const targetId = decodeSessionToken(rawParam);
    if (targetId) {
      openSessionById(targetId);
      if (typeof window !== "undefined" && (searchParams.has("session_id") || searchParams.has("sessionId"))) {
        const url = new URL(window.location.href);
        url.searchParams.delete("session_id");
        url.searchParams.delete("sessionId");
        url.searchParams.set("session", encodeSessionToken(targetId));
        window.history.replaceState({}, "", url.toString());
      }
    } else {
      setViewMode("LIST");
    }
  }, [searchParams, openSessionById]);

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const rawParam = params.get("session") || params.get("sessionId") || params.get("session_id");
      const targetId = decodeSessionToken(rawParam);
      if (targetId) {
        openSessionById(targetId);
      } else {
        setViewMode("LIST");
        setActiveSession(null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [openSessionById]);

  // Add participant dialog state
  const [addParticipantModalVisible, setAddParticipantModalVisible] = useState(false);
  const [addParticipantSession, setAddParticipantSession] = useState(null);
  const [addParticipantDuration, setAddParticipantDuration] = useState(null);
  const [eligibleStudents, setEligibleStudents] = useState([]);
  const [loadingEligible, setLoadingEligible] = useState(false);
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [creditsToCharge, setCreditsToCharge] = useState(0);
  const [addingParticipant, setAddingParticipant] = useState(false);

  const fetchSessions = useCallback(async (page = 1, searchQuery = debouncedSearch) => {
    const reqId = ++sessionsReqRef.current;
    setLoading(true);
    const params = {
      page: page,
      page_size: pagination.pageSize,
      series_view: sessionListView,
    };

    if (searchQuery && searchQuery.trim()) {
      params.search = searchQuery.trim();
    }
    if (statusFilter) {
      params.status = statusFilter;
    }
    if (sessionTypeFilter) {
      params.session_type = sessionTypeFilter;
    }
    if (startDate) {
      params.start_date = startDate.format("YYYY-MM-DD");
    }
    if (endDate) {
      params.end_date = endDate.format("YYYY-MM-DD");
    }
    if (facultyId) {
      params.faculty = facultyId;
    }
    if (studentId) {
      params.student = studentId;
    }
    if (courseId) {
      params.course_id = courseId;
    }
    if (courseSubjectId) {
      params.course_subject_id = courseSubjectId;
    }
    if (topicId) {
      params.topic_id = topicId;
    }
    if (subtopicId) {
      params.subtopic_id = subtopicId;
    }

    try {
      const res = await getSessions(params);
      if (sessionsReqRef.current !== reqId) return;
      const list = res.data?.results || [];
      setSessions(list);
      if (list.length > 0) {
        lookupSeriesForSessions(list.map((s) => s.id))
          .then((sRes) => {
            if (sessionsReqRef.current === reqId) setSeriesMap(sRes?.data || {});
          })
          .catch(() => {
            if (sessionsReqRef.current === reqId) setSeriesMap({});
          });
      } else {
        setSeriesMap({});
      }
      setPagination((prev) => ({
        ...prev,
        current: res.data?.current_page || page,
        total: res.data?.count || 0,
      }));
      if (res.data?.tab_counts) {
        setTabCounts(res.data.tab_counts);
      }
    } catch (err) {
      if (sessionsReqRef.current !== reqId) return;
      notification.error({
        message: "Failed to load sessions",
        description: err?.response?.data?.detail || "Could not retrieve sessions.",
      });
    } finally {
      if (sessionsReqRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [
    debouncedSearch,
    statusFilter,
    sessionTypeFilter,
    startDate,
    endDate,
    facultyId,
    studentId,
    courseId,
    courseSubjectId,
    topicId,
    subtopicId,
    sessionListView,
    pagination.pageSize,
  ]);

  useEffect(() => {
    fetchSessions(1);
  }, [fetchSessions]);

  const handleOpenAddParticipant = async (target = null, customDuration = null) => {
    const s = (target && target.id && typeof target.id !== "object" && !target.nativeEvent)
      ? target
      : (activeSession || sessionToEdit);
    if (!s || !s.id) return;
    setAddParticipantSession(s);

    // Determine current effective duration (if opened while editing in Edit modal, use editDuration)
    const effectiveDuration =
      customDuration ||
      (editModalVisible && sessionToEdit && String(sessionToEdit.id) === String(s.id) ? editDuration : null) ||
      s.duration_minutes ||
      (s.end_at && s.start_at ? dayjs(s.end_at).diff(dayjs(s.start_at), "minute") : 60);

    setAddParticipantDuration(effectiveDuration);
    setAddParticipantModalVisible(true);
    setSelectedStudentId(null);
    setCreditsToCharge(0);
    setLoadingEligible(true);
    try {
      const res = await getEligibleStudents({
        session_id: s.id,
        duration_minutes: effectiveDuration,
      });
      setEligibleStudents(res.data || []);
    } catch (err) {
      notification.error({
        message: "Failed to load students",
        description: err?.response?.data?.detail || "Could not retrieve eligible students for this course.",
      });
    } finally {
      setLoadingEligible(false);
    }
  };

  const handleSelectStudent = (studentId) => {
    setSelectedStudentId(studentId);
    const stud = eligibleStudents.find((s) => s.id === studentId);
    if (stud) {
      const defaultFromDuration = Math.round((addParticipantDuration || 60) * 0.5);
      const charge = stud.is_one_to_one
        ? (stud.default_charge !== undefined && stud.default_charge !== null ? stud.default_charge : defaultFromDuration)
        : 0;
      setCreditsToCharge(charge);
    }
  };

  const selectedStudentObj = eligibleStudents.find((s) => s.id === selectedStudentId);

  const handleConfirmAddParticipant = async () => {
    const s = addParticipantSession || activeSession || sessionToEdit;
    if (!s || !s.id || !selectedStudentId) {
      message.error("Please select a student.");
      return;
    }
    setAddingParticipant(true);
    try {
      await addSessionParticipant(s.id, {
        student_id: selectedStudentId,
        credits: selectedStudentObj?.is_one_to_one ? creditsToCharge : 0,
      });
      notification.success({
        message: "Participant Added",
        description: `Successfully added ${selectedStudentObj?.name} to this session.`,
      });
      setAddParticipantModalVisible(false);
      // Synchronize both activeSession and sessionToEdit
      const res = await getSessionDetail(s.id);
      if (activeSession && activeSession.id === s.id) {
        setActiveSession(res.data);
      }
      if (sessionToEdit && sessionToEdit.id === s.id) {
        setSessionToEdit(res.data);
      }
      fetchSessions(pagination.current);
    } catch (err) {
      notification.error({
        message: "Failed to Add Participant",
        description: err?.response?.data?.detail || "Could not add student to session.",
      });
    } finally {
      setAddingParticipant(false);
    }
  };

  const handleRemoveParticipant = async (studentId, target = null) => {
    const s = target || activeSession || sessionToEdit;
    if (!s) return;
    try {
      await removeSessionParticipant(s.id, studentId);
      message.success("Participant removed. Any charged credits were automatically refunded.");
      const res = await getSessionDetail(s.id);
      if (activeSession && activeSession.id === s.id) {
        setActiveSession(res.data);
      }
      if (sessionToEdit && sessionToEdit.id === s.id) {
        setSessionToEdit(res.data);
      }
      fetchSessions(pagination.current);
    } catch (err) {
      notification.error({
        message: "Removal Failed",
        description: err?.response?.data?.detail || "Could not remove participant.",
      });
    }
  };

  const handleResetFilters = handleReset;

  const handleCancelClick = (record, defaultScope = "THIS", lockScope = false) => {
    setSessionToCancel(record);
    setCancelReason("");
    setCancelScope(defaultScope);
    setCancelScopeLocked(lockScope);
    setCancelModalVisible(true);
  };

  const handleConfirmCancel = async () => {
    if (!sessionToCancel) return;
    setCancelling(true);
    try {
      const payload = { reason: cancelReason };
      if (seriesMap[sessionToCancel.id] && cancelScope === "THIS_AND_FUTURE") {
        payload.scope = "THIS_AND_FUTURE";
      }
      await cancelSession(sessionToCancel.id, payload);
      message.success("Session cancelled. All charged participants were refunded.");
      setCancelModalVisible(false);
      const cancelledId = sessionToCancel.id;
      setSessionToCancel(null);
      fetchSessions(pagination.current);
      if (viewMode === "VIEW" && activeSession?.id === cancelledId) {
        const res = await getSessionDetail(cancelledId);
        setActiveSession(res.data);
      }
    } catch (err) {
      notification.error({
        message: "Cancellation Failed",
        description: err?.response?.data?.detail || "Could not cancel this session.",
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenAdjustMinutes = async (record) => {
    if (!record || record.status !== "COMPLETED") {
      message.error("Minutes can only be adjusted for completed sessions.");
      return;
    }
    setSessionToAdjust(record);
    setAddOnMinutes(null);
    setAdjustReason("");
    setAdjustModalVisible(true);
    setLoadingHistory(true);
    try {
      const histRes = await getSessionMinutesHistory(record.id);
      setAdjustHistory(histRes.data || []);
    } catch (e) {
      setAdjustHistory(record.minutes_adjustments || []);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleConfirmAdjustMinutes = async () => {
    if (!sessionToAdjust) return;
    if (addOnMinutes === null || addOnMinutes === undefined || isNaN(addOnMinutes)) {
      message.error("Please enter add-on minutes (e.g. 8 to add 8 mins).");
      return;
    }
    if (!adjustReason || !adjustReason.trim()) {
      message.error("Adjustment reason is mandatory.");
      return;
    }
    setAdjustingMinutes(true);
    try {
      await adjustSessionMinutes(sessionToAdjust.id, {
        add_on_minutes: addOnMinutes,
        reason: adjustReason.trim(),
      });
      message.success("Add-on minutes applied successfully and faculty payout updated.");
      setAdjustModalVisible(false);
      fetchSessions(pagination.current);
      if (viewMode === "VIEW" && activeSession?.id === sessionToAdjust.id) {
        const detailRes = await getSessionDetail(sessionToAdjust.id);
        setActiveSession(detailRes.data);
      }
    } catch (err) {
      notification.error({
        message: "Adjustment Failed",
        description: err?.response?.data?.error || err?.response?.data?.detail || "Could not apply add-on minutes.",
      });
    } finally {
      setAdjustingMinutes(false);
    }
  };

  const handleOpenEdit = async (record, defaultScope = "THIS", lockScope = false) => {
    setSessionToEdit(record);
    setEditScope(defaultScope);
    setEditScopeLocked(lockScope);
    const start = dayjs(record.start_at);
    setEditDate(start);
    setEditStartAt(start);
    setEditTime(start.format("HH:mm"));
    const diff =
      record.duration_minutes ||
      (record.end_at ? dayjs(record.end_at).diff(start, "minute") : 60);
    setEditDuration(diff > 0 ? diff : 60);
    setEditFacultyId(record.faculty_id || record.faculty?.id || null);
    setEditMode(record.mode || "ONLINE");
    setEditLocation(record.location || "");
    setEditTitle(record.title || "");
    setEditTopicId(record.topic_id || null);
    setEditSubtopicId(record.subtopic_id || null);
    setEditTopicsList([]);
    setCreditAdjustmentMode("apply");
    setCustomCreditAdjustments({});
    setEditModalVisible(true);

    if (record.course_subject_id) {
      setLoadingEditTopics(true);
      getCourseSubjectTopics(record.course_subject_id)
        .then((res) => setEditTopicsList(Array.isArray(res.data) ? res.data : []))
        .catch(() => setEditTopicsList([]))
        .finally(() => setLoadingEditTopics(false));
    }

    try {
      const detailRes = await getSessionDetail(record.id);
      if (detailRes.data) {
        setSessionToEdit(detailRes.data);
        setEditTitle(detailRes.data.title || "");
        setEditTopicId(detailRes.data.topic_id || null);
        setEditSubtopicId(detailRes.data.subtopic_id || null);
      }
    } catch (e) {
      console.error("Could not fetch session details for edit", e);
    }

    if (availableFaculties.length === 0) {
      setLoadingFaculties(true);
      try {
        const opts = await getBookableOptions();
        const facs = opts.data?.faculties || [];
        setAvailableFaculties(facs);
      } catch (err) {
        console.error("Could not load faculties", err);
      } finally {
        setLoadingFaculties(false);
      }
    }
  };

  const handleConfirmEdit = async () => {
    if (!editTitle || !editTitle.trim()) {
      message.error("Session name is required.");
      return;
    }
    if (!sessionToEdit || !editDate || !editStartAt) {
      message.error("Please pick a valid start date and available time slot.");
      return;
    }
    const combinedStart = dayjs.isDayjs(editStartAt)
      ? editStartAt
      : (() => {
        const [h, m] = (editTime || "10:00").split(":").map((v) => parseInt(v, 10));
        return editDate.hour(h).minute(m).second(0);
      })();

    if (combinedStart.isBefore(dayjs())) {
      message.error("Session start time must be in the future.");
      return;
    }

    setEditingSession(true);
    try {
      const payload = {
        start_at: combinedStart.toISOString(),
        duration_minutes: editDuration,
        mode: editMode,
        location: editLocation || "",
        faculty_id: editFacultyId,
        title: editTitle.trim(),
        topic_id: editTopicId || null,
        subtopic_id: editSubtopicId || null,
      };

      const origDuration =
        sessionToEdit.duration_minutes ||
        (sessionToEdit.end_at
          ? dayjs(sessionToEdit.end_at).diff(dayjs(sessionToEdit.start_at), "minute")
          : 60);

      if (editDuration !== origDuration) {
        payload.credit_adjustment_mode = creditAdjustmentMode;
        if (creditAdjustmentMode === "custom") {
          payload.custom_credit_adjustments = customCreditAdjustments;
        }
      }
      if (seriesMap[sessionToEdit.id] && editScope === "THIS_AND_FUTURE") {
        payload.scope = "THIS_AND_FUTURE";
      }

      await rescheduleSession(sessionToEdit.id, payload);
      message.success("Session updated successfully! Credit ledger and participants updated.");
      setEditModalVisible(false);
      setSessionToEdit(null);
      fetchSessions(pagination.current);
      if (viewMode === "VIEW" && activeSession?.id === sessionToEdit.id) {
        const res = await getSessionDetail(sessionToEdit.id);
        setActiveSession(res.data);
      }
    } catch (err) {
      const detail =
        err?.response?.data?.detail ||
        err?.response?.data?.error ||
        err?.response?.data?.error_code ||
        "Failed to update session.";
      notification.error({
        message: "Update Failed",
        description: typeof detail === "object" ? JSON.stringify(detail) : detail,
      });
    } finally {
      setEditingSession(false);
    }
  };

  const {
    typeFilters,
    participantFilters,
    facultyFilters,
    modeFilters,
    statusFilters,
  } = useMemo(() => buildSessionColumnFilters(sessions), [sessions]);

  const columns = [
    {
      title: "Type",
      dataIndex: "session_type",
      key: "session_type",
      filters: typeFilters,
      filterSearch: true,
      onFilter: (value, record) => record.session_type === value,
      sorter: (a, b) => (a.session_type || "").localeCompare(b.session_type || ""),
      render: (type) => (
        <span className="font-medium text-gray-800 whitespace-nowrap">
          {type === "GROUP" ? "Group" : "1 on 1"}
        </span>
      ),
    },
    {
      title: "Session Name",
      key: "title",
      sorter: (a, b) => (a.title || "").localeCompare(b.title || ""),
      render: (_, r) => (
        <div className="max-w-[140px]">
          <div className="font-semibold text-xs text-gray-900 truncate" title={r.title || ""}>
            {r.title || "—"}
          </div>
          {(r.topic_name || r.subtopic_name) && (
            <div
              className="text-[10px] font-semibold text-gray-800 truncate"
              title={`${r.topic_name || ""}${r.subtopic_name ? ` / ${r.subtopic_name}` : ""}`}
            >
              {r.topic_name}
              {r.subtopic_name ? ` / ${r.subtopic_name}` : ""}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "Course & Subject",
      key: "course_subject",
      sorter: (a, b) => (a.course_name || "").localeCompare(b.course_name || ""),
      render: (_, r) => (
        <div className="max-w-[130px] text-xs font-medium text-gray-800 leading-snug">
          <span>{r.course_name}</span>
          {r.subject_name && (
            <>
              <span className="mx-1">-</span>
              <span>{r.subject_name}</span>
            </>
          )}
        </div>
      ),
    },
    {
      title: "Participants",
      key: "participants",
      filters: participantFilters,
      filterSearch: true,
      onFilter: (value, record) =>
        (record.participants || []).some((p) => (p.student_name || p.student_email || "") === value),
      sorter: (a, b) => {
        const nameA = a.session_type === "GROUP" ? `${a.participant_count || 0}` : (a.participants?.[0]?.student_name || "");
        const nameB = b.session_type === "GROUP" ? `${b.participant_count || 0}` : (b.participants?.[0]?.student_name || "");
        return nameA.localeCompare(nameB);
      },
      render: (_, r) => {
        if (r.session_type === "GROUP") {
          return (
            <div className="flex items-center">
              <Tag color="cyan" className="rounded-md font-medium text-[11px] m-0">
                <TeamOutlined /> {r.participant_count || 0} student(s)
              </Tag>
              {/* <Button
                size="small"
                type="link"
                onClick={() => handleOpenDrawer(r)}
                className="text-xs p-0 text-[#f59403] font-medium"
              >
                Manage
              </Button> */}
            </div>
          );
        }
        const participant = r.participants?.[0];
        if (!participant) return <span className="text-gray-400 text-xs">—</span>;
        return (
          <div className="font-medium text-xs text-gray-800 flex items-center gap-1 max-w-[125px]" title={participant.student_name}>
            <UserOutlined className="text-gray-400 shrink-0" />
            <span className="truncate">{participant.student_name}</span>
          </div>
        );
      },
    },
    {
      title: "Faculty",
      key: "faculty",
      filters: facultyFilters,
      filterSearch: true,
      onFilter: (value, record) => (record.faculty_name || "") === value,
      sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
      render: (_, r) => (
        <div className="font-medium text-xs text-gray-800 max-w-[115px] truncate" title={r.faculty_name}>
          {r.faculty_name}
        </div>
      ),
    },
    {
      title: "Schedule & Duration",
      key: "schedule",
      sorter: (a, b) => dayjs(a.start_at).unix() - dayjs(b.start_at).unix(),
      render: (_, r) => {
        const schedMin = r.scheduled_minutes || (r.end_at ? dayjs(r.end_at).diff(dayjs(r.start_at), "minute") : 60);
        const compMin = r.completed_minutes !== null && r.completed_minutes !== undefined ? r.completed_minutes : schedMin;
        const isAdjusted = r.is_duration_adjusted || (r.completed_minutes !== null && r.completed_minutes !== undefined && r.completed_minutes !== schedMin);
        const isZoom = Boolean(r.zoom_reconciled);
        const actualZoom = r.actual_duration_minutes;
        return (
          <div className="whitespace-nowrap">
            <div className="text-xs font-medium text-gray-700">
              {dayjs(r.start_at).format("DD MMM YYYY, hh:mm A")}
            </div>
            <div className="flex items-center gap-1 mt-0.5">
              <span className="text-xs font-medium text-gray-700">
                to {dayjs(r.end_at).format("hh:mm A")}
              </span>
              <span className="text-gray-300">•</span>
              <span className="text-[11px] font-semibold text-gray-700">
                {compMin}m
              </span>
              {isZoom ? (
                <Tooltip title={`Scheduled: ${schedMin}m | Actual Time: ${actualZoom ?? compMin}m`}>
                  <Tag color="cyan" className="text-[10px] py-0 px-1 font-semibold rounded cursor-pointer m-0">
                    Actual Time
                  </Tag>
                </Tooltip>
              ) : isAdjusted ? (
                <Tooltip title={`Scheduled: ${schedMin}m | Actual Completed: ${compMin}m`}>
                  <Tag color="orange" className="text-[10px] py-0 px-1 font-semibold rounded cursor-pointer m-0">
                    Adjusted
                  </Tag>
                </Tooltip>
              ) : null}
            </div>
          </div>
        );
      },
    },
    {
      title: "Mode",
      key: "mode",
      filters: modeFilters,
      filterSearch: true,
      onFilter: (value, record) => record.mode === value,
      sorter: (a, b) => (a.mode || "").localeCompare(b.mode || ""),
      render: (_, r) => (
        <div className="whitespace-nowrap text-xs">
          <div className="flex items-center gap-1 font-medium text-gray-800">
            {r.mode === "ONLINE" ? (
              <VideoCameraOutlined className="text-blue-500" />
            ) : (
              <EnvironmentOutlined className="text-amber-500" />
            )}
            <span>{r.mode === "ONLINE" ? "Online" : "Offline"}</span>
          </div>
          {r.mode === "OFFLINE" && r.location && (
            <div className="text-[11px] text-gray-500 mt-0.5 max-w-[110px] truncate" title={r.location}>{r.location}</div>
          )}
        </div>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      filters: statusFilters,
      filterSearch: true,
      onFilter: (value, record) => record.status === value,
      sorter: (a, b) => (a.status || "").localeCompare(b.status || ""),
      render: (st, r) => {
        let color = "default";
        if (st === "SCHEDULED") color = "processing";
        if (st === "COMPLETED") color = "success";
        if (st === "CANCELLED") color = "error";
        if (st === "MISSED") color = "warning";
        const isLeave = r.cancel_reason && /faculty leave/i.test(r.cancel_reason);
        const isHoliday = r.cancel_reason && /holiday/i.test(r.cancel_reason);
        return (
          <div className="max-w-[140px]">
            <Tag color={color} className="rounded-sm uppercase font-semibold text-[11px] m-0">{st}</Tag>
            {seriesMap[r.id] && (
              <div className="mt-1">
                <Tag
                  color="purple"
                  icon={<SyncOutlined />}
                  className="cursor-pointer rounded-sm text-[10px] font-medium m-0"
                  onClick={() => setSeriesModalId(seriesMap[r.id].series_id)}
                >
                  Recurring {seriesMap[r.id].sequence} of {seriesMap[r.id].total}
                </Tag>
              </div>
            )}
            {st === "CANCELLED" && r.cancel_reason && (
              <div className="mt-1">
                {isLeave ? (
                  <Tag color="orange" className="rounded-sm text-[10px] font-medium border-amber-200 m-0">
                    Faculty Leave
                  </Tag>
                ) : isHoliday ? (
                  <Tag color="purple" className="rounded-sm text-[10px] font-medium border-purple-200 m-0">
                    {r.cancel_reason}
                  </Tag>
                ) : (
                  <div className="text-[11px] text-gray-700 mt-0.5 truncate max-w-[135px]" title={r.cancel_reason}>
                    {r.cancel_reason}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "action",
      align: "center",
      width: 105,
      render: (_, r) => {
        const isScheduled = r.status === "SCHEDULED";
        const isScheduledFuture = isScheduled && dayjs(r.start_at).isAfter(dayjs());
        const isOffline = r.session_mode === "OFFLINE" || r.mode === "OFFLINE";
        return (
          <div className="flex items-center justify-center gap-1 whitespace-nowrap">
            <Tooltip title="View Details">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => handleOpenDrawer(r)}
                className="rounded-sm text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
              />
            </Tooltip>
            {isOffline && (r.status === "SCHEDULED" || r.status === "LIVE") &&
              dayjs().diff(dayjs(r.start_at), "second") >= 0 &&
              dayjs().diff(dayjs(r.end_at), "second") <= 0 && (
                <Tooltip title="End Session (Mark Completed)">
                  <Button
                    danger
                    size="small"
                    icon={<PoweroffOutlined />}
                    loading={endingSessionId === r.id}
                    onClick={() => handleInitiateEndSession(r)}
                    className="rounded-sm text-rose-600 hover:text-rose-700 hover:border-rose-400 bg-rose-50/50"
                  />
                </Tooltip>
              )}
            {r.status === "COMPLETED" && (
              <Tooltip title="Adjust Completed Minutes">
                <Button
                  size="small"
                  icon={<ClockCircleOutlined />}
                  onClick={() => handleOpenAdjustMinutes(r)}
                  className="rounded-sm text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
                />
              </Tooltip>
            )}
            {isScheduledFuture && (
              <Tooltip title="Edit Session">
                <Button
                  size="small"
                  icon={<EditOutlined />}
                  onClick={() => handleOpenEdit(r)}
                  className="rounded-sm text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
                />
              </Tooltip>
            )}
            {isScheduledFuture && (
              <Tooltip title="Cancel Session">
                <Button
                  danger
                  size="small"
                  icon={<CloseCircleOutlined />}
                  onClick={() => handleCancelClick(r)}
                  className="rounded-sm"
                />
              </Tooltip>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {viewMode === "LIST" ? (
        /* ================= ALL SESSIONS LIST VIEW ================= */
        <div className="space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                <CalendarOutlined className="text-[#F59403]" /> Tutoring Sessions
              </h1>
              <p className="text-sm text-gray-500">
                Monitor, inspect, and manage 1 on 1 and group tutoring sessions across the platform.
              </p>
            </div>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setScheduleModalVisible(true)}
              className="bg-[#f59403] hover:bg-[#e08500] text-white rounded-xl h-10 px-5 font-medium shadow-sm transition border-none"
            >
              Session Schedule
            </Button>
          </div>

          <SessionFilterBar
            activeTab={mainTab}
            role="ADMIN"
            monthValue={monthValue}
            onMonthChange={setMonthValue}
            facultyId={facultyId}
            onFacultyChange={setFacultyId}
            studentId={studentId}
            onStudentChange={setStudentId}
            search={search}
            onSearchChange={setSearch}
            sessionType={sessionTypeFilter}
            onSessionTypeChange={setSessionTypeFilter}
            status={statusFilter}
            onStatusChange={setStatusFilter}
            startDate={startDate}
            onStartDateChange={setStartDate}
            endDate={endDate}
            onEndDateChange={setEndDate}
            courseId={courseId}
            onCourseChange={handleCourseChange}
            courseSubjectId={courseSubjectId}
            onCourseSubjectChange={handleCourseSubjectChange}
            topicId={topicId}
            onTopicChange={handleTopicChange}
            subtopicId={subtopicId}
            onSubtopicChange={setSubtopicId}
            onExport={handleExportAnalytics}
            exporting={exporting}
            filterOptions={filterOptions}
            onReset={handleReset}
          />

          <Card className="rounded-lg shadow-sm border border-gray-100 p-0 overflow-hidden">
            <Tabs
              activeKey={mainTab}
              onChange={setMainTab}
              size="middle"
              className="px-4 py-2 [&_.ant-tabs-tab]:!pt-0"
              items={[
                {
                  key: "overview",
                  label: <span className="font-semibold px-1">Overview</span>,
                  children: (
                    <SessionOverviewTab
                      role="ADMIN"
                      monthValue={monthValue}
                      facultyId={facultyId}
                      studentId={studentId}
                      onFilterOptionsLoaded={setFilterOptions}
                    />
                  ),
                },
                {
                  key: "sessions",
                  label: <span className="font-semibold px-1">Sessions</span>,
                  children: (
                    <div className="space-y-4 min-w-0">
                      {/* Sessions Table (All / Single / Recurring Groups) */}
                      {(() => {
                        const sortedSessions = sortSessionsTodayUpcomingFirst(sessions);
                        const allSessions = sortedSessions;
                        const singleSessions = sortedSessions.filter((s) => !seriesMap[s.id]);
                        const recurringSessions = sortedSessions.filter((s) => Boolean(seriesMap[s.id]));
                        const recurringGroupCount = new Set(recurringSessions.map((s) => seriesMap[s.id]?.series_id)).size;

                        const allCount = tabCounts?.all ?? pagination.total ?? allSessions.length;
                        const singleCount = tabCounts?.single ?? singleSessions.length;
                        const recurringCount = tabCounts?.recurring ?? recurringGroupCount;

                        const tablePagination = {
                          current: pagination.current || 1,
                          total: pagination.total,
                          pageSize: pagination.pageSize,
                          showSizeChanger: false,
                          position: ["bottomRight"],
                          onChange: (p) => fetchSessions(p),
                          showTotal: (total, range) => {
                            let inputValue = "";
                            const maxPages = Math.ceil(total / pagination.pageSize) || 1;

                            const handleGoToPage = () => {
                              const page = Number(inputValue);
                              if (page >= 1 && page <= maxPages) {
                                fetchSessions(page);
                              }
                            };

                            return (
                              <div className="flex items-center gap-2">
                                <span>
                                  Showing {range[0]}–{range[1]} of {total}
                                </span>
                                <span>| Go to page:</span>
                                <Input
                                  type="number"
                                  min={1}
                                  max={maxPages}
                                  size="small"
                                  style={{ width: 70 }}
                                  onChange={(e) => (inputValue = e.target.value)}
                                  onPressEnter={handleGoToPage}
                                />
                                <Button type="primary" size="small" onClick={handleGoToPage}>
                                  Go
                                </Button>
                              </div>
                            );
                          },
                        };

                        return (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
                                <button
                                  type="button"
                                  onClick={() => setSessionListView("ALL")}
                                  className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${sessionListView === "ALL"
                                    ? "bg-[#f59403] text-white shadow-sm"
                                    : "text-gray-600 hover:text-gray-900"
                                    }`}
                                >
                                  All Sessions ({allCount})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSessionListView("SINGLE")}
                                  className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${sessionListView === "SINGLE"
                                    ? "bg-[#f59403] text-white shadow-sm"
                                    : "text-gray-600 hover:text-gray-900"
                                    }`}
                                >
                                  Single Sessions ({singleCount})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setSessionListView("RECURRING")}
                                  className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${sessionListView === "RECURRING"
                                    ? "bg-[#f59403] text-white shadow-sm"
                                    : "text-gray-600 hover:text-gray-900"
                                    }`}
                                >
                                  Recurring Sessions ({recurringCount})
                                </button>
                              </div>

                              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-sm bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900 shadow-xs">
                                <span className="w-3.5 h-3.5 rounded-sm bg-amber-200 border border-amber-500 inline-block" />
                                <span>Today</span>
                              </div>
                            </div>

                            {sessionListView === "RECURRING" ? (
                              <RecurringSessionsGroupTable
                                sessions={recurringSessions}
                                seriesMap={seriesMap}
                                loading={loading}
                                role="admin"
                                pagination={tablePagination}
                                onViewSession={handleOpenSessionView}
                                onEditSession={handleOpenEdit}
                                onCancelSession={handleCancelClick}
                                onViewSeries={(sid) => setSeriesModalId(sid)}
                              />
                            ) : (
                              <Table
                                dataSource={sortedSessions}
                                columns={columns}
                                rowKey="id"
                                loading={loading}
                                size="small"
                                rowClassName={getSessionRowClassName}
                                className={`tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!px-1.5 [&_.ant-table-thead>tr>th]:!py-1.5 [&_.ant-table-thead>tr>th]:!px-1.5 [&_.ant-table]:!text-xs${SESSION_TABLE_ROW_CLASS_OVERRIDES}`}
                                pagination={tablePagination}
                                locale={{
                                  emptyText: (
                                    <Empty
                                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                                      description="No sessions found matching criteria."
                                    />
                                  ),
                                }}
                              />
                            )}
                          </>
                        );
                      })()}
                    </div>
                  ),
                },
                {
                  key: "analytics",
                  label: <span className="font-semibold px-1">Analytics</span>,
                  children: (
                    <SessionReportsTab
                      role="ADMIN"
                      monthValue={monthValue}
                      search={debouncedSearch}
                      reportType={reportType}
                      onReportTypeChange={setReportType}
                    />
                  ),
                },
              ]}
            />
          </Card>
        </div>
      ) : (
        /* ================= DEDICATED FULL SESSION VIEW PAGE ================= */
        <div className="space-y-3">
          {/* Header with Back button like Credits module */}
          <div className="flex items-center gap-2 mb-4 justify-between">
            <div className="text-xl font-bold text-gray-800 flex items-center gap-2">
              <CalendarOutlined className="text-[#F59403]" /> Tutoring Session Details
            </div>
            <div
              onClick={backToSessionsList}
              className="cursor-pointer bg-white px-3 py-1.5 rounded-lg shadow-sm border border-gray-200 hover:bg-gray-50 transition-colors flex items-center text-sm font-medium text-gray-700"
            >
              <ArrowLeftOutlined className="text-gray-600 text-sm me-2" />
              Back
            </div>
          </div>

          {sessionLoading && !activeSession ? (
            <div className="py-20 flex justify-center items-center">
              <Spin size="large" tip="Loading session details..." />
            </div>
          ) : activeSession ? (
            <>
              {/* Modern, Compact Session Overview Hero Card */}
              <div className="bg-white rounded-lg border border-gray-100 p-5 shadow-xs space-y-4">
                {/* Header Row: Title, Badges & Actions */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-gray-100">
                  <div className="flex items-center gap-3 flex-wrap">
                    <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200/70 flex items-center justify-center text-xl font-bold text-[#F59403] shrink-0 shadow-2xs">
                      {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE" ? (
                        <VideoCameraOutlined />
                      ) : (
                        <EnvironmentOutlined />
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h2 className="text-lg sm:text-xl font-bold text-gray-800 m-0">
                          {activeSession.title || activeSession.course_name || "Tutoring Session"}
                        </h2>
                        <Tag
                          color={
                            activeSession.status === "COMPLETED"
                              ? "success"
                              : activeSession.status === "LIVE"
                                ? "processing"
                                : activeSession.status === "CANCELLED"
                                  ? "error"
                                  : activeSession.status === "MISSED"
                                    ? "default"
                                    : "warning"
                          }
                          className="rounded-lg font-semibold text-xs sm:text-[13px] px-3 py-1 m-0 capitalize"
                        >
                          {activeSession.status_display || activeSession.status}
                        </Tag>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
                        <span>
                          {activeSession.course_name}
                          {activeSession.subject_name ? ` — ${activeSession.subject_name}` : ""}
                        </span>
                        {activeSession.topic_name && (
                          <Tag className="rounded-md text-[11px] font-semibold bg-amber-50 border-amber-200 text-amber-800 m-0">
                            Topic: {activeSession.topic_name}
                            {activeSession.subtopic_name ? ` / ${activeSession.subtopic_name}` : ""}
                          </Tag>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions on Top Right */}
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {/* End Session Button (Offline Sessions Only - visible during scheduled session duration) */}
                    {(activeSession.session_mode === "OFFLINE" || activeSession.mode === "OFFLINE") &&
                      (activeSession.status === "SCHEDULED" || activeSession.status === "LIVE") &&
                      dayjs().diff(dayjs(activeSession.start_at), "second") >= 0 &&
                      dayjs().diff(dayjs(activeSession.end_at), "second") <= 0 && (
                        <Button
                          danger
                          icon={<PoweroffOutlined />}
                          loading={endingSessionId === activeSession.id}
                          onClick={() => handleInitiateEndSession(activeSession)}
                          className="rounded-xl h-9 px-3.5 text-xs font-semibold border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100 hover:border-rose-400"
                        >
                          End Session
                        </Button>
                      )}

                    {/* Edit Session Button */}
                    {activeSession.status === "SCHEDULED" && dayjs(activeSession.start_at).isAfter(dayjs()) && (
                      <Button
                        icon={<EditOutlined />}
                        onClick={() => handleOpenEdit(activeSession)}
                        className="rounded-xl h-9 px-3.5 text-xs font-medium border-gray-300 text-gray-700 hover:text-[#F59403] hover:border-[#F59403]"
                      >
                        Edit
                      </Button>
                    )}

                    {/* Adjust Minutes Button (Admin) - Only for Completed sessions */}
                    {activeSession.status === "COMPLETED" && (
                      <Button
                        icon={<ClockCircleOutlined />}
                        onClick={() => handleOpenAdjustMinutes(activeSession)}
                        className="rounded-xl h-9 px-3.5 text-xs font-semibold border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100 hover:border-amber-400"
                      >
                        Adjust Minutes
                      </Button>
                    )}


                    {/* Cancel Button */}
                    {activeSession.status === "SCHEDULED" && dayjs(activeSession.start_at).isAfter(dayjs()) && (
                      <Button
                        danger
                        icon={<CloseCircleOutlined />}
                        onClick={() => handleCancelClick(activeSession)}
                        className="rounded-xl h-9 px-3.5 text-xs font-medium"
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                </div>

                {/* Compact Info Strip: 4 neat columns in less vertical space */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Tile 1: Session Type */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 text-sm">
                      <CheckCircleOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">Session Type</div>
                      <div className="text-xs font-bold text-gray-900 truncate">
                        {(activeSession.session_type_display && activeSession.session_type_display.replace(/1:1/g, "1 on 1")) ||
                          (activeSession.session_type === "GROUP" ? "Group Session" : "1 on 1 Session")}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate mt-0.5 font-medium">
                        {activeSession.completed_minutes !== null && activeSession.completed_minutes !== undefined
                          ? `${activeSession.completed_minutes}m`
                          : `${activeSession.scheduled_minutes || activeSession.duration_minutes || 60}m`}
                      </div>
                    </div>
                  </div>

                  {/* Tile 2: Date & Time */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                      <CalendarOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">Date & Time</div>
                      <div className="text-xs font-bold text-gray-900 truncate">
                        {dayjs(activeSession.start_at).format("DD MMM YYYY")}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate flex items-center gap-1 flex-wrap mt-0.5">
                        <span>{dayjs(activeSession.start_at).format("hh:mm A")} – {dayjs(activeSession.end_at).format("hh:mm A")}</span>
                        {activeSession.zoom_reconciled ? (
                          <Tag color="cyan" className="text-[10px] py-0 px-1 font-semibold rounded m-0">
                            Actual Time ({activeSession.actual_duration_minutes ?? activeSession.completed_minutes}m)
                          </Tag>
                        ) : activeSession.is_duration_adjusted ? (
                          <Tag color="orange" className="text-[10px] py-0 px-1 font-semibold rounded m-0">
                            Adjusted
                          </Tag>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Tile 3: Mode */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 text-sm">
                      {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE" ? (
                        <VideoCameraOutlined />
                      ) : (
                        <EnvironmentOutlined />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">Classroom Mode</div>
                      <div className="text-xs font-bold text-gray-900 truncate">
                        {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE"
                          ? "Online Class"
                          : "In-Person"}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE"
                          ? "Zoom Meeting"
                          : activeSession.location || "On-campus"}
                      </div>
                    </div>
                  </div>

                  {/* Tile 4: Faculty */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 text-sm">
                      <UserOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">Faculty</div>
                      <div className="text-xs font-bold text-gray-900 truncate">
                        {activeSession.faculty_name || "Unassigned"}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {activeSession.faculty_email || "Assigned Faculty"}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Cancellation Alert Banner */}
              {activeSession.status === "CANCELLED" && activeSession.cancel_reason && (() => {
                const isLeave = /faculty leave/i.test(activeSession.cancel_reason);
                const isHoliday = /holiday/i.test(activeSession.cancel_reason);

                if (isLeave) {
                  return (
                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1 shadow-sm">
                      <div className="font-semibold flex items-center gap-1.5 text-amber-800 text-sm">
                        <InfoCircleOutlined className="text-amber-600" />
                        Cancelled due to Faculty Leave
                      </div>
                      <p className="text-amber-700 m-0">
                        This session was automatically cancelled because the assigned faculty is on leave.
                      </p>
                    </div>
                  );
                }

                if (isHoliday) {
                  const holidayName = activeSession.cancel_reason.replace(/^Institute Holiday\s*[:-]?\s*/i, "").trim();
                  return (
                    <div className="p-4 bg-blue-50 border border-blue-200 rounded-2xl text-xs text-blue-900 space-y-1 shadow-sm">
                      <div className="font-semibold flex items-center gap-1.5 text-blue-800 text-sm">
                        <InfoCircleOutlined className="text-blue-600" />
                        Cancelled due to Institute Holiday{holidayName ? `: ${holidayName}` : ""}
                      </div>
                      <p className="text-blue-700 m-0">
                        This session was automatically cancelled due to an institute holiday.
                      </p>
                    </div>
                  );
                }

                return (
                  <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 space-y-1 shadow-sm">
                    <span className="font-semibold text-sm">Cancellation Reason:</span> {activeSession.cancel_reason}
                  </div>
                );
              })()}

              {/* Live Class Panel - Full Width with high visibility */}
              <LiveClassPanel
                session={activeSession}
                role="admin"
                onSessionUpdated={async () => {
                  fetchSessions(pagination.current);
                  try {
                    const res = await getSessionDetail(activeSession.id);
                    setActiveSession(res.data);
                  } catch (_) { }
                }}
              />

              {/* Participants & Ledger Section */}
              {activeSession.session_type === "GROUP" ? (
                <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                        <TeamOutlined className="text-[#F59403]" /> Enrolled Participants ({activeSession.participants?.length || 0})
                      </h3>
                      <p className="text-xs text-gray-500">Students participating in this group session</p>
                    </div>
                    {activeSession.status === "SCHEDULED" && dayjs(activeSession.start_at).isAfter(dayjs()) && (
                      <Button
                        type="primary"
                        icon={<PlusOutlined />}
                        onClick={() => handleOpenAddParticipant(activeSession)}
                        className="bg-[#f59403] hover:bg-[#e08500] text-white rounded-xl text-xs border-none font-medium shadow-sm h-9 px-4"
                      >
                        Add Participant
                      </Button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeSession.participants && activeSession.participants.length > 0 ? (
                      activeSession.participants.map((p) => (
                        <div
                          key={p.id}
                          className="p-4 border border-gray-100 rounded-xl flex items-center justify-between hover:bg-gray-50 transition bg-gray-50/40"
                        >
                          <div>
                            <div className="font-semibold text-gray-800 text-sm">{p.student_name}</div>
                            <div className="text-xs text-gray-400">{p.student_email}</div>
                            <div className="mt-2">
                              <Tag color={p.status === "BOOKED" ? "success" : "default"} className="text-xs rounded-md">
                                {p.status}
                              </Tag>
                              <SessionParticipantCredits participant={p} fallbackCharged={0} compact />
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              type="primary"
                              onClick={() => handleOpenStudentLedger(p.student_id)}
                              className="bg-[#f59403] hover:bg-[#e08500] text-white border-none rounded-xl font-medium h-9 text-xs"
                            >
                              View Student Ledger
                            </Button>
                            {p.status === "BOOKED" && activeSession.status === "SCHEDULED" && (
                              <Popconfirm
                                title="Remove Participant?"
                                description="If this student was charged credits, they will receive a full refund automatically."
                                onConfirm={() => handleRemoveParticipant(p.student_id)}
                                okText="Yes, Remove"
                                cancelText="No"
                                okButtonProps={{ danger: true }}
                              >
                                <Button danger size="small" icon={<DeleteOutlined />} className="rounded-lg text-xs">
                                  Remove
                                </Button>
                              </Popconfirm>
                            )}
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="col-span-full py-8 text-center">
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="No participants added to this group session yet."
                        />
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-4">
                  <div>
                    <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                      <UserOutlined className="text-purple-600" /> 1 on 1 Student Details
                    </h3>
                    <p className="text-xs text-gray-500">Enrolled student and credit consumption for this 1 on 1 session</p>
                  </div>
                  {activeSession.participants?.[0] ? (
                    <div className="p-4 border border-gray-100 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gray-50/50">
                      <div className="space-y-1">
                        <div className="font-semibold text-gray-900 text-sm">
                          {activeSession.participants[0].student_name}
                        </div>
                        <div className="text-xs text-gray-500">
                          {activeSession.participants[0].student_email}
                        </div>
                        <SessionParticipantCredits
                          participant={activeSession.participants[0]}
                          fallbackCharged={60}
                        />
                      </div>
                      <div>
                        <Button
                          type="primary"
                          onClick={() =>
                            handleOpenStudentLedger(
                              activeSession.participants[0].student_id
                            )
                          }
                          className="bg-[#f59403] hover:bg-[#e08500] text-white border-none rounded-xl font-medium h-9 text-xs"
                        >
                          View Student Ledger
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-gray-400">No student enrolled</span>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* Session Schedule Modal */}
      <SessionScheduleModal
        open={scheduleModalVisible}
        onCancel={() => setScheduleModalVisible(false)}
        onSuccess={() => fetchSessions(1)}
        role="admin"
      />

      {/* Add Participant Modal */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            <PlusOutlined className="text-[#F59403]" /> Add Participant to Group Session
          </div>
        }
        open={addParticipantModalVisible}
        onCancel={() => setAddParticipantModalVisible(false)}
        onOk={handleConfirmAddParticipant}
        confirmLoading={addingParticipant}
        okText="Add Student"
        okButtonProps={{ className: "bg-[#F59403] hover:bg-[#e08500] border-none text-white font-medium" }}
        destroyOnClose
        zIndex={1060}
        className="rounded-2xl"
      >
        <div className="space-y-4 py-2">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Select Enrolled Student
            </label>
            <Select
              placeholder="Search or pick an eligible student..."
              value={selectedStudentId}
              onChange={handleSelectStudent}
              loading={loadingEligible}
              showSearch
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              className="w-full"
              options={eligibleStudents.map((s) => {
                const isUnassigned = !s.is_one_to_one && !s.is_group;
                const badgeLabel = isUnassigned ? "Enrolled" : s.enrollment_type;
                return {
                  value: s.id,
                  disabled: s.is_booked,
                  label: `${s.name} (${s.email}) [${badgeLabel}]${s.is_booked ? " - Already Booked" : ""}`,
                };
              })}
            />
          </div>

          {selectedStudentObj && (
            <div className="p-3 bg-gray-50 rounded-xl space-y-2 text-xs">
              {!selectedStudentObj.is_one_to_one && !selectedStudentObj.is_group ? (
                <div className="space-y-2">
                  <Alert
                    type="warning"
                    showIcon
                    message="Student Not Assigned to Session Type"
                    description="This student has not yet been assigned to 1 on 1 or Group sessions."
                    className="rounded-xl text-xs"
                  />
                  <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-lg text-blue-900 text-xs leading-relaxed">
                    <span className="font-semibold text-blue-900">Note: </span>
                    Assign this student to 1 on 1 or Group sessions from the User module, or add them directly here. Adding this student will both assign them to the <strong>Group session type</strong> and enroll them in the current Group session.
                  </div>
                </div>
              ) : (
                <div className="flex justify-between items-center">
                  <span className="text-gray-500 font-medium">Enrollment Badge:</span>
                  <Tag color={selectedStudentObj.is_one_to_one ? "purple" : "blue"} className="font-semibold">
                    {selectedStudentObj.enrollment_type}
                  </Tag>
                </div>
              )}

              {selectedStudentObj.is_one_to_one && (
                <>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 font-medium">Current Credit Balance:</span>
                    <span className="font-bold text-gray-800">{selectedStudentObj.balance} credits</span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Credits to Charge (Default: {selectedStudentObj.default_charge}):
                    </label>
                    <InputNumber
                      min={0}
                      value={creditsToCharge}
                      onChange={(v) => setCreditsToCharge(v)}
                      className="w-full rounded-lg"
                    />
                  </div>

                  <div className="flex justify-between items-center pt-1 border-t border-gray-200">
                    <span className="text-gray-600 font-medium">Balance After Charge:</span>
                    <span className={`font-bold ${selectedStudentObj.balance - creditsToCharge < 0 ? "text-red-600" : "text-green-600"}`}>
                      {selectedStudentObj.balance - creditsToCharge} credits
                    </span>
                  </div>
                </>
              )}

              {selectedStudentObj.is_group && !selectedStudentObj.is_one_to_one && (
                <div className="text-[11px] text-gray-500 pt-1 border-t border-gray-200">
                  Group-only students attend group classes with <strong>0 credits charged</strong>.
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* Edit / Reschedule Modal for Admin */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            <EditOutlined className="text-[#F59403]" /> Edit Tutoring Session
          </div>
        }
        open={editModalVisible}
        onCancel={() => setEditModalVisible(false)}
        onOk={handleConfirmEdit}
        confirmLoading={editingSession}
        okText="Save Changes"
        okButtonProps={{ className: "bg-[#F59403] hover:bg-[#e08500] border-none text-white font-medium" }}
        destroyOnClose
        width={950}
        className="rounded-2xl"
      >
        {sessionToEdit && (() => {
          const origDuration =
            sessionToEdit.duration_minutes ||
            (sessionToEdit.end_at
              ? dayjs(sessionToEdit.end_at).diff(dayjs(sessionToEdit.start_at), "minute")
              : 60);
          const isGroup = sessionToEdit.session_type === "GROUP";
          const is1to1Session = sessionToEdit.session_type === "ONE_TO_ONE";
          const durationChanged = editDuration !== origDuration;
          const participants = sessionToEdit.participants || [];

          return (
            <div className="py-2">
              {seriesMap[sessionToEdit.id] && (
                <div className="mb-4 rounded-xl bg-purple-50 border border-purple-200 p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-purple-900">
                      {editScopeLocked
                        ? `Editing All Scheduled Sessions — ${sessionToEdit.title || `${sessionToEdit.course_name || ""}${sessionToEdit.subject_name ? ` - ${sessionToEdit.subject_name}` : ""}`}`
                        : `Recurring Session (${seriesMap[sessionToEdit.id].sequence} of ${seriesMap[sessionToEdit.id].total})`}
                    </div>
                    <div className="text-[11px] text-purple-700">
                      To change weekdays, frequency, or end date, cancel future occurrences and create a new recurring schedule.
                    </div>
                  </div>
                  {!editScopeLocked && (
                    <Radio.Group
                      value={editScope}
                      onChange={(e) => setEditScope(e.target.value)}
                      size="small"
                    >
                      <Radio value="THIS">This session only</Radio>
                      <Radio value="THIS_AND_FUTURE">This and future</Radio>
                    </Radio.Group>
                  )}
                </div>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left Column: Date & Time Slot Selector */}
                <div className="lg:col-span-6">
                  <SessionDateTimeSelector
                    selectedSlotDate={editDate}
                    setSelectedSlotDate={setEditDate}
                    selectedFacultyId={
                      editFacultyId ||
                      sessionToEdit.faculty_id ||
                      sessionToEdit.faculty?.id
                    }
                    startAt={editStartAt}
                    setStartAt={(newDt) => {
                      setEditStartAt(newDt);
                      if (newDt) {
                        setEditTime(newDt.format("HH:mm"));
                      }
                    }}
                    duration={editDuration}
                    courseSubjectId={
                      sessionToEdit.course_subject_id ||
                      sessionToEdit.course_subject?.id
                    }
                    sessionType={sessionToEdit.session_type}
                    excludeSessionId={sessionToEdit.id}
                    mode={editMode}
                    role="admin"
                    isAdmin={true}
                    studentIds={participants.map((p) => p.student_id || p.student?.id).filter(Boolean)}
                  />
                </div>

                {/* Right Column: Edit Details and Controls */}
                <div className="lg:col-span-6 space-y-3.5">
                  {/* Current Session Banner */}
                  <div className="p-3 bg-blue-50/70 border border-blue-100 rounded-xl text-xs text-blue-900 space-y-1">
                    <div className="flex justify-between items-center">
                      <span>
                        <strong>Course:</strong> {sessionToEdit.course_name} — {sessionToEdit.subject_name}
                      </span>
                      <Tag color={isGroup ? "blue" : "purple"}>
                        {sessionToEdit.session_type}
                      </Tag>
                    </div>
                    <div>
                      <strong>Current:</strong>{" "}
                      {dayjs(sessionToEdit.start_at).format("DD MMM YYYY, hh:mm A")} to{" "}
                      {dayjs(sessionToEdit.end_at).format("hh:mm A")} ({origDuration} mins) • {sessionToEdit.mode} • Faculty: {sessionToEdit.faculty_name}
                    </div>
                  </div>

                  {/* Selected New Slot Banner */}
                  {editStartAt ? (
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5 text-emerald-800">
                        <CheckCircleOutlined className="text-emerald-600" /> New Scheduled Time:
                      </div>
                      <div className="font-semibold text-gray-900">
                        {editStartAt.format("dddd, DD MMMM YYYY, hh:mm A")} –{" "}
                        {editStartAt.add(editDuration, "minute").format("hh:mm A")}{" "}
                        <span className="text-gray-500 font-normal">({editDuration} mins)</span>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                      Please select an available time slot on the left.
                    </div>
                  )}

                  {/* Duration and Faculty */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Duration <span className="text-red-500">*</span>
                      </label>
                      <Select
                        value={editDuration}
                        onChange={(d) => setEditDuration(d)}
                        className="w-full"
                        options={[
                          { label: "15 minutes", value: 15 },
                          { label: "30 minutes", value: 30 },
                          { label: "60 minutes (1 hour)", value: 60 },
                          { label: "90 minutes (1.5 hours)", value: 90 },
                          { label: "120 minutes (2 hours)", value: 120 },
                        ]}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Faculty Assigned <span className="text-red-500">*</span>
                      </label>
                      <Select
                        value={editFacultyId}
                        onChange={(f) => setEditFacultyId(f)}
                        loading={loadingFaculties}
                        showSearch
                        filterOption={(input, option) =>
                          (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                        }
                        className="w-full"
                        options={
                          availableFaculties.length > 0
                            ? availableFaculties.map((f) => ({
                              value: f.id,
                              label: `${f.name || f.email} (${f.email})`,
                            }))
                            : [
                              {
                                value: sessionToEdit.faculty_id || sessionToEdit.faculty?.id,
                                label: `${sessionToEdit.faculty_name} (${sessionToEdit.faculty_email})`,
                              },
                            ]
                        }
                      />
                    </div>
                  </div>

                  {/* Session Name */}
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Session Name <span className="text-red-500">*</span>
                    </label>
                    <Input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="Enter session name..."
                      maxLength={255}
                      className="rounded-lg"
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
                        value={editTopicId}
                        onChange={(tid) => {
                          setEditTopicId(tid || null);
                          setEditSubtopicId(null);
                        }}
                        loading={loadingEditTopics}
                        className="w-full"
                        filterOption={(input, option) =>
                          (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                        }
                        options={editTopicsList.map((t) => ({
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
                        value={editSubtopicId}
                        onChange={(sid) => setEditSubtopicId(sid || null)}
                        disabled={!editTopicId}
                        className="w-full"
                        filterOption={(input, option) =>
                          (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                        }
                        options={(editTopicsList.find((t) => t.id === editTopicId)?.subtopics || []).map((st) => ({
                          value: st.id,
                          label: st.name,
                        }))}
                      />
                    </div>
                  </div>

                  {/* Mode & Location */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Mode <span className="text-red-500">*</span>
                      </label>
                      <Select
                        value={editMode}
                        onChange={(m) => setEditMode(m)}
                        className="w-full"
                        options={[
                          { label: "Online", value: "ONLINE" },
                          { label: "Offline", value: "OFFLINE" },
                        ]}
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        {editMode === "ONLINE" ? "Meeting Note" : "Location"}
                      </label>
                      <Input
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        placeholder={editMode === "ONLINE" ? "Optional meeting note..." : "Room / Address..."}
                        className="rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Credit Adjustment Section when duration changes */}
                  {durationChanged && (() => {
                    const oneToOneParticipants = (participants || []).filter(
                      (p) => is1to1Session || p.is_one_to_one || (p.credits_charged > 0)
                    );

                    // Show credit adjustment only when the session has existing 1:1 students
                    if (!is1to1Session && oneToOneParticipants.length === 0) {
                      return null;
                    }

                    const seriesInfo = seriesMap[sessionToEdit.id];
                    const isFutureScope = Boolean(seriesInfo && editScope === "THIS_AND_FUTURE");
                    const affectedSessionCount = isFutureScope
                      ? (seriesInfo.remaining_scheduled ?? Math.max(1, (seriesInfo.total || 1) - (seriesInfo.sequence || 1) + 1))
                      : 1;

                    const standardGroupCostNew = Math.round(editDuration * 0.5);
                    const standardGroupCostOld = Math.round(origDuration * 0.5);
                    const diffPerStudent = is1to1Session
                      ? editDuration - origDuration
                      : standardGroupCostNew - standardGroupCostOld;
                    const totalDiffPerStudent = diffPerStudent * affectedSessionCount;

                    return (
                      <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-bold text-amber-900 text-xs flex items-center gap-1.5">
                            <InfoCircleOutlined className="text-amber-600" />
                            Duration Credit Adjustment ({origDuration}m → {editDuration}m)
                          </span>
                          <Tag color={totalDiffPerStudent > 0 ? "warning" : totalDiffPerStudent < 0 ? "success" : "default"}>
                            {totalDiffPerStudent > 0
                              ? affectedSessionCount > 1
                                ? `+${totalDiffPerStudent} credits (${affectedSessionCount} sessions × ${diffPerStudent} cr)`
                                : `+${totalDiffPerStudent} credits / 1 on 1 student`
                              : totalDiffPerStudent < 0
                                ? affectedSessionCount > 1
                                  ? `${totalDiffPerStudent} credits refund (${affectedSessionCount} sessions)`
                                  : `${totalDiffPerStudent} credits refund / 1 on 1 student`
                                : "0 credits difference"}
                          </Tag>
                        </div>

                        {/* Short, clear, and concise description */}
                        <p className="text-xs text-amber-800 leading-relaxed m-0">
                          {is1to1Session
                            ? affectedSessionCount > 1
                              ? `1 on 1 session duration changed from ${origDuration}m to ${editDuration}m across ${affectedSessionCount} scheduled sessions (1 credit/minute).`
                              : `1 on 1 session duration changed from ${origDuration}m to ${editDuration}m (1 credit/minute).`
                            : affectedSessionCount > 1
                              ? `Session duration changed from ${origDuration}m to ${editDuration}m across ${affectedSessionCount} scheduled sessions. 1 on 1 students require ${standardGroupCostNew} credits per session (duration ÷ 2).`
                              : `Session duration changed from ${origDuration}m to ${editDuration}m. 1 on 1 students require ${standardGroupCostNew} credits (duration ÷ 2).`}
                        </p>

                        {/* Checkboxes with only two options */}
                        <div className="space-y-2 pt-1">
                          <div
                            onClick={() => setCreditAdjustmentMode("apply")}
                            className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${creditAdjustmentMode === "apply"
                              ? "bg-amber-50/90 border-[#F59403]"
                              : "bg-white border-gray-200 hover:border-gray-300"
                              }`}
                          >
                            <Checkbox
                              checked={creditAdjustmentMode === "apply"}
                              onChange={() => setCreditAdjustmentMode("apply")}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-xs text-gray-800">Deduct Extra Credits</div>
                              <div className="text-[11px] text-gray-500">
                                Apply the additional credit deduction resulting from the duration change.
                              </div>
                            </div>
                          </div>

                          <div
                            onClick={() => setCreditAdjustmentMode("skip")}
                            className={`p-3 rounded-xl border cursor-pointer transition flex items-start gap-3 ${creditAdjustmentMode === "skip"
                              ? "bg-amber-50/90 border-[#F59403]"
                              : "bg-white border-gray-200 hover:border-gray-300"
                              }`}
                          >
                            <Checkbox
                              checked={creditAdjustmentMode === "skip"}
                              onChange={() => setCreditAdjustmentMode("skip")}
                              className="mt-0.5"
                            />
                            <div>
                              <div className="font-semibold text-xs text-gray-800">Skip Adjustment</div>
                              <div className="text-[11px] text-gray-500">
                                Do not deduct the additional credits.
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Recalculate credits: Required credits = duration ÷ 2, deduction = difference */}
                        <div className="space-y-2 pt-2 border-t border-amber-200">
                          <div className="text-xs font-semibold text-amber-900">
                            1 on 1 Students Credit Preview ({oneToOneParticipants.length}):
                          </div>
                          {oneToOneParticipants.map((p) => {
                            const perSessionNew = is1to1Session ? editDuration : Math.round(editDuration * 0.5);
                            const perSessionAlready = p.credits_charged || 0;
                            const newRequiredCredits = perSessionNew * affectedSessionCount;
                            const alreadyDeducted = perSessionAlready * affectedSessionCount;
                            const diff = newRequiredCredits - alreadyDeducted;
                            const additional = creditAdjustmentMode === "apply" ? diff : 0;
                            const currentBal = p.student_balance ?? 0;
                            const resultingBal = currentBal - additional;
                            const hasSufficient = resultingBal >= 0;

                            return (
                              <div
                                key={p.id || p.student_id}
                                className="p-2.5 bg-white border border-amber-100 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div>
                                  <div className="font-semibold text-gray-800 flex items-center gap-1.5">
                                    {p.student_name}
                                    <Tag color="purple" className="text-[10px] py-0 px-1">
                                      1 on 1 Student
                                    </Tag>
                                  </div>
                                  <div className="text-[13px] text-gray-400">{p.student_email}</div>
                                  <div className="text-[11px] text-gray-500 mt-0.5">
                                    Already Deducted: <strong>{alreadyDeducted} cr</strong> • Required ({is1to1Session ? "1 cr/min" : "duration ÷ 2"}
                                    {affectedSessionCount > 1 ? ` × ${affectedSessionCount} sessions` : ""}): <strong>{newRequiredCredits} cr</strong>
                                  </div>
                                </div>

                                <div className="flex flex-col sm:items-end gap-1">
                                  <Tag
                                    color={
                                      creditAdjustmentMode === "skip"
                                        ? "default"
                                        : additional > 0
                                          ? "warning"
                                          : additional < 0
                                            ? "success"
                                            : "default"
                                    }
                                    className="font-semibold text-xs m-0"
                                  >
                                    {creditAdjustmentMode === "skip"
                                      ? "No deduction (Skipped)"
                                      : additional > 0
                                        ? `+${additional} cr to deduct`
                                        : additional < 0
                                          ? `${additional} cr refund`
                                          : "No change (0 cr)"}
                                  </Tag>
                                  <div className={`text-[11px] font-medium ${hasSufficient ? "text-gray-500" : "text-rose-600 font-semibold"}`}>
                                    Balance: {currentBal} cr → {resultingBal} cr
                                    {!hasSufficient && " (Insufficient balance)"}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Group Session: Enrolled Participants Management in Edit Modal */}
                  {isGroup && (
                    <div className="p-3.5 bg-gray-50/80 border border-gray-200/80 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="font-bold text-gray-800 text-xs flex items-center gap-1.5">
                            <TeamOutlined className="text-[#F59403]" />
                            Enrolled Participants ({participants.length})
                          </span>
                          <p className="text-[11px] text-gray-500 mt-0.5">Manage students participating in this group session</p>
                        </div>
                        {sessionToEdit.status === "SCHEDULED" && dayjs(sessionToEdit.start_at).isAfter(dayjs()) && (
                          <Button
                            type="primary"
                            size="small"
                            icon={<PlusOutlined />}
                            onClick={() => handleOpenAddParticipant(sessionToEdit, editDuration)}
                            className="bg-[#f59403] hover:bg-[#e08500] text-white rounded-lg text-xs border-none font-medium shadow-xs h-7 px-3"
                          >
                            Add Participant
                          </Button>
                        )}
                      </div>

                      {participants && participants.length > 0 ? (
                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                          {participants.map((p) => {
                            const isStudent1to1 = p.is_one_to_one || (p.credits_charged > 0);
                            return (
                              <div
                                key={p.id || p.student_id}
                                className="p-2.5 bg-white border border-gray-200/70 rounded-lg flex items-center justify-between text-xs hover:border-amber-200 transition"
                              >
                                <div className="min-w-0 pr-2">
                                  <div className="font-semibold text-gray-800 truncate flex items-center gap-1.5">
                                    {p.student_name}
                                    <Tag color={isStudent1to1 ? "purple" : "blue"} className="text-[10px] py-0 px-1 font-medium">
                                      {isStudent1to1 ? "1 on 1 Student" : "Group"}
                                    </Tag>
                                  </div>
                                  <div className="text-[13px] text-gray-400 truncate">{p.student_email}</div>
                                  <div className="text-[11px] text-gray-500 mt-0.5">
                                    Status: <span className="font-medium text-emerald-600">{p.status}</span> • Charged: <strong>{p.credits_charged}</strong> cr
                                  </div>
                                </div>

                                {p.status === "BOOKED" && sessionToEdit.status === "SCHEDULED" && (
                                  <Popconfirm
                                    title="Remove Participant?"
                                    description="If this student was charged credits, they will receive a full refund automatically."
                                    onConfirm={() => handleRemoveParticipant(p.student_id, sessionToEdit)}
                                    okText="Yes, Remove"
                                    cancelText="No"
                                    okButtonProps={{ danger: true }}
                                    zIndex={1070}
                                  >
                                    <Button danger size="small" icon={<DeleteOutlined />} className="rounded-lg text-xs shrink-0">
                                      Remove
                                    </Button>
                                  </Popconfirm>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="py-4 text-center bg-white rounded-lg border border-dashed border-gray-200">
                          <p className="text-xs text-gray-400 mb-2">No participants enrolled in this session yet.</p>
                          {sessionToEdit.status === "SCHEDULED" && dayjs(sessionToEdit.start_at).isAfter(dayjs()) && (
                            <Button
                              type="dashed"
                              size="small"
                              icon={<PlusOutlined />}
                              onClick={() => handleOpenAddParticipant(sessionToEdit, editDuration)}
                              className="text-xs text-[#f59403] border-[#f59403]"
                            >
                              Add First Participant
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
      </Modal>

      {/* Cancel Modal */}
      <Modal
        title={
          <div className="text-red-600 font-bold flex items-center gap-2">
            <CloseCircleOutlined /> Cancel Session (Admin Action)
          </div>
        }
        open={cancelModalVisible}
        onCancel={() => setCancelModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
      >
        {sessionToCancel && (
          <div className="space-y-4 my-2">
            <div className="text-sm text-gray-700">
              Are you sure you want to cancel this session (
              <strong>{sessionToCancel.course_name} - {sessionToCancel.subject_name}</strong>) scheduled for{" "}
              <strong>{dayjs(sessionToCancel.start_at).format("DD MMM YYYY, hh:mm A")}</strong>?
            </div>

            {seriesMap[sessionToCancel.id] && (
              <div className="rounded-lg bg-purple-50 border border-purple-200 p-3">
                <div className="text-xs font-semibold text-purple-900 mb-1.5">
                  {cancelScopeLocked
                    ? `Cancelling All Remaining Sessions — ${sessionToCancel.title || `${sessionToCancel.course_name || ""}${sessionToCancel.subject_name ? ` - ${sessionToCancel.subject_name}` : ""}`}`
                    : `Recurring Session (${seriesMap[sessionToCancel.id].sequence} of ${seriesMap[sessionToCancel.id].total})`}
                </div>
                {cancelScopeLocked ? (
                  <div className="text-xs text-purple-800">
                    All remaining scheduled sessions in this group will be cancelled.
                  </div>
                ) : (
                  <Radio.Group
                    value={cancelScope}
                    onChange={(e) => setCancelScope(e.target.value)}
                    className="flex flex-col gap-1 text-xs"
                  >
                    <Radio value="THIS">This session only</Radio>
                    <Radio value="THIS_AND_FUTURE">This and future scheduled sessions</Radio>
                  </Radio.Group>
                )}
              </div>
            )}

            <Alert
              type="info"
              showIcon
              message="Full Refund Policy"
              description={
                sessionToCancel.session_type === "GROUP"
                  ? "Administrator cancellation of a group session automatically refunds all charged participants in full."
                  : "Administrator cancellation automatically refunds the charged credits to the student's credit balance in full."
              }
            />

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Reason for cancellation:
              </label>
              <Input.TextArea
                rows={2}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Schedule readjustment requested"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button onClick={() => setCancelModalVisible(false)}>Keep Session</Button>
              <Button
                danger
                type="primary"
                loading={cancelling}
                onClick={handleConfirmCancel}
              >
                Confirm Cancellation
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Adjust Completed Minutes Modal */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            <ClockCircleOutlined className="text-[#F59403]" /> Adjust Completed Minutes
            {sessionToAdjust?.id && (
              <Tag className="text-xs font-medium text-gray-600 bg-gray-50 border-gray-200 m-0">
                {sessionToAdjust.title || sessionToAdjust.course_name || "Tutoring Session"}
              </Tag>
            )}
          </div>
        }
        open={adjustModalVisible}
        onCancel={() => setAdjustModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        width={560}
      >
        {sessionToAdjust && (() => {
          const schedMin = sessionToAdjust.scheduled_minutes || (sessionToAdjust.end_at ? dayjs(sessionToAdjust.end_at).diff(dayjs(sessionToAdjust.start_at), "minute") : 60);
          const currentEffMin = sessionToAdjust.completed_minutes !== null && sessionToAdjust.completed_minutes !== undefined ? sessionToAdjust.completed_minutes : schedMin;

          return (
            <div className="space-y-4 my-2">
              <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 space-y-1.5 text-xs text-amber-900">
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-700">Course & Subject:</span>
                  <span className="font-bold text-gray-900">{sessionToAdjust.course_name} — {sessionToAdjust.subject_name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-700">Faculty:</span>
                  <span className="font-medium text-gray-800">{sessionToAdjust.faculty_name}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-700">Type & Mode:</span>
                  <span>{sessionToAdjust.session_type} • {sessionToAdjust.mode}</span>
                </div>
                <div className="flex justify-between items-center pt-1 border-t border-amber-200">
                  <span className="font-semibold text-gray-700">Scheduled Duration:</span>
                  <span className="font-bold">{schedMin} mins</span>
                </div>
                {sessionToAdjust.actual_duration_minutes !== null && sessionToAdjust.actual_duration_minutes !== undefined && (
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-gray-700">Actual Time Duration:</span>
                    <span className="font-bold text-cyan-800 flex items-center gap-1.5">
                      {sessionToAdjust.actual_duration_minutes} mins
                      <Tag color="cyan" className="text-[10px] py-0 px-1 m-0 font-medium">Actual Time</Tag>
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-gray-700">Current Completed Duration:</span>
                  <span className="font-bold text-[#F59403]">{currentEffMin} mins</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Add-on Minutes (+/-) <span className="text-red-500">*</span>:
                </label>
                <InputNumber
                  step={1}
                  value={addOnMinutes}
                  onChange={(v) => setAddOnMinutes(v)}
                  addonAfter="mins"
                  className="w-full rounded-xl"
                  placeholder="Enter minutes to add (e.g. 8) or deduct (e.g. -5)"
                />
                <div className="mt-2 p-2.5 bg-gray-50 border border-gray-200 rounded-xl space-y-1 text-xs">
                  <div className="flex justify-between text-gray-600">
                    <span>Current Completed Duration:</span>
                    <span className="font-semibold text-gray-800">{currentEffMin} mins</span>
                  </div>
                  <div className="flex justify-between text-gray-600">
                    <span>Add-on Minutes:</span>
                    <span className={`font-semibold ${addOnMinutes > 0 ? "text-emerald-600" : addOnMinutes < 0 ? "text-rose-600" : "text-gray-800"}`}>
                      {addOnMinutes !== null && addOnMinutes !== undefined ? (addOnMinutes > 0 ? `+${addOnMinutes} mins` : `${addOnMinutes} mins`) : "0 mins"}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold text-gray-900 border-t border-gray-200 pt-1.5 mt-1">
                    <span>Resulting Completed Duration:</span>
                    <span className="text-base text-[#F59403]">
                      {Math.max(0, currentEffMin + (Number(addOnMinutes) || 0))} mins
                    </span>
                  </div>
                </div>
                <p className="text-[13px] text-gray-400 mt-1">
                  Add-on minutes will be added directly into the current completed duration and will update faculty payout.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Reason for Adjustment <span className="text-red-500">*</span>:
                </label>
                <Input.TextArea
                  rows={2}
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="e.g. Extra for doubts"
                  className="rounded-xl"
                />
              </div>

              {/* Adjustment History */}
              <div className="pt-2 border-t border-gray-100">
                <div className="text-xs font-bold text-gray-700 mb-2 flex items-center justify-between">
                  <span>Adjustment History</span>
                  {loadingHistory && <Spin size="small" />}
                </div>
                {adjustHistory && adjustHistory.length > 0 ? (
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {adjustHistory.map((h) => {
                      const delta = (h.delta_minutes !== null && h.delta_minutes !== undefined)
                        ? h.delta_minutes
                        : (h.updated_minutes - h.previous_minutes);
                      const deltaSign = delta >= 0 ? `+${delta}m` : `${delta}m`;
                      const isZoom = h.adjustment_source === 'ZOOM_AUTO';

                      return (
                        <div key={h.id} className="p-2.5 bg-gray-50 border border-gray-200 rounded-lg text-xs space-y-0.5">
                          <div className="flex items-center justify-between font-semibold">
                            <span className="text-amber-700">
                              {h.previous_minutes}m
                              <span className="text-blue-600 font-normal ml-1">
                                ({deltaSign})
                              </span>
                              {" "}→ <span className="text-emerald-700 font-bold">{h.updated_minutes}m</span>
                            </span>
                            <div className="flex items-center gap-1.5">
                              {isZoom ? (
                                <Tag color="cyan" className="text-[10px] py-0 px-1 font-semibold rounded m-0">
                                  Zoom Auto
                                </Tag>
                              ) : (
                                <Tag color="default" className="text-[10px] py-0 px-1 font-semibold rounded m-0">
                                  Manual
                                </Tag>
                              )}
                              <span className="text-gray-400 text-[10px]">
                                {dayjs(h.created_at).format("DD MMM YYYY, hh:mm A")}
                              </span>
                            </div>
                          </div>
                          <div className="text-gray-600 italic">"{h.reason}"</div>
                          <div className="text-[10px] text-gray-400">
                            {isZoom ? "Source: Zoom Webhook Reconciliation" : `By: ${h.adjusted_by_name || "Admin"}`}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-xs text-gray-400 italic py-1">No prior adjustments recorded for this session.</div>
                )}
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100">
                <Button onClick={() => setAdjustModalVisible(false)} className="rounded-xl">
                  Cancel
                </Button>
                <Button
                  type="primary"
                  loading={adjustingMinutes}
                  onClick={handleConfirmAdjustMinutes}
                  className="bg-[#F59403] hover:bg-[#e08500] border-none text-white font-medium rounded-xl px-5"
                >
                  Save & Sync Payout
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>
      {/* End Session Confirmation Modal for Offline Sessions */}
      <Modal
        open={endConfirmModalVisible}
        onCancel={() => {
          if (!endingSessionId) {
            setEndConfirmModalVisible(false);
            setSessionToEnd(null);
          }
        }}
        footer={null}
        destroyOnClose
        centered
        title={
          <div className="flex items-center gap-2 text-base font-semibold text-gray-800">
            <ExclamationCircleOutlined className="text-amber-500 text-lg" />
            {sessionToEnd && dayjs().isBefore(dayjs(sessionToEnd.end_at))
              ? "Confirm Early Session Completion & Credit Refund"
              : "Confirm End Session"}
            {sessionToEnd?.id && (
              <Tag className="text-xs font-medium text-gray-600 bg-gray-50 border-gray-200 m-0">
                {sessionToEnd.title || sessionToEnd.course_name || "Tutoring Session"}
              </Tag>
            )}
          </div>
        }
        className="rounded-2xl"
      >
        {sessionToEnd && (() => {
          const now = dayjs();
          const startAt = dayjs(sessionToEnd.start_at);
          const endAt = dayjs(sessionToEnd.end_at);
          const schedMinutes = sessionToEnd.scheduled_minutes ||
            (startAt.isValid() && endAt.isValid() ? Math.max(1, endAt.diff(startAt, "minute")) : 60);
          const isEarly = now.isBefore(endAt);
          const elapsedMinutes = Math.min(schedMinutes, Math.max(1, Math.round(now.diff(startAt, "minute", true))));
          const unusedMinutes = isEarly ? Math.max(0, schedMinutes - elapsedMinutes) : 0;
          const chargedCredits = sessionToEnd.participants?.[0]?.credits_charged || schedMinutes;
          const refundCredits = isEarly
            ? (sessionToEnd.session_type === "ONE_TO_ONE" || sessionToEnd.session_type === "1 on 1"
              ? unusedMinutes
              : (schedMinutes > 0 ? Math.round((unusedMinutes / schedMinutes) * chargedCredits) : unusedMinutes))
            : 0;

          return (
            <div className="space-y-4 pt-2">
              {isEarly ? (
                <Alert
                  type="warning"
                  showIcon
                  message={<span className="font-semibold text-amber-900">Ending Session Before Scheduled End Time</span>}
                  description={
                    <div className="text-xs text-amber-800 space-y-1 mt-1">
                      <p>
                        This offline session is concluding <b>{unusedMinutes} minutes early</b> (Scheduled: {schedMinutes}m, Elapsed: {elapsedMinutes}m).
                      </p>
                      <p>
                        Unused student credits will be <b>automatically refunded</b> to the student's credit balance upon ending.
                      </p>
                      <p>
                        Faculty payout will be adjusted for the actual completed duration (<b>{elapsedMinutes} minutes</b>).
                      </p>
                    </div>
                  }
                  className="rounded-xl border border-amber-200 bg-amber-50"
                />
              ) : (
                <Alert
                  type="info"
                  showIcon
                  message={<span className="font-semibold text-blue-900">End Scheduled Session</span>}
                  description="The scheduled time for this offline session has completed. Ending the session will finalize it as Completed and sync faculty payout."
                  className="rounded-xl border border-blue-200 bg-blue-50"
                />
              )}

              <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-2 text-xs">
                <div className="flex justify-between items-center text-gray-600">
                  <span>Subject / Course:</span>
                  <span className="font-semibold text-gray-800">
                    {sessionToEnd.course_subject_name || sessionToEnd.course_name || "Tutoring Session"}
                  </span>
                </div>
                <div className="flex justify-between items-center text-gray-600">
                  <span>Scheduled Duration:</span>
                  <span className="font-semibold text-gray-800">{schedMinutes} mins</span>
                </div>
                <div className="flex justify-between items-center text-gray-600">
                  <span>Completed Elapsed Duration:</span>
                  <span className="font-bold text-emerald-600">{elapsedMinutes} mins</span>
                </div>
                {isEarly && (
                  <>
                    <div className="flex justify-between items-center text-gray-600">
                      <span>Unused Duration:</span>
                      <span className="font-semibold text-amber-600">{unusedMinutes} mins</span>
                    </div>
                    <div className="flex justify-between items-center pt-2 border-t border-gray-200 text-gray-700">
                      <span className="font-medium">Student Credit Refund:</span>
                      <span className="font-bold text-emerald-600 text-sm">+{refundCredits} credits</span>
                    </div>
                  </>
                )}
              </div>

              <p className="text-[11px] text-gray-500">
                {isEarly
                  ? "Ledger entries for credit refund and faculty payout adjustment will be created automatically."
                  : "Session status will update to Completed in real-time."}
              </p>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100">
                <Button
                  onClick={() => {
                    setEndConfirmModalVisible(false);
                    setSessionToEnd(null);
                  }}
                  disabled={endingSessionId === sessionToEnd.id}
                  className="rounded-xl"
                >
                  Cancel
                </Button>
                <Button
                  type="primary"
                  danger
                  loading={endingSessionId === sessionToEnd.id}
                  onClick={() => handleEndSession(sessionToEnd.id)}
                  className="rounded-xl px-5 font-medium"
                >
                  {isEarly ? `Confirm End & Refund (${refundCredits} cr)` : "Confirm End Session"}
                </Button>
              </div>
            </div>
          );
        })()}
      </Modal>
      <SeriesDetailModal
        open={Boolean(seriesModalId)}
        seriesId={seriesModalId}
        onClose={() => setSeriesModalId(null)}
      />
    </div>
  );
}

