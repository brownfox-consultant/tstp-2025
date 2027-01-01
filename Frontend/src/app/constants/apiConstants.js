export const BASE_URL =  "https://mathforusa.com"

// export const BASE_URL = "http://192.168.0.165:8000";

export const LOGIN = `${BASE_URL}/api/user/login/`;
export const VALIDATE_SESSION = `${BASE_URL}/api/user/session_validate/`;
export const LOGOUT = `${BASE_URL}/api/user/logout/`;
export const REGISTER = `${BASE_URL}/api/student/register/`;
export const VERIFY_OTP = `${BASE_URL}/api/student/verify-otp/`;
export const RESET_PASSWORD = `${BASE_URL}/api/user/reset_password/`;
export const FORGOT_PASSWORD = `${BASE_URL}/api/user/forgot_password/`;
export const GET_COURSES_OUTSIDE_AUTH = `${BASE_URL}/api/course/list/`;
export const GET_COURSES_INSIDE_AUTH = `${BASE_URL}/api/course/`;
export const GET_Courses = `${BASE_URL}/api/course/`;
export const GET_CSRF_TOKEN = `${BASE_URL}/api/user/csrf/`;
export const CREATE_USER = `${BASE_URL}/api/user/`;
export const USER_BASE_URL = `${BASE_URL}/api/user/`;
export const GET_ROLES = `${BASE_URL}/api/user/roles/`;
export const GET_USERS_BY_ROLE = `${BASE_URL}/api/user/`;
export const GET_SUBJECT_ENTITIES = `${BASE_URL}/api/course`;
export const CREATE_QUESTION = `${BASE_URL}/api/question/`;
export const CREATE_QUESTION_MULTIPLE = `${BASE_URL}/api/question/create-multiple/`;
export const EDIT_QUESTION = `${BASE_URL}/api/question`;
export const DELETE_QUESTION = `${BASE_URL}/api/question/`;
export const GET_QUESTION_DETAILS = `${BASE_URL}/api/question`;
export const GET_MULTIPLE_QUESTIONS = `${BASE_URL}/api/question/details/`;
export const GET_REGISTERED_STUDENTS = `${BASE_URL}/api/student/registered/`;
export const APPROVE_REGISTERED_STUDENT = `${BASE_URL}/api/user/approve_student_subscription/`;
export const UPCOMING_OR_FREE_SUBSCRIPTION = `${BASE_URL}/api/user/upcoming-subscription-or-free/`;
export const GET_STUDENTS_FOR_COURSE = `${BASE_URL}/api/course`;
export const GET_Students = `${BASE_URL}/api/user/students-list/`;
export const GET_TESTS_LIST = `${BASE_URL}/api/test/`;
export const TEST_BASE_URL = `${BASE_URL}/api/test/`;
export const CREATE_TEST = `${BASE_URL}/api/test/`;
export const TAKE_TEST = `${BASE_URL}/api/test`;
export const GET_TEST_RESULTS = `${BASE_URL}/api/result/details/`;
export const GET_TEST_DETAILS = `${BASE_URL}/api/test`;
export const ADD_QUESTIONS = `${BASE_URL}/api/test`;
export const GET_ASSIGNED_STUDENTS = `${BASE_URL}/api/test/`;
export const ADD_STUDENTS = `${BASE_URL}/api/test`;
export const GET_QUESTIONS_FOR_SECTION = `${BASE_URL}/api/test/`;
export const TEST_IN_PROGRESS = `${BASE_URL}/api/test`;
export const SECTION_TIME_UP = `${BASE_URL}/api/test`;
export const DOUBT_BASE = `${BASE_URL}/api/doubt/`;
export const GET_USER_DETAILS = `${BASE_URL}/api/user/`;
export const GET_USER_BY_ID = `${BASE_URL}/api/user/get-user-by-id/`;
export const GET_SUBJECTS = `${BASE_URL}/api/subject/`;
export const ASSIGN_FACULTY = `${BASE_URL}/api/doubt`;
export const RESOLVE_DOUBT = `${BASE_URL}/api/doubt`;
export const GET_DOUBTS_LIST = `${BASE_URL}/api/doubt/`;

