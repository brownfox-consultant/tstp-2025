import axios from "axios";
import {
  TUTORING_CREDITS_ME,
  TUTORING_CREDITS_ME_SUMMARY,
  TUTORING_CREDITS_ME_CYCLES,
  TUTORING_CREDITS_STUDENTS,
  TUTORING_CREDITS_STUDENT_SUMMARY,
  TUTORING_CREDITS_STUDENT_CYCLES,
  TUTORING_CREDITS_ADJUST,
  TUTORING_BOOKABLE_OPTIONS,
  TUTORING_SESSIONS,
  TUTORING_BASE_URL,
  TUTORING_GROUP_SESSIONS,
  TUTORING_GROUP_SESSIONS_AVAILABLE,
  TUTORING_ELIGIBLE_STUDENTS,
  TUTORING_REQUESTS,
  TUTORING_REQUESTS_PENDING_COUNT,
  TUTORING_REQUESTABLE_SUBJECTS,
  TUTORING_FACULTY_SLOTS,
  TUTORING_FIND_AVAILABLE_FACULTY,
  TUTORING_SESSION_CONFLICTS,
  TUTORING_CALENDAR,
  TUTORING_SCHEDULABLE_STUDENTS,
  TUTORING_SESSION_RESCHEDULE,
  TUTORING_SESSION_REMINDERS,
  TUTORING_SERIES_PREVIEW,
  TUTORING_SERIES,
  TUTORING_SERIES_DETAIL,
  TUTORING_SERIES_LOOKUP,
} from "../constants/apiConstants";
import { handleAPIError } from "@/utils/utils";

const getCsrfHeaders = () => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

export const getMyCredits = (pageOrParams = 1, pageSize = 10) => {
  const params =
    typeof pageOrParams === "object" && pageOrParams !== null
      ? pageOrParams
      : { page: pageOrParams, page_size: pageSize };
  return axios.get(TUTORING_CREDITS_ME, {
    params,
    withCredentials: true,
  });
};

export const getMyCreditSummary = (params = {}) => {
  return axios.get(TUTORING_CREDITS_ME_SUMMARY, {
    params,
    withCredentials: true,
  });
};

export const getMyCreditCycles = (params = {}) => {
  return axios.get(TUTORING_CREDITS_ME_CYCLES, {
    params,
    withCredentials: true,
  });
};

export const getStudentsCredits = (search = "", page = 1, pageSize = 10) => {
  return axios.get(TUTORING_CREDITS_STUDENTS, {
    params: { search, page, page_size: pageSize },
    withCredentials: true,
  });
};

export const getStudentCreditSummary = (studentId, period = "CURRENT_CYCLE") => {
  return axios.get(TUTORING_CREDITS_STUDENT_SUMMARY(studentId), {
    params: { period },
    withCredentials: true,
  });
};

export const getStudentCreditCycles = (studentId, page = 1, pageSize = 10) => {
  return axios.get(TUTORING_CREDITS_STUDENT_CYCLES(studentId), {
    params: { page, page_size: pageSize },
    withCredentials: true,
  });
};

export const getStudentLedger = (studentId, page = 1, pageSize = 10, search = "", type = "") => {
  const params = { page, page_size: pageSize };
  if (search) params.search = search;
  if (type && type !== "ALL") params.type = type;
  return axios.get(`${TUTORING_BASE_URL}credits/students/${studentId}/ledger/`, {
    params,
    withCredentials: true,
  });
};

export const exportStudentLedger = (studentId, params = {}) => {
  return axios.get(`${TUTORING_BASE_URL}credits/students/${studentId}/ledger/`, {
    params: { ...params, export: "csv" },
    responseType: "blob",
    withCredentials: true,
  });
};

export const exportBulkStudentLedger = (params = {}) => {
  const { student_ids, search } = params;
  const queryParams = { export: "excel" };
  if (student_ids && student_ids.length > 0) {
    queryParams.student_ids = Array.isArray(student_ids) ? student_ids.join(",") : student_ids;
  }
  if (search) {
    queryParams.search = search;
  }
  return axios.get(`${TUTORING_BASE_URL}credits/students/export/`, {
    params: queryParams,
    responseType: "blob",
    withCredentials: true,
  });
};

