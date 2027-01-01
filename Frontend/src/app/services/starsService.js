import axios from "axios";
import {
  STARS_AWARD_STATUS,
  STARS_CHILDREN,
  STARS_CHILD_DETAIL,
  STARS_CHILD_ENTRIES,
  STARS_ME,
  STARS_ME_ENTRIES,
  STARS_ME_TOP_SCORERS_HISTORY,
  STARS_RULES,
  STARS_RULES_RESET,
  STARS_STUDENTS,
  STARS_STUDENT_ADJUST,
  STARS_STUDENT_DETAIL,
  STARS_STUDENT_ENTRIES,
  STARS_TOP_SCORERS,
  STARS_TOP_SCORERS_HISTORY,
  STARS_STUDENT_REDEMPTIONS,
  STARS_CHILD_REDEMPTIONS,
  STARS_CHILD_TOP_SCORERS_HISTORY,
  STARS_ADMIN_REDEMPTIONS,
  STARS_ADMIN_REDEMPTION_REVIEW,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token =
    typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

export const getMyStars = () =>
  axios.get(STARS_ME, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getMyStarEntries = (params = {}) =>
  axios.get(STARS_ME_ENTRIES, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStarAwardStatus = (params = {}) =>
  axios.get(STARS_AWARD_STATUS, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getParentChildrenStars = () =>
  axios.get(STARS_CHILDREN, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getParentChildStars = (studentId) =>
  axios.get(STARS_CHILD_DETAIL(studentId), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getParentChildStarEntries = (studentId, params = {}) =>
  axios.get(STARS_CHILD_ENTRIES(studentId), {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStaffStudentsStars = (params = {}) =>
  axios.get(STARS_STUDENTS, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStaffStudentStars = (studentId) =>
  axios.get(STARS_STUDENT_DETAIL(studentId), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStaffStudentStarEntries = (studentId, params = {}) =>
  axios.get(STARS_STUDENT_ENTRIES(studentId), {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const adjustStudentStars = (studentId, payload) =>
  axios.post(STARS_STUDENT_ADJUST(studentId), payload, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStarRules = () =>
  axios.get(STARS_RULES, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const updateStarRules = (payload) =>
  axios.put(STARS_RULES, payload, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getTopScorerBoard = (params = {}) =>
  axios.get(STARS_TOP_SCORERS, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getAdminTopScorerWeeklyHistory = (params = {}) =>
  axios.get(STARS_TOP_SCORERS_HISTORY, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getMyTopScorerWeeklyHistory = (params = {}) =>
  axios.get(STARS_ME_TOP_SCORERS_HISTORY, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getParentChildTopScorerWeeklyHistory = (studentId, params = {}) =>
  axios.get(STARS_CHILD_TOP_SCORERS_HISTORY(studentId), {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getMyRedemptions = () =>
  axios.get(STARS_STUDENT_REDEMPTIONS, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const requestStarRedemption = (payload = {}) =>
  axios.post(STARS_STUDENT_REDEMPTIONS, payload, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getParentChildRedemptions = (studentId) =>
  axios.get(STARS_CHILD_REDEMPTIONS(studentId), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getStaffRedemptions = (params = {}) =>
  axios.get(STARS_ADMIN_REDEMPTIONS, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const resetStarRules = (payload = {}) =>
  axios.post(STARS_RULES_RESET, payload, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const reviewStarRedemption = (redemptionId, payload) =>
  axios.post(STARS_ADMIN_REDEMPTION_REVIEW(redemptionId), payload, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
