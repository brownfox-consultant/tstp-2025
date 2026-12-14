import axios from "axios";
import {
  AVAILABILITY_BASE_URL,
  AVAILABILITY_WORKING_HOURS,
  AVAILABILITY_LEAVES,
  AVAILABILITY_HOLIDAYS,
  AVAILABILITY_STUDENTS,
  AVAILABILITY_STUDENT_WORKING_HOURS,
  AVAILABILITY_STUDENT_LEAVES,
  AVAILABILITY_STUDENT_VALIDATE,
  AVAILABILITY_STUDENT_SLOTS,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

export const getFacultyList = () => {
  return axios.get(`${AVAILABILITY_BASE_URL}faculty/`, {
    withCredentials: true,
  });
};

export const getWorkingHours = (facultyId = null, dateStr = null) => {
  const params = {};
  if (facultyId) params.faculty_id = facultyId;
  if (dateStr) params.date = dateStr;
  return axios.get(AVAILABILITY_WORKING_HOURS, {
    params,
    withCredentials: true,
  });
};

export const updateWorkingHours = (ranges, facultyId = null) => {
  const payload = { ranges };
  if (facultyId) payload.faculty_id = facultyId;
  return axios.put(AVAILABILITY_WORKING_HOURS, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getLeaves = (facultyId = null, fromDate = null, toDate = null, page = 1, pageSize = 10) => {
  const params = { page, page_size: pageSize };
  if (facultyId) params.faculty_id = facultyId;
  if (fromDate) params.from = fromDate;
  if (toDate) params.to = toDate;
  return axios.get(AVAILABILITY_LEAVES, {
    params,
    withCredentials: true,
  });
};

export const createLeave = (data) => {
  return axios.post(AVAILABILITY_LEAVES, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const updateLeave = (leaveId, data) => {
  return axios.patch(`${AVAILABILITY_LEAVES}${leaveId}/`, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const deleteLeave = (leaveId) => {
  return axios.delete(`${AVAILABILITY_LEAVES}${leaveId}/`, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getHolidays = () => {
  return axios.get(AVAILABILITY_HOLIDAYS, {
    withCredentials: true,
  });
};

export const createHoliday = (data) => {
  return axios.post(AVAILABILITY_HOLIDAYS, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const deleteHoliday = (holidayId) => {
  return axios.delete(`${AVAILABILITY_HOLIDAYS}${holidayId}/`, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

// ======================== Student Availability ========================

export const getStudentList = (courseId = null) => {
  const params = {};
  if (courseId) params.course_id = courseId;
  return axios.get(AVAILABILITY_STUDENTS, {
    params,
    withCredentials: true,
  });
};

export const getStudentWorkingHours = (studentId = null, dateStr = null) => {
  const params = {};
  if (studentId) params.student_id = studentId;
  if (dateStr) params.date = dateStr;
  return axios.get(AVAILABILITY_STUDENT_WORKING_HOURS, {
    params,
    withCredentials: true,
  });
};

export const updateStudentWorkingHours = (ranges, studentId = null, isCustom = true) => {
  const payload = { ranges, is_custom: isCustom };
  if (studentId) payload.student_id = studentId;
  return axios.put(AVAILABILITY_STUDENT_WORKING_HOURS, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getStudentLeaves = (studentId = null, fromDate = null, toDate = null, page = 1, pageSize = 10) => {
  const params = { page, page_size: pageSize };
  if (studentId) params.student_id = studentId;
  if (fromDate) params.from = fromDate;
  if (toDate) params.to = toDate;
  return axios.get(AVAILABILITY_STUDENT_LEAVES, {
    params,
    withCredentials: true,
  });
};

export const createStudentLeave = (data) => {
  return axios.post(AVAILABILITY_STUDENT_LEAVES, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const updateStudentLeave = (leaveId, data) => {
  return axios.patch(`${AVAILABILITY_STUDENT_LEAVES}${leaveId}/`, data, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const deleteStudentLeave = (leaveId) => {
  return axios.delete(`${AVAILABILITY_STUDENT_LEAVES}${leaveId}/`, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const validateStudentsAvailability = (studentIds, startAt, endAt, excludeSessionId = null) => {
  const payload = {
    student_ids: studentIds,
    start_at: startAt,
    end_at: endAt,
  };
  if (excludeSessionId) payload.exclude_session_id = excludeSessionId;
  return axios.post(AVAILABILITY_STUDENT_VALIDATE, payload, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

export const getStudentSlots = (params = {}) => {
  return axios.get(AVAILABILITY_STUDENT_SLOTS, {
    params,
    withCredentials: true,
  });
};


