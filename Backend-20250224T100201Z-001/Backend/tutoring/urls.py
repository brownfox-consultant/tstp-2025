from django.urls import path
from .views import (
    StudentMyCreditsView,
    MyCreditSummaryView,
    MyCreditCyclesView,
    AdminStudentsCreditsView,
    AdminStudentsCreditsBulkExportView,
    AdminStudentLedgerView,
    StudentCreditSummaryView,
    StudentCreditCyclesView,
    AdminAdjustCreditsView,
    StudentBookableOptionsView,
    SessionListCreateView,
    StudentSessionRemindersView,
    SessionDetailView,
    SessionCancelView,
    SessionCompleteView,
    GroupSessionCreateView,
    AvailableGroupSessionsView,
    StudentRequestableSubjectsView,
    SessionParticipantsView,
    SessionParticipantDetailView,
    EligibleStudentsView,
    SessionRequestListCreateView,
    PendingRequestCountView,
    RequestApproveView,
    RequestRejectView,
    RequestCancelView,
    FacultySlotsView,
    FindAvailableFacultyView,
    SessionConflictsView,
    TutoringCalendarView,
    SchedulableStudentsView,
    SessionRescheduleView,
    SessionRefundEstimateView,
    SessionRefundRequestListCreateView,
    SessionRefundRequestDecideView,
    SessionAdjustMinutesView,
    SessionMinutesHistoryView,
    SessionReconcileZoomView,
    SeriesPreviewView,
    SeriesListCreateView,
    SeriesDetailView,
    SeriesLookupView,
    TutoringCourseSubjectTopicsView,
    SessionOverviewView,
    SessionAnalyticsExportView,
)

