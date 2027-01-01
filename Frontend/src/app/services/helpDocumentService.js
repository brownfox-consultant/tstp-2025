import axios from "axios";
import {
  HELP_DOCUMENTS_LIST,
  HELP_DOCUMENT_DETAIL,
  HELP_DOCUMENT_OPEN,
  HELP_DOCUMENT_DOWNLOAD,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token =
    typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

export const getHelpDocuments = (params = {}) =>
  axios.get(HELP_DOCUMENTS_LIST, {
    params,
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const uploadHelpDocument = (formData) =>
  axios.post(HELP_DOCUMENTS_LIST, formData, {
    withCredentials: true,
    headers: {
      ...getCsrfHeaders(),
      "Content-Type": "multipart/form-data",
    },
  });

export const updateHelpDocument = (docId, formData) =>
  axios.patch(HELP_DOCUMENT_DETAIL(docId), formData, {
    withCredentials: true,
    headers: {
      ...getCsrfHeaders(),
      "Content-Type": "multipart/form-data",
    },
  });

export const deleteHelpDocument = (docId) =>
  axios.delete(HELP_DOCUMENT_DETAIL(docId), {
    withCredentials: true,
    headers: { ...getCsrfHeaders() },
  });

export const getHelpDocumentOpenUrl = (docId) => HELP_DOCUMENT_OPEN(docId);

export const getHelpDocumentDownloadUrl = (docId) => HELP_DOCUMENT_DOWNLOAD(docId);
