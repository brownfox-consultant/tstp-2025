import axios from "axios";
import {
  PAYOUTS_ADMIN_LIST,
  PAYOUTS_ADMIN_DETAIL,
  PAYOUTS_ADMIN_PAY,
  PAYOUTS_ADMIN_MIDWAY_PAY,
  PAYOUTS_ADMIN_UNDO_PAY,
  PAYOUTS_ADMIN_ADJUST,
  PAYOUTS_ADMIN_RATES,
  PAYOUTS_ADMIN_PENDING_COUNT,
  PAYOUTS_ADMIN_LEDGER,
  PAYOUTS_ADMIN_PAYOUT_TRANSACTIONS,
  PAYOUTS_TRANSACTION_PROOF_DOWNLOAD,
  PAYOUTS_FACULTY_LIST,
  PAYOUTS_FACULTY_DETAIL,
  PAYOUTS_FACULTY_APPROVE,
  PAYOUTS_FACULTY_LEDGER,
  PAYOUTS_PROOF_DOWNLOAD,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

// ==============================================================================
// ADMIN SERVICE CALLS
// ==============================================================================

export const getAdminPayouts = (params = {}) => {
  return axios.get(PAYOUTS_ADMIN_LIST, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getAdminPayoutDetail = (id) => {
  return axios.get(PAYOUTS_ADMIN_DETAIL(id), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const markPayoutPaid = (id, formData) => {
  return axios.post(PAYOUTS_ADMIN_PAY(id), formData, {
    withCredentials: true,
    headers: {
      ...getCsrfHeaders(),
      "Content-Type": "multipart/form-data",
    },
  });
};

export const recordMidwayPayout = (id, formData) => {
  return axios.post(PAYOUTS_ADMIN_MIDWAY_PAY(id), formData, {
    withCredentials: true,
    headers: {
      ...getCsrfHeaders(),
      "Content-Type": "multipart/form-data",
    },
  });
};

export const undoPayoutPayment = (id) => {
  return axios.post(PAYOUTS_ADMIN_UNDO_PAY(id), {}, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const adjustPayout = (id, data) => {
  return axios.post(PAYOUTS_ADMIN_ADJUST(id), data, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getAdminPayoutLedger = (params = {}) => {
  return axios.get(PAYOUTS_ADMIN_LEDGER, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getPayoutTransactions = (id) => {
  return axios.get(PAYOUTS_ADMIN_PAYOUT_TRANSACTIONS(id), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getFacultyRates = () => {
  return axios.get(PAYOUTS_ADMIN_RATES, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const updateFacultyRate = (data) => {
  return axios.post(PAYOUTS_ADMIN_RATES, data, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getPendingPayoutsCount = () => {
  return axios.get(PAYOUTS_ADMIN_PENDING_COUNT, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

// ==============================================================================
// FACULTY SERVICE CALLS
// ==============================================================================

export const getFacultyPayouts = (params = {}) => {
  return axios.get(PAYOUTS_FACULTY_LIST, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getFacultyPayoutDetail = (id) => {
  return axios.get(PAYOUTS_FACULTY_DETAIL(id), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const approveFacultyPayout = (id, data = {}) => {
  return axios.post(PAYOUTS_FACULTY_APPROVE(id), data, {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getFacultyLedger = (params = {}) => {
  return axios.get(PAYOUTS_FACULTY_LEDGER, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

export const getPayoutProofUrl = (id) => {
  return PAYOUTS_PROOF_DOWNLOAD(id);
};

export const exportAdminPayoutReport = (params = {}) => {
  return axios.get(PAYOUTS_ADMIN_RATES.replace("/rates/", "/export/"), {
    params,
    responseType: "blob",
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });
};

