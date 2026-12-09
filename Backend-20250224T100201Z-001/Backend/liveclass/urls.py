from django.urls import path
from .views import (
    zoom_webhook_view,
    SessionLiveView,
    SessionStartView,
    SessionJoinView,
    SessionEndView,
    ZoomMeetingRetryView,
    RecordingPlayView,
    RecordingStreamView,
    RecordingTranscriptView,
    RecordingRetryView,
    AISummarySettingsView,
    SessionSummaryView,
    SessionSummaryRegenerateView,
    SessionAttendanceReopenView,
    SessionAttendanceResetLockView,
    SessionAttendanceLogView,
    StudentRecordingsListView,
)

urlpatterns = [
    # Webhook
    path('zoom/webhook/', zoom_webhook_view, name='liveclass-zoom-webhook'),

    # Settings
    path('settings/ai/', AISummarySettingsView.as_view(), name='liveclass-ai-settings'),

    # Live Class Panel, Start, Join, Retry
    path('sessions/<int:session_id>/live/', SessionLiveView.as_view(), name='liveclass-session-live'),
    path('sessions/<int:session_id>/start/', SessionStartView.as_view(), name='liveclass-session-start'),
    path('sessions/<int:session_id>/join/', SessionJoinView.as_view(), name='liveclass-session-join'),
    path('sessions/<int:session_id>/end/', SessionEndView.as_view(), name='liveclass-session-end'),
    path('sessions/<int:session_id>/zoom/retry/', ZoomMeetingRetryView.as_view(), name='liveclass-zoom-retry'),

    # Attendance admin fallback and audit
    path('sessions/<int:session_id>/attendance/reopen/', SessionAttendanceReopenView.as_view(), name='liveclass-session-attendance-reopen'),
    path('sessions/<int:session_id>/attendance/reset-lock/', SessionAttendanceResetLockView.as_view(), name='liveclass-session-attendance-reset-lock'),
    path('sessions/<int:session_id>/attendance/log/', SessionAttendanceLogView.as_view(), name='liveclass-session-attendance-log'),

    # Recordings (Play, HTTP Range Stream, Transcript, Retry)
    path('recordings/<int:recording_id>/play/', RecordingPlayView.as_view(), name='liveclass-recording-play'),
    path('recordings/<int:recording_id>/stream/', RecordingStreamView.as_view(), name='liveclass-recording-stream'),
    path('recordings/<int:recording_id>/transcript/', RecordingTranscriptView.as_view(), name='liveclass-recording-transcript'),
    path('recordings/<int:recording_id>/retry/', RecordingRetryView.as_view(), name='liveclass-recording-retry'),

    # Student Session Recordings Hub
    path('student/recordings/', StudentRecordingsListView.as_view(), name='liveclass-student-recordings'),

    # AI Summary
    path('sessions/<int:session_id>/summary/', SessionSummaryView.as_view(), name='liveclass-session-summary'),
    path('sessions/<int:session_id>/summary/regenerate/', SessionSummaryRegenerateView.as_view(), name='liveclass-session-summary-regenerate'),
]
