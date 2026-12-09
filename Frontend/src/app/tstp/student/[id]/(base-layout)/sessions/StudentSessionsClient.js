"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  Card,
  Button,
  Tabs,
  Table,
  Tag,
  Modal,
  Form,
  Select,
  DatePicker,
  Radio,
  Input,
  InputNumber,
  message,
  notification,
  Spin,
  Alert,
  Empty,
  Tooltip,
  Space,
  Popconfirm,
} from "antd";
import {
  CalendarOutlined,
  PlusOutlined,
  WalletOutlined,
  ClockCircleOutlined,
  VideoCameraOutlined,
  EnvironmentOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  InfoCircleOutlined,
  TeamOutlined,
  PullRequestOutlined,
  ReloadOutlined,
  EyeOutlined,
  ArrowLeftOutlined,
  UserOutlined,
  SyncOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useParams, useSearchParams } from "next/navigation";
import {
  getMyCredits,
  getSessions,
  getSessionDetail,
  cancelSession,
  getRequests,
  createRequest,
  cancelRequest,
  getRequestableCourseSubjects,
  requestSessionRefund,
  estimateSessionRefund,
  lookupSeriesForSessions,
} from "@/app/services/tutoringService";
import SessionScheduleModal from "@/components/SessionScheduleModal";
import SessionOverviewTab from "@/components/SessionOverviewTab";
import SessionReportsTab from "@/components/SessionReportsTab";
import SessionFilterBar from "@/components/SessionFilterBar";
import useSessionModuleControls from "@/hooks/useSessionModuleControls";
import LiveClassPanel from "@/components/liveclass/LiveClassPanel";
import SeriesDetailModal from "@/components/SeriesDetailModal";
import RecurringSessionsGroupTable from "@/components/RecurringSessionsGroupTable";
import { ENABLE_REQUEST_MODULE } from "@/app/constants/featureFlags";
import { encodeSessionToken, decodeSessionToken } from "@/utils/secureSessionUrl";
import {
  sortSessionsTodayUpcomingFirst,
  getSessionRowClassName,
  SESSION_TABLE_ROW_CLASS_OVERRIDES,
  buildSessionColumnFilters,
} from "@/utils/sessionListUtils";

const { TextArea } = Input;
const { TabPane } = Tabs;