urlpatterns = [
    # Credits
    path('tutoring/credits/me/', StudentMyCreditsView.as_view(), name='tutoring-credits-me'),
    path('tutoring/credits/me/summary/', MyCreditSummaryView.as_view(), name='tutoring-credits-me-summary'),
    path('tutoring/credits/me/cycles/', MyCreditCyclesView.as_view(), name='tutoring-credits-me-cycles'),
    path('tutoring/credits/students/', AdminStudentsCreditsView.as_view(), name='tutoring-credits-students'),
    path('tutoring/credits/students/export/', AdminStudentsCreditsBulkExportView.as_view(), name='tutoring-credits-students-export'),
    path('tutoring/credits/students/<int:student_id>/ledger/', AdminStudentLedgerView.as_view(), name='tutoring-credits-student-ledger'),
    path('tutoring/credits/students/<int:student_id>/summary/', StudentCreditSummaryView.as_view(), name='tutoring-credits-student-summary'),
    path('tutoring/credits/students/<int:student_id>/cycles/', StudentCreditCyclesView.as_view(), name='tutoring-credits-student-cycles'),
    path('tutoring/credits/adjust/', AdminAdjustCreditsView.as_view(), name='tutoring-credits-adjust'),

    # Refunds (Student requests & Admin review/approval/tutor-payout tracking)
    path('tutoring/sessions/<int:session_id>/refund-estimate/', SessionRefundEstimateView.as_view(), name='tutoring-session-refund-estimate'),
    path('tutoring/refund-requests/', SessionRefundRequestListCreateView.as_view(), name='tutoring-refund-requests-list-create'),
    path('tutoring/refund-requests/<int:request_id>/decide/', SessionRefundRequestDecideView.as_view(), name='tutoring-refund-request-decide'),

    # 1:1 Booking & Options
    path('tutoring/bookable-options/', StudentBookableOptionsView.as_view(), name='tutoring-bookable-options'),
    path('tutoring/topics/', TutoringCourseSubjectTopicsView.as_view(), name='tutoring-topics'),
    path('tutoring/requestable-course-subjects/', StudentRequestableSubjectsView.as_view(), name='tutoring-requestable-subjects'),
    path('tutoring/schedulable-students/', SchedulableStudentsView.as_view(), name='tutoring-schedulable-students'),

    # Group Sessions
    path('tutoring/group-sessions/', GroupSessionCreateView.as_view(), name='tutoring-group-sessions-create'),
    path('tutoring/group-sessions/available/', AvailableGroupSessionsView.as_view(), name='tutoring-group-sessions-available'),

    # Sessions
    path('tutoring/sessions/', SessionListCreateView.as_view(), name='tutoring-sessions-list-create'),
    path('tutoring/sessions/overview/', SessionOverviewView.as_view(), name='tutoring-sessions-overview'),
    path('tutoring/sessions/analytics/export/', SessionAnalyticsExportView.as_view(), name='tutoring-sessions-analytics-export'),
    path('tutoring/sessions/reminders/', StudentSessionRemindersView.as_view(), name='tutoring-sessions-reminders'),
    path('tutoring/sessions/eligible-students/', EligibleStudentsView.as_view(), name='tutoring-sessions-eligible-students'),
    path('tutoring/sessions/<int:session_id>/', SessionDetailView.as_view(), name='tutoring-session-detail'),
    path('tutoring/sessions/<int:session_id>/cancel/', SessionCancelView.as_view(), name='tutoring-session-cancel'),
    path('tutoring/sessions/<int:session_id>/complete/', SessionCompleteView.as_view(), name='tutoring-session-complete'),
    path('tutoring/sessions/<int:session_id>/adjust-minutes/', SessionAdjustMinutesView.as_view(), name='tutoring-session-adjust-minutes'),
    path('tutoring/sessions/<int:session_id>/minutes-history/', SessionMinutesHistoryView.as_view(), name='tutoring-session-minutes-history'),
    path('tutoring/sessions/<int:session_id>/reconcile-zoom/', SessionReconcileZoomView.as_view(), name='tutoring-session-reconcile-zoom'),
    path('tutoring/sessions/<int:session_id>/reschedule/', SessionRescheduleView.as_view(), name='tutoring-session-reschedule'),
    path('tutoring/sessions/<int:session_id>/participants/', SessionParticipantsView.as_view(), name='tutoring-session-participants'),
    path('tutoring/sessions/<int:session_id>/participants/<int:student_id>/', SessionParticipantDetailView.as_view(), name='tutoring-session-participant-detail'),

    # Requests
    path('tutoring/requests/', SessionRequestListCreateView.as_view(), name='tutoring-requests-list-create'),
    path('tutoring/requests/pending-count/', PendingRequestCountView.as_view(), name='tutoring-requests-pending-count'),
    path('tutoring/requests/<int:request_id>/approve/', RequestApproveView.as_view(), name='tutoring-request-approve'),
    path('tutoring/requests/<int:request_id>/reject/', RequestRejectView.as_view(), name='tutoring-request-reject'),
    path('tutoring/requests/<int:request_id>/cancel/', RequestCancelView.as_view(), name='tutoring-request-cancel'),

    # Availability & Slots
    path('tutoring/faculty-slots/', FacultySlotsView.as_view(), name='tutoring-faculty-slots'),
    path('tutoring/find-available-faculty/', FindAvailableFacultyView.as_view(), name='tutoring-find-available-faculty'),
    path('tutoring/session-conflicts/', SessionConflictsView.as_view(), name='tutoring-session-conflicts'),

    # Calendar
    path('tutoring/calendar/', TutoringCalendarView.as_view(), name='tutoring-calendar'),

    # Recurring Series (Module K)
    path('tutoring/series/preview/', SeriesPreviewView.as_view(), name='tutoring-series-preview'),
    path('tutoring/series/lookup/', SeriesLookupView.as_view(), name='tutoring-series-lookup'),
    path('tutoring/series/', SeriesListCreateView.as_view(), name='tutoring-series-create'),
    path('tutoring/series/<int:series_id>/', SeriesDetailView.as_view(), name='tutoring-series-detail'),
]

