import axios from "axios";
import {
  HOMEWORK_ATTACHMENT_DELETE,
  HOMEWORK_ATTACHMENTS,
  HOMEWORK_CALENDAR,
  HOMEWORK_DASHBOARD_SUMMARY,
  HOMEWORK_DETAIL,
  HOMEWORK_DUPLICATE,
  HOMEWORK_LIST,
  HOMEWORK_META,
  HOMEWORK_REMIND,
  HOMEWORK_STATUS,
  HOMEWORK_SUBMISSION_GRADE,
  HOMEWORK_SUBMISSION_RESUBMIT,
  HOMEWORK_SUBMIT,
} from "../constants/apiConstants";

export const MAX_HOMEWORK_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB

const getCsrfHeaders = () => {
  const token =
    typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

const reqConfig = (extra = {}) => {
  const { headers: extraHeaders, ...rest } = extra;
  return {
    withCredentials: true,
    ...rest,
    headers: { ...getCsrfHeaders(), ...(extraHeaders || {}) },
  };
};

export const getHomeworkMeta = () => axios.get(HOMEWORK_META, reqConfig());

export const getHomeworkList = (params = {}) =>
  axios.get(HOMEWORK_LIST, reqConfig({ params }));

export const getHomeworkDetail = (hwId) =>
  axios.get(HOMEWORK_DETAIL(hwId), reqConfig());

export const createHomework = (formData) =>
  axios.post(
    HOMEWORK_LIST,
    formData,
    reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
  );

export const updateHomework = (hwId, payload) => {
  const isFormData = typeof FormData !== "undefined" && payload instanceof FormData;
  return axios.patch(
    HOMEWORK_DETAIL(hwId),
    payload,
    isFormData
      ? reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
      : reqConfig()
  );
};

export const deleteHomework = (hwId) =>
  axios.delete(HOMEWORK_DETAIL(hwId), reqConfig());

export const changeHomeworkStatus = (hwId, action) =>
  axios.post(HOMEWORK_STATUS(hwId), { action }, reqConfig());

export const duplicateHomework = (hwId) =>
  axios.post(HOMEWORK_DUPLICATE(hwId), {}, reqConfig());

export const sendHomeworkReminder = (hwId, includeParents = false, studentIds = null) => {
  const payload = { include_parents: includeParents };
  if (Array.isArray(studentIds) && studentIds.length > 0) {
    payload.student_ids = studentIds;
  }
  return axios.post(HOMEWORK_REMIND(hwId), payload, reqConfig());
};

export const uploadHomeworkAttachments = (hwId, formData) =>
  axios.post(
    HOMEWORK_ATTACHMENTS(hwId),
    formData,
    reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
  );

export const deleteHomeworkAttachment = (attId) =>
  axios.delete(HOMEWORK_ATTACHMENT_DELETE(attId), reqConfig());

export const submitHomework = (hwId, formData) =>
  axios.post(
    HOMEWORK_SUBMIT(hwId),
    formData,
    reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
  );

export const gradeHomeworkSubmission = (subId, formData) =>
  axios.post(
    HOMEWORK_SUBMISSION_GRADE(subId),
    formData,
    reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
  );

export const requestHomeworkResubmission = (subId, payload) => {
  const isFormData = typeof FormData !== "undefined" && payload instanceof FormData;
  return axios.post(
    HOMEWORK_SUBMISSION_RESUBMIT(subId),
    isFormData ? payload : { evaluation_feedback: payload },
    isFormData
      ? reqConfig({ headers: { "Content-Type": "multipart/form-data" } })
      : reqConfig()
  );
};

export const getHomeworkDashboardSummary = () =>
  axios.get(HOMEWORK_DASHBOARD_SUMMARY, reqConfig());

export const getHomeworkCalendarEvents = (params = {}) =>
  axios.get(HOMEWORK_CALENDAR, reqConfig({ params }));