export const adjustCredits = (payload) => {
  return axios.post(TUTORING_CREDITS_ADJUST, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getBookableOptions = () => {
  return axios.get(TUTORING_BOOKABLE_OPTIONS, {
    withCredentials: true,
  });
};

export const bookSession = (payload) => {
  return axios.post(TUTORING_SESSIONS, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getSessions = (params = {}) => {
  return axios.get(TUTORING_SESSIONS, {
    params,
    withCredentials: true,
  });
};

export const getSessionReminders = () => {
  return axios.get(TUTORING_SESSION_REMINDERS, {
    withCredentials: true,
  });
};

export const getSessionDetail = (sessionId) => {
  return axios.get(`${TUTORING_SESSIONS}${sessionId}/`, {
    withCredentials: true,
  });
};

export const cancelSession = (sessionId, payload = {}) => {
  return axios.post(`${TUTORING_SESSIONS}${sessionId}/cancel/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const createGroupSession = (payload) => {
  return axios.post(TUTORING_GROUP_SESSIONS, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getAvailableGroupSessions = (params = {}) => {
  return axios.get(TUTORING_GROUP_SESSIONS_AVAILABLE, {
    params,
    withCredentials: true,
  });
};

export const addSessionParticipant = (sessionId, payload) => {
  return axios.post(`${TUTORING_SESSIONS}${sessionId}/participants/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const removeSessionParticipant = (sessionId, studentId, scope = null) => {
  const params = scope ? { scope } : undefined;
  return axios.delete(`${TUTORING_SESSIONS}${sessionId}/participants/${studentId}/`, {
    params,
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getEligibleStudents = (paramsOrSessionId, q = "", duration = null) => {
  let params = {};
  if (typeof paramsOrSessionId === "object" && paramsOrSessionId !== null) {
    params = { ...paramsOrSessionId };
  } else {
    params = { session_id: paramsOrSessionId, q };
    if (duration) {
      params.duration_minutes = duration;
    }
  }
  return axios.get(TUTORING_ELIGIBLE_STUDENTS, {
    params,
    withCredentials: true,
  });
};

export const getRequests = (params = {}) => {
  return axios.get(TUTORING_REQUESTS, {
    params,
    withCredentials: true,
  });
};

export const createRequest = (payload) => {
  return axios.post(TUTORING_REQUESTS, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getPendingRequestCount = () => {
  return axios.get(TUTORING_REQUESTS_PENDING_COUNT, {
    withCredentials: true,
  });
};

export const approveRequest = (requestId, payload = {}) => {
  return axios.post(`${TUTORING_REQUESTS}${requestId}/approve/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const rejectRequest = (requestId, payload = {}) => {
  return axios.post(`${TUTORING_REQUESTS}${requestId}/reject/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const cancelRequest = (requestId) => {
  return axios.post(`${TUTORING_REQUESTS}${requestId}/cancel/`, {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getRequestableCourseSubjects = () => {
  return axios.get(TUTORING_REQUESTABLE_SUBJECTS, {
    withCredentials: true,
  });
};

export const getFacultySlots = (params = {}) => {
  return axios.get(TUTORING_FACULTY_SLOTS, {
    params,
    withCredentials: true,
  });
};

export const findAvailableFaculty = (params = {}) => {
  return axios.get(TUTORING_FIND_AVAILABLE_FACULTY, {
    params,
    withCredentials: true,
  });
};

export const getSessionConflicts = (facultyId = null) => {
  const params = {};
  if (facultyId) params.faculty_id = facultyId;
  return axios.get(TUTORING_SESSION_CONFLICTS, {
    params,
    withCredentials: true,
  });
};

export const getTutoringCalendar = (params = {}) => {
  return axios.get(TUTORING_CALENDAR, {
    params,
    withCredentials: true,
  });
};

export const getSchedulableStudents = (params = {}) => {
  return axios.get(TUTORING_SCHEDULABLE_STUDENTS, {
    params,
    withCredentials: true,
  });
};

export const rescheduleSession = (sessionId, payload = {}) => {
  return axios.patch(TUTORING_SESSION_RESCHEDULE(sessionId), payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

// ==========================================
// Session Credit Refund Requests
// ==========================================

export const estimateSessionRefund = (sessionId, minutes, studentId = null) => {
  const params = {};
  if (minutes !== undefined && minutes !== null) params.minutes = minutes;
  if (studentId) params.student_id = studentId;
  return axios.get(`${TUTORING_BASE_URL}sessions/${sessionId}/refund-estimate/`, {
    params,
    withCredentials: true,
  });
};

export const requestSessionRefund = (payload) => {
  return axios.post(`${TUTORING_BASE_URL}refund-requests/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getRefundRequests = (params = {}) => {
  return axios.get(`${TUTORING_BASE_URL}refund-requests/`, {
    params,
    withCredentials: true,
  });
};

export const decideRefundRequest = (requestId, payload) => {
  return axios.post(`${TUTORING_BASE_URL}refund-requests/${requestId}/decide/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const adjustSessionMinutes = (sessionId, payload) => {
  return axios.post(`${TUTORING_BASE_URL}sessions/${sessionId}/adjust-minutes/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getSessionMinutesHistory = (sessionId) => {
  return axios.get(`${TUTORING_BASE_URL}sessions/${sessionId}/minutes-history/`, {
    withCredentials: true,
  });
};

export const reconcileSessionZoom = (sessionId, payload = {}) => {
  return axios.post(`${TUTORING_BASE_URL}sessions/${sessionId}/reconcile-zoom/`, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

// ==========================================
// Recurring Series (Module K)
// ==========================================

export const previewSeries = (payload) => {
  return axios.post(TUTORING_SERIES_PREVIEW, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const createSeries = (payload) => {
  return axios.post(TUTORING_SERIES, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getSeriesDetail = (seriesId) => {
  return axios.get(TUTORING_SERIES_DETAIL(seriesId), {
    withCredentials: true,
  });
};

export const lookupSeriesForSessions = (sessionIds = []) => {
  if (!sessionIds || sessionIds.length === 0) {
    return Promise.resolve({ data: {} });
  }
  return axios.get(TUTORING_SERIES_LOOKUP, {
    params: { session_ids: sessionIds.join(",") },
    withCredentials: true,
  });
};

export const getCourseSubjectTopics = (courseSubjectId) => {
  return axios.get(`${TUTORING_BASE_URL}topics/`, {
    params: { course_subject_id: courseSubjectId },
    withCredentials: true,
  });
};

export const getSessionOverview = (params = {}) => {
  return axios.get(`${TUTORING_BASE_URL}sessions/overview/`, {
    params,
    withCredentials: true,
  });
};

export const exportSessionAnalytics = (params = {}) => {
  return axios.get(`${TUTORING_BASE_URL}sessions/analytics/export/`, {
    params,
    responseType: "blob",
    withCredentials: true,
  });
};