export default function StudentSessionsClient({
  params: routeParams,
  searchParams: routeSearchParams,
  initialIsOneToOne = true,
  initialBalance = 0,
}) {
  const [seriesMap, setSeriesMap] = useState({});
  const [seriesModalId, setSeriesModalId] = useState(null);
  const [sessionListView, setSessionListView] = useState("ALL");
  const [tabCounts, setTabCounts] = useState(null);
  const hookParams = useParams();
  const hookSearchParams = useSearchParams();
  const params = hookParams || routeParams;
  const searchParams = hookSearchParams || routeSearchParams;

  const [loadingCredits, setLoadingCredits] = useState(false);
  const controls = useSessionModuleControls({ role: "STUDENT", defaultTab: "overview" });
  const {
    mainTab,
    setMainTab,
    monthValue,
    setMonthValue,
    facultyId,
    setFacultyId,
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
  const [isOneToOne, setIsOneToOne] = useState(() => {
    if (typeof window !== "undefined") {
      const stored1to1 = window.localStorage.getItem("student_is_1to1");
      if (stored1to1 !== null) return stored1to1 === "true";
    }
    return initialIsOneToOne;
  });
  const [balance, setBalance] = useState(() => {
    if (typeof window !== "undefined") {
      const storedBal = window.localStorage.getItem("student_credit_balance");
      if (storedBal !== null) return Number(storedBal);
    }
    return initialBalance;
  });

  // Student info for modal
  const [studentInfo, setStudentInfo] = useState({
    id: null,
    name: "Student",
    email: "",
  });

  useEffect(() => {
    if (typeof window !== "undefined") {
      const stored1to1 = window.localStorage.getItem("student_is_1to1");
      const storedBal = window.localStorage.getItem("student_credit_balance");
      if (stored1to1 !== null) {
        setIsOneToOne(stored1to1 === "true");
        document.cookie = `student_is_1to1=${stored1to1}; path=/; max-age=31536000; SameSite=Lax`;
        if (storedBal !== null) {
          setBalance(Number(storedBal));
          document.cookie = `student_credit_balance=${storedBal}; path=/; max-age=31536000; SameSite=Lax`;
        }
      }
      setStudentInfo({
        id: params?.id || window.localStorage.getItem("id") || null,
        name: window.localStorage.getItem("name") || "Student",
        email: window.localStorage.getItem("email") || "",
      });
    }
  }, [params]);

  const studentUserForModal = useMemo(
    () => ({
      id: studentInfo.id,
      name: studentInfo.name,
      email: studentInfo.email,
      balance: balance,
    }),
    [studentInfo.id, studentInfo.name, studentInfo.email, balance]
  );

  // Sessions state
  const [activeTab, setActiveTab] = useState("upcoming");
  const [sessions, setSessions] = useState([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 10, total: 0 });

  // Session Details View state
  const [viewMode, setViewMode] = useState("LIST"); // "LIST" | "VIEW"
  const [activeSession, setActiveSession] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const handleOpenSessionView = async (sessionRecord) => {
    setActiveSession(sessionRecord);
    setViewMode("VIEW");
    setLoadingDetail(true);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      const token = encodeSessionToken(sessionRecord.id);
      url.searchParams.delete("sessionId");
      url.searchParams.delete("session_id");
      url.searchParams.set("session", token);
      window.history.pushState({ viewMode: "VIEW", session: token }, "", url.toString());
    }
    try {
      const res = await getSessionDetail(sessionRecord.id);
      setActiveSession(res.data);
    } catch (err) {
      console.error("Failed to load session details:", err);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleOpenDrawer = handleOpenSessionView;

  const backToSessionsList = () => {
    setViewMode("LIST");
    setActiveSession(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("session");
      url.searchParams.delete("sessionId");
      url.searchParams.delete("session_id");
      window.history.pushState({ viewMode: "LIST" }, "", url.toString());
    }
  };

  const openSessionById = useCallback(async (sessionId) => {
    if (!sessionId) return;
    setViewMode("VIEW");
    setLoadingDetail(true);
    try {
      const res = await getSessionDetail(sessionId);
      setActiveSession(res.data);
      if (res.data?.status === "COMPLETED") {
        setActiveTab("past");
      } else if (res.data?.status === "CANCELLED") {
        setActiveTab("cancelled");
      } else {
        setActiveTab("upcoming");
      }
    } catch (err) {
      console.error("Failed to load session details:", err);
      notification.error({
        message: "Failed to load session details",
        description: err?.response?.data?.detail || "Could not retrieve session.",
      });
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    const handlePopState = (e) => {
      const currentUrl = new URL(window.location.href);
      const rawParam = currentUrl.searchParams.get("session") || currentUrl.searchParams.get("sessionId") || currentUrl.searchParams.get("session_id");
      const targetId = decodeSessionToken(rawParam);
      if (targetId) {
        setViewMode("VIEW");
        openSessionById(targetId);
      } else {
        setViewMode("LIST");
        setActiveSession(null);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [openSessionById]);

  useEffect(() => {
    const rawParam = searchParams?.get("session") || searchParams?.get("sessionId") || searchParams?.get("session_id");
    const targetId = decodeSessionToken(rawParam);
    if (targetId) {
      openSessionById(targetId);
      if (typeof window !== "undefined" && (searchParams.has("sessionId") || searchParams.has("session_id"))) {
        const url = new URL(window.location.href);
        url.searchParams.delete("session_id");
        url.searchParams.delete("sessionId");
        url.searchParams.set("session", encodeSessionToken(targetId));
        window.history.replaceState({ viewMode: "VIEW", session: encodeSessionToken(targetId) }, "", url.toString());
      }
    }
  }, [searchParams, openSessionById]);

  // Booking Modal State (1:1)
  const [isBookModalOpen, setIsBookModalOpen] = useState(false);

  // Cancel Modal State
  const [cancelModalVisible, setCancelModalVisible] = useState(false);
  const [sessionToCancel, setSessionToCancel] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [reasonError, setReasonError] = useState("");

  // Requests State
  const [requests, setRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(false);

  // Request 1:1 Access Modal State (for group students)
  const [req1to1ModalOpen, setReq1to1ModalOpen] = useState(false);
  const [groupCourses, setGroupCourses] = useState([]);
  const [reqCsId, setReqCsId] = useState(null);
  const [reqNote, setReqNote] = useState("");
  const [submittingReq1to1, setSubmittingReq1to1] = useState(false);

  // Credit Refund Request Modal State (for COMPLETED sessions)
  const [refundModalVisible, setRefundModalVisible] = useState(false);
  const [refundTargetSession, setRefundTargetSession] = useState(null);
  const [refundMinutes, setRefundMinutes] = useState(30);
  const [refundCredits, setRefundCredits] = useState(30);
  const [refundReason, setRefundReason] = useState("");
  const [refundSubmitting, setRefundSubmitting] = useState(false);

  const calculateLocalRefundCredits = (session, minutes) => {
    if (!session || !minutes) return 0;
    const dur = session.duration_minutes || 60;
    const charged = session.participants?.[0]?.credits_charged ?? (session.session_type === "GROUP" ? Math.round(dur * 0.5) : dur);
    if (!charged || charged <= 0) return 0;
    if (session.session_type === "ONE_TO_ONE") {
      return Math.min(Number(minutes), charged);
    }
    const val = Math.round((Number(minutes) / dur) * charged);
    return Math.max(1, Math.min(val, charged));
  };

  const handleOpenRefundModal = (session) => {
    setRefundTargetSession(session);
    const dur = session.duration_minutes || 60;
    setRefundMinutes(dur);
    const initialCreds = calculateLocalRefundCredits(session, dur);
    setRefundCredits(initialCreds);
    setRefundReason("");
    setRefundModalVisible(true);
  };

  const handleRefundMinutesChange = (val) => {
    const mins = Number(val) || 0;
    setRefundMinutes(mins);
    if (refundTargetSession) {
      const creds = calculateLocalRefundCredits(refundTargetSession, mins);
      setRefundCredits(creds);
    }
  };

  const handleConfirmRefundSubmit = async () => {
    if (!refundTargetSession) return;
    if (!refundReason.trim()) {
      message.error("Please provide a reason or explanation for your refund request.");
      return;
    }
    if (!refundMinutes || refundMinutes <= 0) {
      message.error("Please enter a valid refund duration in minutes.");
      return;
    }

    setRefundSubmitting(true);
    try {
      await requestSessionRefund({
        session_id: refundTargetSession.id,
        requested_minutes: refundMinutes,
        reason: refundReason.trim(),
      });
      message.success("Credit refund request submitted successfully! It is now pending admin review.");
      setRefundModalVisible(false);
      setRefundReason("");
      if (activeSession && activeSession.id === refundTargetSession.id) {
        const detailRes = await getSessionDetail(refundTargetSession.id);
        setActiveSession(detailRes.data);
      }
      fetchCredits();
      fetchSessions(activeTab, pagination.current);
    } catch (err) {
      notification.error({
        message: "Refund Request Failed",
        description:
          err?.response?.data?.detail ||
          err?.response?.data?.error ||
          "Failed to submit credit refund request.",
      });
    } finally {
      setRefundSubmitting(false);
    }
  };

  // 1. Fetch Credits & 1:1 Status
  const fetchCredits = useCallback(async () => {
    try {
      const res = await getMyCredits(1, 1);
      setIsOneToOne(true);
      const newBal = res.data?.balance || 0;
      setBalance(newBal);
      if (typeof window !== "undefined") {
        window.localStorage.setItem("student_is_1to1", "true");
        window.localStorage.setItem("student_credit_balance", String(newBal));
        document.cookie = "student_is_1to1=true; path=/; max-age=31536000; SameSite=Lax";
        document.cookie = `student_credit_balance=${newBal}; path=/; max-age=31536000; SameSite=Lax`;
      }
    } catch (err) {
      if (err?.response?.status === 403 || err?.response?.data?.error_code === "NOT_ONE_TO_ONE") {
        setIsOneToOne(false);
        if (typeof window !== "undefined") {
          window.localStorage.setItem("student_is_1to1", "false");
          window.localStorage.removeItem("student_credit_balance");
          document.cookie = "student_is_1to1=false; path=/; max-age=31536000; SameSite=Lax";
          document.cookie = "student_credit_balance=0; path=/; max-age=31536000; SameSite=Lax";
        }
      } else {
        console.error("Error fetching credits:", err);
      }
    } finally {
      setLoadingCredits(false);
    }
  }, []);

  // 2. Fetch Sessions
  const fetchSessions = useCallback(async (tabKey = activeTab, page = 1) => {
    if (ENABLE_REQUEST_MODULE && tabKey === "requests") {
      fetchStudentRequests();
      return;
    }
    const reqId = ++sessionsReqRef.current;
    setLoadingSessions(true);
    const reqParams = {
      page: page,
      page_size: pagination.pageSize,
      series_view: sessionListView,
    };
    if (debouncedSearch && debouncedSearch.trim()) {
      reqParams.search = debouncedSearch.trim();
    }
    if (statusFilter) {
      reqParams.status = statusFilter;
    }
    if (sessionTypeFilter) {
      reqParams.session_type = sessionTypeFilter;
    }
    if (startDate) {
      reqParams.start_date = startDate.format("YYYY-MM-DD");
    }
    if (endDate) {
      reqParams.end_date = endDate.format("YYYY-MM-DD");
    }
    if (facultyId) {
      reqParams.faculty = facultyId;
    }
    if (courseId) {
      reqParams.course_id = courseId;
    }
    if (courseSubjectId) {
      reqParams.course_subject_id = courseSubjectId;
    }
    if (topicId) {
      reqParams.topic_id = topicId;
    }
    if (subtopicId) {
      reqParams.subtopic_id = subtopicId;
    }
    try {
      const res = await getSessions(reqParams);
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
        setLoadingSessions(false);
      }
    }
  }, [
    activeTab,
    pagination.pageSize,
    debouncedSearch,
    statusFilter,
    sessionTypeFilter,
    startDate,
    endDate,
    facultyId,
    courseId,
    courseSubjectId,
    topicId,
    subtopicId,
    sessionListView,
  ]);

  // 3. Fetch Student Requests
  const fetchStudentRequests = async () => {
    setLoadingRequests(true);
    try {
      const res = await getRequests();
      setRequests(res.data?.results || []);
    } catch (err) {
      console.error("Failed to load requests:", err);
    } finally {
      setLoadingRequests(false);
    }
  };

  useEffect(() => {
    fetchCredits();
  }, [fetchCredits]);

  useEffect(() => {
    fetchSessions(activeTab, 1);
  }, [activeTab, fetchSessions]);

  // Open 1:1 Booking Modal
  const handleOpenBookModal = () => {
    if (!isOneToOne) {
      message.warning("Session scheduling is only available for 1 on 1 tutoring students.");
      return;
    }
    setIsBookModalOpen(true);
  };

  // Open Request 1:1 Access Modal (Group student)
  const handleOpenReq1to1Modal = async () => {
    setReq1to1ModalOpen(true);
    setReqCsId(null);
    setReqNote("");
    try {
      const res = await getRequestableCourseSubjects();
      const list = res.data?.results || res.data || [];
      setGroupCourses(list);
    } catch (err) {
      console.error(err);
    }
  };

  // Submit 1:1 Access Request (Group student)
  const handleSubmitReq1to1 = async () => {
    if (!reqCsId) {
      message.error("Please select a course subject.");
      return;
    }
    setSubmittingReq1to1(true);
    try {
      await createRequest({
        request_type: "ONE_TO_ONE_ACCESS",
        course_subject_id: reqCsId,
        note: reqNote,
      });
      notification.success({
        message: "Request Submitted",
        description: "Your 1 on 1 access request has been sent to the Admin.",
      });
      setReq1to1ModalOpen(false);
      setActiveTab("requests");
      fetchStudentRequests();
    } catch (err) {
      notification.error({
        message: "Request Failed",
        description: err?.response?.data?.detail || "Could not submit 1 on 1 request.",
      });
    } finally {
      setSubmittingReq1to1(false);
    }
  };

  // Cancel Session handler
  const handleCancelClick = (record) => {
    setSessionToCancel(record);
    setCancelReason("");
    setReasonError("");
    setCancelModalVisible(true);
  };

  const handleConfirmCancel = async () => {
    if (!sessionToCancel) return;
    if (sessionToCancel.session_type === "ONE_TO_ONE" && !cancelReason.trim()) {
      setReasonError("Cancellation reason is mandatory for 1 on 1 sessions.");
      message.error("Please provide a reason for cancelling this 1 on 1 session.");
      return;
    }
    setReasonError("");
    setCancelling(true);
    try {
      const res = await cancelSession(sessionToCancel.id, { reason: cancelReason.trim() });
      const refundNotice = res.data?.refund_applied
        ? "Full refund of 60 credits has been credited to your balance."
        : "No refund applied (cancellation was made within 1 hour of the session start).";

      message.success(`Session cancelled. ${refundNotice}`);
      setCancelModalVisible(false);
      if (activeSession && activeSession.id === sessionToCancel.id) {
        try {
          const detailRes = await getSessionDetail(sessionToCancel.id);
          setActiveSession(detailRes.data);
        } catch (_) {}
      }
      setSessionToCancel(null);
      fetchCredits();
      fetchSessions(activeTab, pagination.current);
    } catch (err) {
      notification.error({
        message: "Cancellation Failed",
        description: err?.response?.data?.detail || "Could not cancel this session.",
      });
    } finally {
      setCancelling(false);
    }
  };

  // Cancel own Request handler
  const handleCancelRequest = async (requestId) => {
    try {
      await cancelRequest(requestId);
      message.success("Request cancelled.");
      fetchStudentRequests();
    } catch (err) {
      notification.error({
        message: "Could not cancel request",
        description: err?.response?.data?.detail || "Error cancelling request.",
      });
    }
  };

  const {
    typeFilters,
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
        <div className="max-w-[145px]">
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
      sorter: (a, b) => ((a.course_name || "") + (a.subject_name || "")).localeCompare((b.course_name || "") + (b.subject_name || "")),
      render: (_, r) => (
        <div className="max-w-[135px] text-xs font-medium text-gray-800 leading-snug">
          <span>{r.course_name}</span>
          {r.subject_name && (
            <>
              <span className="text-gray-400 mx-1">-</span>
              <span className="text-gray-600">{r.subject_name}</span>
            </>
          )}
        </div>
      ),
    },
    {
      title: "Faculty",
      dataIndex: "faculty_name",
      key: "faculty_name",
      filters: facultyFilters,
      filterSearch: true,
      onFilter: (value, record) => (record.faculty_name || "") === value,
      sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
      render: (name) => (
        <div className="font-medium text-xs text-gray-800 max-w-[120px] truncate" title={name}>{name}</div>
      ),
    },
    {
      title: "Schedule",
      key: "schedule",
      sorter: (a, b) => dayjs(a.start_at).unix() - dayjs(b.start_at).unix(),
      render: (_, r) => (
        <div className="whitespace-nowrap">
          <div className="text-xs font-medium text-gray-700">
            {dayjs(r.start_at).format("DD MMM YYYY, hh:mm A")}
          </div>
          <div className="text-xs font-medium text-gray-700">
            to {dayjs(r.end_at).format("hh:mm A")}
          </div>
        </div>
      ),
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
            <Tag color={color} className="rounded-md uppercase font-semibold text-[11px] m-0">{st}</Tag>
            {seriesMap[r.id] && (
              <div className="mt-1">
                <Tag
                  color="purple"
                  icon={<SyncOutlined />}
                  className="cursor-pointer rounded-md text-[10px] font-medium m-0"
                  onClick={() => setSeriesModalId(seriesMap[r.id].series_id)}
                >
                  Recurring {seriesMap[r.id].sequence} of {seriesMap[r.id].total}
                </Tag>
              </div>
            )}
            {st === "CANCELLED" && r.cancel_reason && (
              <div className="mt-1">
                {isLeave ? (
                  <Tag color="orange" className="rounded-md text-[10px] font-medium border-amber-200 m-0">
                    Faculty Leave
                  </Tag>
                ) : isHoliday ? (
                  <Tag color="purple" className="rounded-md text-[10px] font-medium border-purple-200 m-0">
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
      width: 100,
      align: "center",
      render: (_, r) => {
        return (
          <div className="flex items-center justify-center gap-1 whitespace-nowrap">
            <Tooltip title="View Details">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => handleOpenDrawer(r)}
                className="rounded-lg text-gray-600 hover:text-[#0071BC] hover:border-[#0071BC]"
              />
            </Tooltip>
            {r.status === "COMPLETED" && (
              r.refund_request ? (
                <Tooltip
                  title={
                    r.refund_request.status === "APPROVED"
                      ? `Refund Approved: +${r.refund_request.refund_credits} credits`
                      : r.refund_request.status === "PENDING"
                      ? `Refund Pending Review: ${r.refund_request.requested_minutes}m (${r.refund_request.refund_credits} credits)`
                      : `Refund Request Rejected: ${r.refund_request.admin_remarks || "No remarks"}`
                  }
                >
                  <Tag
                    color={
                      r.refund_request.status === "APPROVED"
                        ? "success"
                        : r.refund_request.status === "PENDING"
                        ? "orange"
                        : "error"
                    }
                    className="cursor-pointer m-0 text-[11px] font-medium"
                    onClick={() => handleOpenDrawer(r)}
                  >
                    {r.refund_request.status === "APPROVED"
                      ? "Refunded"
                      : r.refund_request.status === "PENDING"
                      ? "Refund Pending"
                      : "Refund Rejected"}
                  </Tag>
                </Tooltip>
              ) : r.can_request_refund !== false ? (
                <Tooltip title="Request Credit Refund">
                  <Button
                    size="small"
                    icon={<WalletOutlined />}
                    onClick={() => handleOpenRefundModal(r)}
                    className="rounded-lg text-amber-600 hover:text-amber-700 hover:border-amber-500"
                  />
                </Tooltip>
              ) : null
            )}
          </div>
        );
      },
    },
  ];

  const requestColumns = [
    {
      title: "Request Type",
      key: "type",
      render: (_, r) => (
        <Tag color={r.request_type === "ONE_TO_ONE_ACCESS" ? "purple" : "blue"} className="font-semibold rounded-md">
          {r.request_type_display}
        </Tag>
      ),
    },
    {
      title: "Course & Subject",
      key: "course_subject",
      render: (_, r) => (
        <div>
          <div className="font-semibold text-gray-800">{r.course_name}</div>
          <div className="text-xs text-gray-500">{r.subject_name}</div>
        </div>
      ),
    },
    {
      title: "Target Session",
      key: "session",
      render: (_, r) => {
        if (r.request_type === "GROUP_JOIN" && r.session_id) {
          return (
            <div className="text-xs text-gray-600">
              <div>Faculty: {r.session_faculty_name}</div>
              <div>Time: {r.session_start_at ? dayjs(r.session_start_at).format("DD MMM, hh:mm A") : "—"}</div>
            </div>
          );
        }
        return <span className="text-xs text-gray-400">1 on 1 Course Access</span>;
      },
    },
    {
      title: "My Note",
      dataIndex: "note",
      key: "note",
      render: (n) => <span className="text-xs text-gray-500 italic">{n ? `"${n}"` : "—"}</span>,
    },
    {
      title: "Status",
      key: "status",
      render: (_, r) => {
        let color = "default";
        if (r.status === "PENDING") color = "processing";
        if (r.status === "APPROVED") color = "success";
        if (r.status === "REJECTED") color = "error";
        if (r.status === "CANCELLED") color = "default";
        return (
          <div>
            <Tag color={color} className="rounded-md uppercase font-semibold">{r.status_display}</Tag>
            {r.admin_note && <div className="text-xs text-gray-400 mt-1">Admin: {r.admin_note}</div>}
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "action",
      width: 80,
      align: "center",
      render: (_, r) => {
        if (r.status === "PENDING") {
          return (
            <div className="flex items-center justify-center">
              <Popconfirm
                title="Cancel this request?"
                onConfirm={() => handleCancelRequest(r.id)}
                okText="Yes"
                cancelText="No"
              >
                <Tooltip title="Cancel Request">
                  <Button danger size="small" icon={<CloseCircleOutlined />} className="rounded-lg" />
                </Tooltip>
              </Popconfirm>
            </div>
          );
        }
        return <div className="text-center text-gray-400 text-xs">—</div>;
      },
    },
  ];

  const paginationConfig = {
    current: pagination.current || 1,
    total: pagination.total,
    pageSize: pagination.pageSize,
    showSizeChanger: false,
    position: ["bottomRight"],
    onChange: (p) => fetchSessions(activeTab, p),
    showTotal: (total, range) => {
      let inputValue = "";
      const maxPages = Math.ceil(total / pagination.pageSize) || 1;

      const handleGoToPage = () => {
        const page = Number(inputValue);
        if (page >= 1 && page <= maxPages) {
          fetchSessions(activeTab, page);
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
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {viewMode === "VIEW" ? (
        <div className="space-y-6">
          {/* Top Bar with Back Button */}
          <div className="flex items-center justify-between">
            <div className="text-xl sm:text-2xl font-bold text-gray-800 flex items-center gap-2">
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

          {loadingDetail && !activeSession ? (
            <div className="py-20 flex justify-center items-center">
              <Spin size="large" tip="Loading session details..." />
            </div>
          ) : activeSession ? (
            <>
              {/* Modern, Compact Session Overview Hero Card */}
              <div className="bg-white rounded-2xl border border-gray-100 p-5 shadow-xs space-y-4">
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
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg sm:text-xl font-bold text-gray-800 m-0">
                          {activeSession.title || activeSession.course_name || "Tutoring Session"}
                        </h2>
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
                    {/* Refund Request Status or Button for COMPLETED Session */}
                    {activeSession.status === "COMPLETED" && (
                      activeSession.refund_request ? (
                        <Tag
                          color={
                            activeSession.refund_request.status === "APPROVED"
                              ? "success"
                              : activeSession.refund_request.status === "PENDING"
                              ? "orange"
                              : "error"
                          }
                          className="px-3 py-1 text-xs rounded-xl font-semibold m-0 flex items-center gap-1.5"
                        >
                          <WalletOutlined />
                          {activeSession.refund_request.status === "APPROVED"
                            ? `Refund Approved (+${activeSession.refund_request.refund_credits} credits)`
                            : activeSession.refund_request.status === "PENDING"
                            ? `Refund Pending (${activeSession.refund_request.requested_minutes}m / ${activeSession.refund_request.refund_credits} credits)`
                            : "Refund Request Rejected"}
                        </Tag>
                      ) : activeSession.can_request_refund !== false ? (
                        <Button
                          type="primary"
                          icon={<WalletOutlined />}
                          onClick={() => handleOpenRefundModal(activeSession)}
                          className="rounded-xl h-9 px-4 text-xs font-semibold bg-[#F59403] hover:bg-[#e08500] text-white border-none shadow-sm flex items-center gap-1.5"
                        >
                          Request Credit Refund
                        </Button>
                      ) : null
                    )}
                  </div>
                </div>

                {/* Compact Info Strip: 4 neat columns in less vertical space */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Tile 1: Status & Type */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 text-sm">
                      <CheckCircleOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Status & Type</div>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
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
                          className="rounded-md font-semibold text-xs m-0 capitalize"
                        >
                          ● {activeSession.status_display || activeSession.status}
                        </Tag>
                      </div>
                      <div className="text-[11px] text-gray-500 truncate mt-1 flex items-center gap-1 font-medium">
                        <span>
                          {(activeSession.session_type_display && activeSession.session_type_display.replace(/1:1/g, "1 on 1")) ||
                            (activeSession.session_type === "GROUP" ? "Group Session" : "1 on 1 Session")}
                        </span>
                        <span>•</span>
                        <span className="font-semibold text-gray-700">
                          {activeSession.completed_minutes !== null && activeSession.completed_minutes !== undefined
                            ? `${activeSession.completed_minutes}m`
                            : `${activeSession.scheduled_minutes || activeSession.duration_minutes || 60}m`}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Tile 2: Date & Time */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                      <CalendarOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Date & Time</div>
                      <div className="text-xs font-bold text-gray-800 truncate">
                        {dayjs(activeSession.start_at).format("DD MMM YYYY")}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate flex items-center gap-1 flex-wrap mt-0.5">
                        <span>{dayjs(activeSession.start_at).format("hh:mm A")} – {dayjs(activeSession.end_at).format("hh:mm A")}</span>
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
                      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Classroom Mode</div>
                      <div className="text-xs font-bold text-gray-800 truncate">
                        {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE"
                          ? "Online Class"
                          : "In-Person Classroom"}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {activeSession.session_mode === "ONLINE" || activeSession.mode === "ONLINE"
                          ? "Zoom Meeting"
                          : activeSession.location || "On-campus Facility"}
                      </div>
                    </div>
                  </div>

                  {/* Tile 4: Faculty */}
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                    <span className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0 text-sm">
                      <UserOutlined />
                    </span>
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Faculty</div>
                      <div className="text-xs font-bold text-gray-800 truncate">
                        {activeSession.faculty_name || "Assigned Faculty"}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {activeSession.faculty_email || "Faculty"}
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

              {/* Credit Refund Details Banner */}
              {activeSession.refund_request && (
                <div
                  className={`p-4 rounded-2xl border text-xs space-y-2.5 shadow-xs ${
                    activeSession.refund_request.status === "APPROVED"
                      ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                      : activeSession.refund_request.status === "PENDING"
                      ? "bg-amber-50/70 border-amber-200 text-amber-950"
                      : "bg-rose-50/70 border-rose-200 text-rose-950"
                  }`}
                >
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2 font-bold text-sm">
                      <WalletOutlined
                        className={
                          activeSession.refund_request.status === "APPROVED"
                            ? "text-emerald-600"
                            : activeSession.refund_request.status === "PENDING"
                            ? "text-[#F59403]"
                            : "text-rose-600"
                        }
                      />
                      <span>Credit Refund Request</span>
                      <Tag
                        color={
                          activeSession.refund_request.status === "APPROVED"
                            ? "success"
                            : activeSession.refund_request.status === "PENDING"
                            ? "orange"
                            : "error"
                        }
                        className="font-semibold text-[11px] rounded-md m-0"
                      >
                        {activeSession.refund_request.status}
                      </Tag>
                    </div>
                    <div className="text-gray-500 font-medium text-xs">
                      Submitted on {dayjs(activeSession.refund_request.created_at).format("DD MMM YYYY, hh:mm A")}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="bg-white/90 p-2.5 rounded-xl border border-gray-100">
                      <span className="text-gray-500 block text-[11px]">Requested Duration:</span>
                      <strong className="text-gray-800 text-xs">
                        {activeSession.refund_request.requested_minutes} minutes
                      </strong>
                    </div>
                    <div className="bg-white/90 p-2.5 rounded-xl border border-gray-100">
                      <span className="text-gray-500 block text-[11px]">Refund Credit Amount:</span>
                      <strong className="text-gray-800 text-xs">
                        {activeSession.refund_request.refund_credits} credits
                      </strong>
                    </div>
                    <div className="bg-white/90 p-2.5 rounded-xl border border-gray-100">
                      <span className="text-gray-500 block text-[11px]">Status:</span>
                      <strong className="text-gray-800 text-xs">
                        {activeSession.refund_request.status === "PENDING"
                          ? "Pending Admin Review"
                          : `${activeSession.refund_request.status} on ${dayjs(
                              activeSession.refund_request.decided_at
                            ).format("DD MMM YYYY")}`}
                      </strong>
                    </div>
                  </div>
                  <div className="pt-1">
                    <span className="text-gray-600 font-medium">Your Reason:</span>{" "}
                    <span className="text-gray-800">{activeSession.refund_request.reason}</span>
                  </div>
                  {activeSession.refund_request.admin_remarks && (
                    <div className="pt-0.5">
                      <span className="text-gray-600 font-medium">Admin Remarks:</span>{" "}
                      <span className="text-gray-800 font-medium">
                        {activeSession.refund_request.admin_remarks}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {/* Live Class Panel - Full Width with high visibility */}
              <LiveClassPanel
                session={activeSession}
                role="student"
                onSessionUpdated={async () => {
                  fetchSessions(activeTab, pagination.current);
                  try {
                    const res = await getSessionDetail(activeSession.id);
                    setActiveSession(res.data);
                  } catch (_) {}
                }}
              />

              {/* Participants / 1:1 Student Details Section */}
              {activeSession.session_type === "GROUP" ? (
                <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-bold text-gray-800 flex items-center gap-2">
                        <TeamOutlined className="text-[#F59403]" /> Enrolled Participants ({activeSession.participants?.length || 0})
                      </h3>
                      <p className="text-xs text-gray-500">Students participating in this group session</p>
                    </div>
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
                            <div className="flex items-center gap-2 mt-2">
                              <Tag color={p.status === "BOOKED" ? "success" : "default"} className="text-xs rounded-md">
                                {p.status}
                              </Tag>
                              <span className="text-xs text-gray-500">
                                Charged: <strong>{p.credits_charged}</strong> credits
                              </span>
                            </div>
                          </div>
                        </div>
                      ))
                    ) : (
                      <div className="col-span-full py-8 text-center">
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description="No participants enrolled in this group session yet."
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
                        <div className="text-xs text-gray-600 pt-1">
                          Credits charged: <strong>{activeSession.participants[0].credits_charged ?? 60}</strong> credits
                        </div>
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
      ) : (
        <>
          {/* Header & Balance Banner */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            {isOneToOne ? (
              <>
                <CalendarOutlined className="text-[#0071BC]" /> Tutoring Sessions
              </>
            ) : (
              <>
                <TeamOutlined className="text-[#0071BC]" /> Group Tutoring Sessions
              </>
            )}
          </h1>
          <p className="text-sm text-gray-500" suppressHydrationWarning>
            {isOneToOne
              ? "Book and manage your 1 on 1 tutoring sessions and participate in group classes."
              : "View your enrolled group class schedule, attend live classes, and access session materials."}
          </p>
        </div>

        <div suppressHydrationWarning>
          {isOneToOne ? (
            <div className="flex items-center gap-4">
              {/* Credit Balance Card */}
              <Card className="rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-indigo-50 shadow-sm py-1 px-3" suppressHydrationWarning>
                <div className="flex items-center gap-3" suppressHydrationWarning>
                  <div className="w-10 h-10 rounded-xl bg-[#0071BC] text-white flex items-center justify-center text-lg shadow-sm">
                    <WalletOutlined />
                  </div>
                  <div suppressHydrationWarning>
                    <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider" suppressHydrationWarning>
                      Credit Balance
                    </div>
                    <div className="text-xl font-bold text-gray-900 leading-none" suppressHydrationWarning>
                      <span suppressHydrationWarning>{balance}</span> <span className="text-xs font-medium text-gray-500">credits</span>
                    </div>
                  </div>
                </div>
              </Card>

              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={handleOpenBookModal}
                className="bg-[#f59403] hover:bg-[#e08500] text-white rounded-xl h-11 px-5 font-medium shadow-sm transition border-none"
              >
                Session Schedule
              </Button>
            </div>
          ) : (
            ENABLE_REQUEST_MODULE && (
              <div className="flex items-center gap-3">
                <Button
                  icon={<PullRequestOutlined />}
                  onClick={handleOpenReq1to1Modal}
                  className="rounded-xl h-11 px-4 font-medium transition"
                >
                  Request 1 on 1 Tutoring
                </Button>
              </div>
            )
          )}
        </div>
      </div>

      <SessionFilterBar
        activeTab={mainTab}
        role="STUDENT"
        monthValue={monthValue}
        onMonthChange={setMonthValue}
        facultyId={facultyId}
        onFacultyChange={setFacultyId}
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

      {/* Overview & Sessions Tabs */}
      <Card className="rounded-2xl shadow-sm border border-gray-100 p-0 overflow-hidden">
        <Tabs
          activeKey={mainTab}
          onChange={setMainTab}
          size="middle"
          className="px-4 py-2"
          items={[
            {
              key: "overview",
              label: <span className="font-semibold px-1">Overview</span>,
              children: (
                <SessionOverviewTab
                  role="STUDENT"
                  monthValue={monthValue}
                  facultyId={facultyId}
                  onFilterOptionsLoaded={setFilterOptions}
                />
              ),
            },
            {
              key: "sessions",
              label: <span className="font-semibold px-1">Sessions</span>,
              children: (
                <div>
      {/* Sessions Table (All / Single / Recurring Groups) */}
      {(() => {
          const sortedSessions = sortSessionsTodayUpcomingFirst(sessions);
          const allSessions = sortedSessions;
          const singleSessions = sortedSessions.filter((x) => !seriesMap[x.id]);
          const recurringSessions = sortedSessions.filter((x) => Boolean(seriesMap[x.id]));
          const recurringGroupCount = new Set(recurringSessions.map((x) => seriesMap[x.id]?.series_id)).size;

          const allCount = tabCounts?.all ?? pagination.total ?? allSessions.length;
          const singleCount = tabCounts?.single ?? singleSessions.length;
          const recurringCount = tabCounts?.recurring ?? recurringGroupCount;

          return (
            <div className="mt-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
                    <button
                      type="button"
                      onClick={() => setSessionListView("ALL")}
                      className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${
                        sessionListView === "ALL"
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      All Sessions ({allCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionListView("SINGLE")}
                      className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${
                        sessionListView === "SINGLE"
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Single Sessions ({singleCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionListView("RECURRING")}
                      className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition ${
                        sessionListView === "RECURRING"
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "text-gray-600 hover:text-gray-900"
                      }`}
                    >
                      Recurring Sessions ({recurringCount})
                    </button>
                </div>

                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-semibold text-amber-900 shadow-xs">
                  <span className="w-3.5 h-3.5 rounded bg-amber-200 border border-amber-500 inline-block" />
                  <span>Today</span>
                </div>
              </div>

              {sessionListView === "RECURRING" ? (
                <RecurringSessionsGroupTable
                  sessions={recurringSessions}
                  seriesMap={seriesMap}
                  loading={loadingSessions}
                  role="student"
                  pagination={paginationConfig}
                  onViewSession={handleOpenSessionView}
                  onCancelSession={handleCancelClick}
                  onViewSeries={(sid) => setSeriesModalId(sid)}
                />
              ) : (
                <Table
                  dataSource={sortedSessions}
                  columns={columns}
                  rowKey="id"
                  loading={loadingSessions}
                  size="small"
                  rowClassName={getSessionRowClassName}
                  className={`tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!px-1.5 [&_.ant-table-thead>tr>th]:!py-1.5 [&_.ant-table-thead>tr>th]:!px-1.5 [&_.ant-table]:!text-xs [&_.ant-table-thead>tr>th]:!font-semibold [&_.ant-table-thead>tr>th]:!text-gray-800${SESSION_TABLE_ROW_CLASS_OVERRIDES}`}
                  pagination={paginationConfig}
                  locale={{
                    emptyText: (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description={
                          isOneToOne
                            ? "You have no sessions scheduled yet."
                            : "You have no group sessions scheduled yet."
                        }
                      />
                    ),
                  }}
                />
              )}
            </div>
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
                  role="STUDENT"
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
      </>
      )}

      {/* 1:1 Session Schedule Modal (Available only for 1:1 students) */}
      {isOneToOne && (
        <SessionScheduleModal
          open={isBookModalOpen}
          onCancel={() => setIsBookModalOpen(false)}
          onSuccess={() => {
            fetchCredits();
            fetchSessions(activeTab, 1);
          }}
          role="student"
          studentUser={studentUserForModal}
          initialSessionType="ONE_TO_ONE"
        />
      )}

      {/* Request 1:1 Tutoring Modal (Group student) */}
      {ENABLE_REQUEST_MODULE && (
        <Modal
          title={
            <div className="text-base font-bold text-gray-800 flex items-center gap-2">
              <PullRequestOutlined className="text-[#0071BC]" /> Request 1 on 1 Tutoring Privileges
            </div>
          }
          open={req1to1ModalOpen}
          onCancel={() => setReq1to1ModalOpen(false)}
          onOk={handleSubmitReq1to1}
          confirmLoading={submittingReq1to1}
          okText="Submit Request"
          okButtonProps={{ className: "bg-[#f59403] hover:bg-[#e08500] text-white border-none" }}
          destroyOnClose
          className="rounded-2xl"
        >
          <div className="space-y-4 py-2">
            <p className="text-xs text-gray-600">
              Submit a request to enable 1 on 1 tutoring sessions for your enrolled course. Upon Admin approval, your 1 on 1 access will be activated with opening credits.
            </p>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Select Course Subject:</label>
              <Select
                placeholder="Select course subject..."
                value={reqCsId}
                onChange={(v) => setReqCsId(v)}
                className="w-full"
                options={groupCourses.map((item) => ({
                  value: item.id || item.course_subject_id || item.value,
                  label: item.label || `${item.course_name} - ${item.subject_name}`,
                }))}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Note for Admin (Optional):</label>
              <TextArea
                rows={3}
                placeholder="Explain why you would like 1 on 1 tutoring access..."
                value={reqNote}
                onChange={(e) => setReqNote(e.target.value)}
                maxLength={500}
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Request Credit Refund Modal */}
      <Modal
        title={
          <div className="text-base font-bold text-gray-800 flex items-center gap-2">
            <WalletOutlined className="text-[#F59403]" /> Request Credit Refund
          </div>
        }
        open={refundModalVisible}
        onCancel={() => !refundSubmitting && setRefundModalVisible(false)}
        footer={null}
        destroyOnClose
        centered
        className="rounded-2xl"
      >
        {refundTargetSession && (
          <div className="space-y-4 my-2">
            {/* Session Details Card */}
            <div className="bg-amber-50/50 border border-amber-200/80 rounded-xl p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-gray-800 text-sm">
                  {refundTargetSession.course_name} — {refundTargetSession.subject_name}
                </span>
                <Tag
                  color={refundTargetSession.session_type === "GROUP" ? "purple" : "blue"}
                  className="font-medium rounded-md m-0"
                >
                  {refundTargetSession.session_type === "GROUP" ? "Group Session" : "1 on 1 Session"}
                </Tag>
                {refundTargetSession.id && (
                  <Tag className="rounded-md font-medium text-xs bg-gray-50 border-gray-200 text-gray-600 m-0">
                    {refundTargetSession.title || refundTargetSession.course_name || "Tutoring Session"}
                  </Tag>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 text-gray-600 pt-1">
                <div>
                  <span className="text-gray-500">Faculty:</span>{" "}
                  <strong>{refundTargetSession.faculty_name}</strong>
                </div>
                <div>
                  <span className="text-gray-500">Date:</span>{" "}
                  <strong>{dayjs(refundTargetSession.start_at).format("DD MMM YYYY")}</strong>
                </div>
                <div>
                  <span className="text-gray-500">Original Duration:</span>{" "}
                  <strong>{refundTargetSession.duration_minutes || 60} mins</strong>
                </div>
                <div>
                  <span className="text-gray-500">Credits Charged:</span>{" "}
                  <strong>
                    {refundTargetSession.participants?.[0]?.credits_charged ?? (refundTargetSession.duration_minutes || 60)} credits
                  </strong>
                </div>
              </div>
            </div>

            <p className="text-xs text-gray-600">
              If you experienced technical issues, faculty arrived late, or session time was wasted, you can request a credit refund for the unused duration.
            </p>

            {/* Requested Minutes Input */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Requested Refund Minutes: <span className="text-red-500">*</span>
              </label>
              <div className="flex items-center gap-3">
                <InputNumber
                  min={1}
                  max={refundTargetSession.duration_minutes || 60}
                  value={refundMinutes}
                  onChange={handleRefundMinutesChange}
                  className="w-36 rounded-lg"
                  addonAfter="mins"
                />
                {/* Quick preset buttons */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[15, 30, 45, refundTargetSession.duration_minutes || 60]
                    .filter((v, i, a) => v <= (refundTargetSession.duration_minutes || 60) && a.indexOf(v) === i)
                    .map((preset) => (
                      <Button
                        key={preset}
                        size="small"
                        onClick={() => handleRefundMinutesChange(preset)}
                        className={`text-xs rounded-lg ${
                          refundMinutes === preset
                            ? "bg-amber-100 text-[#F59403] border-[#F59403] font-semibold"
                            : ""
                        }`}
                      >
                        {preset === (refundTargetSession.duration_minutes || 60)
                          ? `Full (${preset}m)`
                          : `${preset}m`}
                      </Button>
                    ))}
                </div>
              </div>
            </div>

            {/* Corresponding Credit Amount Calculation Box */}
            <div className="bg-gradient-to-r from-amber-50 to-orange-50/50 border border-amber-200/90 rounded-xl p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <WalletOutlined className="text-[#F59403] text-lg" />
                <div>
                  <div className="text-xs font-semibold text-gray-700">Calculated Credit Refund</div>
                  <div className="text-[11px] text-gray-500">Based on requested minutes & session cost rule</div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xl font-extrabold text-[#F59403]">
                  {refundCredits} Credits
                </div>
                <div className="text-[10px] text-gray-500 font-medium">To be refunded</div>
              </div>
            </div>

            {/* Reason / Explanation */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Reason / Explanation: <span className="text-red-500">*</span>
              </label>
              <Input.TextArea
                rows={3}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Please explain why you are requesting a refund (e.g. faculty was 20 minutes late, audio disconnection during the second half, early wrap-up)..."
                maxLength={600}
                showCount
                className="rounded-xl text-xs"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button
                onClick={() => setRefundModalVisible(false)}
                disabled={refundSubmitting}
                className="rounded-xl"
              >
                Cancel
              </Button>
              <Button
                type="primary"
                loading={refundSubmitting}
                onClick={handleConfirmRefundSubmit}
                className="bg-[#F59403] hover:bg-[#e08500] text-white border-none rounded-xl font-semibold px-5"
              >
                Submit Refund Request
              </Button>
            </div>
          </div>
        )}
      </Modal>
      <SeriesDetailModal
        open={Boolean(seriesModalId)}
        seriesId={seriesModalId}
        onClose={() => setSeriesModalId(null)}
      />
    </div>
  );
}