//Course APIs
export const COURSE_BASE_URL = `${BASE_URL}/api/course/`;

//Material APIs
export const MATERIAL_BASE_URL = `${BASE_URL}/api/material/`;

//password
export const CHANGE_PASSWORD = `${BASE_URL}/api/user/change_password/`;

//suggestion
export const SUGGESTIONS_BASE_URL = `${BASE_URL}/api/suggestion/`;

export const ISSUES_BASE_URL = `${BASE_URL}/api/issue/`;

export const CONCERNS_BASE_URL = `${BASE_URL}/api/concern/`;

export const MEETINGS_BASE_URL = `${BASE_URL}/api/meeting/`;

export const FEEDBACK_BASE_URL = `${BASE_URL}/api/feedback/`;

export const NOTIFICATION_BASE_URL = `${BASE_URL}/api/notification/`;

export const PRACTICE_BASE_URL = `${BASE_URL}/api/practice/`;

//dashboard
export const GET_DASHBOARD_STATS = `${BASE_URL}/api/test/test-stats`;
export const GET_DASHBOARD_AREAS = `${BASE_URL}/api/test/user-areas`;
export const GET_DASHBOARD_TEST_PER_DAY = `${BASE_URL}/api/test/tests-per-day`;
export const student_count_by_course_BASE_URL = `${BASE_URL}/api/user/student-count-by-course/`;

// Faculty Slots APIs
export const FACULTY_SLOTS_BASE_URL = `${BASE_URL}/api/faculty-slots/`;
export const FACULTY_SLOTS_AVAILABLE_URL = `${BASE_URL}/api/faculty-slots/available/`;

// Tutoring APIs
export const TUTORING_BASE_URL = `${BASE_URL}/api/tutoring/`;
export const TUTORING_CREDITS_ME = `${BASE_URL}/api/tutoring/credits/me/`;
export const TUTORING_CREDITS_ME_SUMMARY = `${BASE_URL}/api/tutoring/credits/me/summary/`;
export const TUTORING_CREDITS_ME_CYCLES = `${BASE_URL}/api/tutoring/credits/me/cycles/`;
export const TUTORING_CREDITS_STUDENTS = `${BASE_URL}/api/tutoring/credits/students/`;
export const TUTORING_CREDITS_STUDENT_SUMMARY = (studentId) => `${BASE_URL}/api/tutoring/credits/students/${studentId}/summary/`;
export const TUTORING_CREDITS_STUDENT_CYCLES = (studentId) => `${BASE_URL}/api/tutoring/credits/students/${studentId}/cycles/`;
export const TUTORING_CREDITS_ADJUST = `${BASE_URL}/api/tutoring/credits/adjust/`;
export const TUTORING_BOOKABLE_OPTIONS = `${BASE_URL}/api/tutoring/bookable-options/`;
export const TUTORING_SESSIONS = `${BASE_URL}/api/tutoring/sessions/`;
export const TUTORING_GROUP_SESSIONS = `${BASE_URL}/api/tutoring/group-sessions/`;
export const TUTORING_GROUP_SESSIONS_AVAILABLE = `${BASE_URL}/api/tutoring/group-sessions/available/`;
export const TUTORING_ELIGIBLE_STUDENTS = `${BASE_URL}/api/tutoring/sessions/eligible-students/`;
export const TUTORING_REQUESTS = `${BASE_URL}/api/tutoring/requests/`;
export const TUTORING_REQUESTS_PENDING_COUNT = `${BASE_URL}/api/tutoring/requests/pending-count/`;
export const TUTORING_REQUESTABLE_SUBJECTS = `${BASE_URL}/api/tutoring/requestable-course-subjects/`;
export const TUTORING_FACULTY_SLOTS = `${BASE_URL}/api/tutoring/faculty-slots/`;
export const TUTORING_FIND_AVAILABLE_FACULTY = `${BASE_URL}/api/tutoring/find-available-faculty/`;
export const TUTORING_SESSION_CONFLICTS = `${BASE_URL}/api/tutoring/session-conflicts/`;
export const TUTORING_CALENDAR = `${BASE_URL}/api/tutoring/calendar/`;
export const TUTORING_SCHEDULABLE_STUDENTS = `${BASE_URL}/api/tutoring/schedulable-students/`;
export const TUTORING_SESSION_RESCHEDULE = (sessionId) => `${BASE_URL}/api/tutoring/sessions/${sessionId}/reschedule/`;
export const TUTORING_SESSION_REMINDERS = `${BASE_URL}/api/tutoring/sessions/reminders/`;
export const TUTORING_SERIES_PREVIEW = `${BASE_URL}/api/tutoring/series/preview/`;
export const TUTORING_SERIES = `${BASE_URL}/api/tutoring/series/`;
export const TUTORING_SERIES_DETAIL = (seriesId) => `${BASE_URL}/api/tutoring/series/${seriesId}/`;
export const TUTORING_SERIES_LOOKUP = `${BASE_URL}/api/tutoring/series/lookup/`;


