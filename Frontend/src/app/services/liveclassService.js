import axios from "axios";
import {
  LIVECLASS_SESSION_LIVE,
  LIVECLASS_SESSION_START,
  LIVECLASS_SESSION_JOIN,
  LIVECLASS_SESSION_END,
  LIVECLASS_SESSION_RETRY,
  TUTORING_SESSION_COMPLETE,
  LIVECLASS_RECORDING_PLAY,
  LIVECLASS_RECORDING_STREAM,
  LIVECLASS_RECORDING_TRANSCRIPT,
  LIVECLASS_RECORDING_RETRY,
  LIVECLASS_AI_SETTINGS,
  LIVECLASS_SESSION_SUMMARY,
  LIVECLASS_SESSION_SUMMARY_REGENERATE,
  LIVECLASS_SESSION_ATTENDANCE_REOPEN,
  LIVECLASS_SESSION_ATTENDANCE_RESET_LOCK,
  LIVECLASS_SESSION_ATTENDANCE_LOG,
  LIVECLASS_STUDENT_RECORDINGS,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

export const getSessionLive = (sessionId) => {
  return axios.get(LIVECLASS_SESSION_LIVE(sessionId), {
    withCredentials: true,
  });
};

export const startSession = (sessionId) => {
  return axios.post(LIVECLASS_SESSION_START(sessionId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const joinSession = (sessionId) => {
  return axios.get(LIVECLASS_SESSION_JOIN(sessionId), {
    withCredentials: true,
  });
};

export const endSession = (sessionId) => {
  return axios.post(LIVECLASS_SESSION_END(sessionId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const retryZoomMeeting = (sessionId) => {
  return axios.post(LIVECLASS_SESSION_RETRY(sessionId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const completeSession = (sessionId) => {
  return axios.post(TUTORING_SESSION_COMPLETE(sessionId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getRecordingPlay = (recordingId) => {
  return axios.get(LIVECLASS_RECORDING_PLAY(recordingId), {
    withCredentials: true,
  });
};

export const getRecordingTranscript = (recordingId) => {
  return axios.get(LIVECLASS_RECORDING_TRANSCRIPT(recordingId), {
    withCredentials: true,
  });
};

export const retryRecordingDownload = (recordingId) => {
  return axios.post(LIVECLASS_RECORDING_RETRY(recordingId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getAISummarySettings = () => {
  return axios.get(LIVECLASS_AI_SETTINGS, {
    withCredentials: true,
  });
};

export const updateAISummarySettings = (data) => {
  return axios.put(LIVECLASS_AI_SETTINGS, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getSessionSummary = (sessionId) => {
  return axios.get(LIVECLASS_SESSION_SUMMARY(sessionId), {
    withCredentials: true,
  });
};

export const regenerateSessionSummary = (sessionId) => {
  return axios.post(LIVECLASS_SESSION_SUMMARY_REGENERATE(sessionId), {}, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const reopenLiveSession = (sessionId, reason) => {
  return axios.post(LIVECLASS_SESSION_ATTENDANCE_REOPEN(sessionId), { reason }, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const resetAttendanceLock = (sessionId, userId, reason) => {
  return axios.post(LIVECLASS_SESSION_ATTENDANCE_RESET_LOCK(sessionId), { user_id: userId, reason }, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getSessionAttendanceLog = (sessionId) => {
  return axios.get(LIVECLASS_SESSION_ATTENDANCE_LOG(sessionId), {
    withCredentials: true,
  });
};

export const getStudentRecordings = (params = {}) => {
  return axios.get(LIVECLASS_STUDENT_RECORDINGS, {
    params,
    withCredentials: true,
  });
};


