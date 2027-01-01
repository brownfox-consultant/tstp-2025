import { MAX_HOMEWORK_FILE_SIZE_BYTES } from "@/app/services/homeworkService";

export const HOMEWORK_STATUS_META = {
  DRAFT: { label: "Draft", color: "default" },
  PUBLISHED: { label: "Published (Open)", color: "blue" },
  CLOSED: { label: "Closed", color: "orange" },
  ARCHIVED: { label: "Archived", color: "default" },
};

export const SUBMISSION_STATUS_META = {
  PENDING: { label: "Pending", color: "blue" },
  OVERDUE: { label: "Overdue", color: "red" },
  SUBMITTED: { label: "Submitted", color: "cyan" },
  LATE_SUBMITTED: { label: "Late Submitted", color: "orange" },
  RESUBMIT_REQUESTED: { label: "Resubmit Requested", color: "magenta" },
  GRADED: { label: "Graded", color: "green" },
};

export const formatFileSize = (bytes) => {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

export const validateHomeworkFile = (file) => {
  if (!file) return "Invalid file.";
  if (file.size > MAX_HOMEWORK_FILE_SIZE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return `"${file.name}" is ${mb} MB. Maximum allowed file size is 25 MB.`;
  }
  return null;
};