// Availability APIs
export const AVAILABILITY_BASE_URL = `${BASE_URL}/api/availability/`;
export const AVAILABILITY_WORKING_HOURS = `${BASE_URL}/api/availability/working-hours/`;
export const AVAILABILITY_LEAVES = `${BASE_URL}/api/availability/leaves/`;
export const AVAILABILITY_HOLIDAYS = `${BASE_URL}/api/availability/holidays/`;
export const AVAILABILITY_STUDENTS = `${BASE_URL}/api/availability/students/`;
export const AVAILABILITY_STUDENT_WORKING_HOURS = `${BASE_URL}/api/availability/student/working-hours/`;
export const AVAILABILITY_STUDENT_LEAVES = `${BASE_URL}/api/availability/student/leaves/`;
export const AVAILABILITY_STUDENT_VALIDATE = `${BASE_URL}/api/availability/student/validate/`;
export const AVAILABILITY_STUDENT_SLOTS = `${BASE_URL}/api/availability/student/slots/`;

// Liveclass APIs
export const LIVECLASS_BASE_URL = `${BASE_URL}/api/liveclass/`;
export const LIVECLASS_SESSION_LIVE = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/live/`;
export const LIVECLASS_SESSION_START = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/start/`;
export const LIVECLASS_SESSION_JOIN = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/join/`;
export const LIVECLASS_SESSION_END = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/end/`;
export const LIVECLASS_SESSION_RETRY = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/zoom/retry/`;
export const LIVECLASS_SESSION_ATTENDANCE_REOPEN = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/attendance/reopen/`;
export const LIVECLASS_SESSION_ATTENDANCE_RESET_LOCK = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/attendance/reset-lock/`;
export const LIVECLASS_SESSION_ATTENDANCE_LOG = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/attendance/log/`;
export const TUTORING_SESSION_COMPLETE = (sessionId) => `${BASE_URL}/api/tutoring/sessions/${sessionId}/complete/`;
export const LIVECLASS_RECORDING_PLAY = (recordingId) => `${BASE_URL}/api/liveclass/recordings/${recordingId}/play/`;
export const LIVECLASS_RECORDING_STREAM = (recordingId) => `${BASE_URL}/api/liveclass/recordings/${recordingId}/stream/`;
export const LIVECLASS_RECORDING_TRANSCRIPT = (recordingId) => `${BASE_URL}/api/liveclass/recordings/${recordingId}/transcript/`;
export const LIVECLASS_RECORDING_RETRY = (recordingId) => `${BASE_URL}/api/liveclass/recordings/${recordingId}/retry/`;
export const LIVECLASS_STUDENT_RECORDINGS = `${BASE_URL}/api/liveclass/student/recordings/`;
export const LIVECLASS_AI_SETTINGS = `${BASE_URL}/api/liveclass/settings/ai/`;
export const LIVECLASS_SESSION_SUMMARY = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/summary/`;
export const LIVECLASS_SESSION_SUMMARY_REGENERATE = (sessionId) => `${BASE_URL}/api/liveclass/sessions/${sessionId}/summary/regenerate/`;

// Module H: Google Calendar Sync APIs
export const CALENDARSYNC_STATUS = `${BASE_URL}/api/calendarsync/status/`;
export const CALENDARSYNC_CONNECT = `${BASE_URL}/api/calendarsync/connect/`;
export const CALENDARSYNC_DISCONNECT = `${BASE_URL}/api/calendarsync/disconnect/`;
export const CALENDARSYNC_SETTINGS = `${BASE_URL}/api/calendarsync/settings/`;
export const CALENDARSYNC_SYNC_NOW = `${BASE_URL}/api/calendarsync/sync-now/`;

// Module: Faculty Payouts APIs
export const PAYOUTS_ADMIN_LIST = `${BASE_URL}/api/payouts/admin/`;
export const PAYOUTS_ADMIN_DETAIL = (id) => `${BASE_URL}/api/payouts/admin/${id}/`;
export const PAYOUTS_ADMIN_PAY = (id) => `${BASE_URL}/api/payouts/admin/${id}/pay/`;
export const PAYOUTS_ADMIN_MIDWAY_PAY = (id) => `${BASE_URL}/api/payouts/admin/${id}/midway-pay/`;
export const PAYOUTS_ADMIN_UNDO_PAY = (id) => `${BASE_URL}/api/payouts/admin/${id}/undo-pay/`;
export const PAYOUTS_ADMIN_ADJUST = (id) => `${BASE_URL}/api/payouts/admin/${id}/adjust/`;
export const PAYOUTS_ADMIN_RATES = `${BASE_URL}/api/payouts/admin/rates/`;
export const PAYOUTS_ADMIN_PENDING_COUNT = `${BASE_URL}/api/payouts/admin/pending-count/`;
export const PAYOUTS_ADMIN_LEDGER = `${BASE_URL}/api/payouts/admin/ledger/`;
export const PAYOUTS_ADMIN_PAYOUT_TRANSACTIONS = (id) => `${BASE_URL}/api/payouts/admin/${id}/transactions/`;
export const PAYOUTS_TRANSACTION_PROOF_DOWNLOAD = (id) => `${BASE_URL}/api/payouts/transactions/${id}/proof/`;
export const PAYOUTS_FACULTY_LIST = `${BASE_URL}/api/payouts/faculty/`;
export const PAYOUTS_FACULTY_DETAIL = (id) => `${BASE_URL}/api/payouts/faculty/${id}/`;
export const PAYOUTS_FACULTY_APPROVE = (id) => `${BASE_URL}/api/payouts/faculty/${id}/approve/`;
export const PAYOUTS_FACULTY_LEDGER = `${BASE_URL}/api/payouts/faculty/ledger/`;
export const PAYOUTS_PROOF_DOWNLOAD = (id) => `${BASE_URL}/api/payouts/${id}/proof/`;

// Module: Student Stars (Gamification) APIs
export const STARS_ME = `${BASE_URL}/api/stars/me/`;
export const STARS_ME_ENTRIES = `${BASE_URL}/api/stars/me/entries/`;
export const STARS_ME_TOP_SCORERS_HISTORY = `${BASE_URL}/api/stars/me/top-scorers/history/`;
export const STARS_AWARD_STATUS = `${BASE_URL}/api/stars/award-status/`;
export const STARS_CHILDREN = `${BASE_URL}/api/stars/children/`;
export const STARS_CHILD_DETAIL = (studentId) => `${BASE_URL}/api/stars/children/${studentId}/`;
export const STARS_CHILD_ENTRIES = (studentId) => `${BASE_URL}/api/stars/children/${studentId}/entries/`;
export const STARS_CHILD_TOP_SCORERS_HISTORY = (studentId) => `${BASE_URL}/api/stars/children/${studentId}/top-scorers/history/`;
export const STARS_STUDENTS = `${BASE_URL}/api/stars/students/`;
export const STARS_STUDENT_DETAIL = (studentId) => `${BASE_URL}/api/stars/students/${studentId}/`;
export const STARS_STUDENT_ENTRIES = (studentId) => `${BASE_URL}/api/stars/students/${studentId}/entries/`;
export const STARS_STUDENT_ADJUST = (studentId) => `${BASE_URL}/api/stars/students/${studentId}/adjust/`;
export const STARS_RULES = `${BASE_URL}/api/stars/rules/`;
export const STARS_RULES_RESET = `${BASE_URL}/api/stars/rules/reset/`;
export const STARS_TOP_SCORERS = `${BASE_URL}/api/stars/top-scorers/`;
export const STARS_TOP_SCORERS_HISTORY = `${BASE_URL}/api/stars/top-scorers/history/`;
export const STARS_STUDENT_REDEMPTIONS = `${BASE_URL}/api/stars/redemptions/`;
export const STARS_CHILD_REDEMPTIONS = (studentId) => `${BASE_URL}/api/stars/children/${studentId}/redemptions/`;
export const STARS_ADMIN_REDEMPTIONS = `${BASE_URL}/api/stars/admin/redemptions/`;
export const STARS_ADMIN_REDEMPTION_REVIEW = (redemptionId) => `${BASE_URL}/api/stars/admin/redemptions/${redemptionId}/review/`;

// Module: Support Help Documents (Admin)
export const HELP_DOCUMENTS_LIST = `${BASE_URL}/api/help-documents/`;
export const HELP_DOCUMENT_DETAIL = (docId) => `${BASE_URL}/api/help-documents/${docId}/`;
export const HELP_DOCUMENT_OPEN = (docId) => `${BASE_URL}/api/help-documents/${docId}/open/`;
export const HELP_DOCUMENT_DOWNLOAD = (docId) => `${BASE_URL}/api/help-documents/${docId}/download/`;

// Module: Homework APIs (Backdoor-gated with Session Modules)
export const HOMEWORK_META = `${BASE_URL}/api/homework/meta/`;
export const HOMEWORK_LIST = `${BASE_URL}/api/homework/`;
export const HOMEWORK_DETAIL = (hwId) => `${BASE_URL}/api/homework/${hwId}/`;
export const HOMEWORK_STATUS = (hwId) => `${BASE_URL}/api/homework/${hwId}/status/`;
export const HOMEWORK_DUPLICATE = (hwId) => `${BASE_URL}/api/homework/${hwId}/duplicate/`;
export const HOMEWORK_REMIND = (hwId) => `${BASE_URL}/api/homework/${hwId}/remind/`;
export const HOMEWORK_ATTACHMENTS = (hwId) => `${BASE_URL}/api/homework/${hwId}/attachments/`;
export const HOMEWORK_ATTACHMENT_DELETE = (attId) => `${BASE_URL}/api/homework/attachments/${attId}/`;
export const HOMEWORK_SUBMIT = (hwId) => `${BASE_URL}/api/homework/${hwId}/submit/`;
export const HOMEWORK_SUBMISSION_GRADE = (subId) => `${BASE_URL}/api/homework/submissions/${subId}/grade/`;
export const HOMEWORK_SUBMISSION_RESUBMIT = (subId) => `${BASE_URL}/api/homework/submissions/${subId}/request-resubmit/`;
export const HOMEWORK_DASHBOARD_SUMMARY = `${BASE_URL}/api/homework/dashboard-summary/`;
export const HOMEWORK_CALENDAR = `${BASE_URL}/api/homework/calendar/`;
export const HOMEWORK_ATTACHMENT_FILE_URL = (attId, download = false) =>
  `${BASE_URL}/api/homework/files/attachment/${attId}/${download ? "?download=1" : ""}`;
export const HOMEWORK_SUBMISSION_FILE_URL = (fileId, download = false) =>
  `${BASE_URL}/api/homework/files/submission/${fileId}/${download ? "?download=1" : ""}`;



