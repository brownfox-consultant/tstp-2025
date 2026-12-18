from django.urls import path

from .views import (
    AdminAdjustStudentStarsView,
    AdminReviewRedemptionView,
    AdminStarRulesView,
    ParentChildRedemptionsView,
    ParentChildStarEntriesView,
    ParentChildStarsDetailView,
    ParentChildrenStarsListView,
    StaffRedemptionsListView,
    StaffStudentStarEntriesView,
    StaffStudentStarsDetailView,
    StaffStudentsStarsListView,
    StudentAwardStatusView,
    StudentMyStarEntriesView,
    StudentMyStarsView,
    StudentRedemptionsView,
    TopScorerBoardView,
)

urlpatterns = [
    path("me/", StudentMyStarsView.as_view(), name="stars-me"),
    path("me/entries/", StudentMyStarEntriesView.as_view(), name="stars-me-entries"),
    path("award-status/", StudentAwardStatusView.as_view(), name="stars-award-status"),
    path("top-scorers/", TopScorerBoardView.as_view(), name="stars-top-scorers"),
    path("redemptions/", StudentRedemptionsView.as_view(), name="stars-student-redemptions"),
    path("children/", ParentChildrenStarsListView.as_view(), name="stars-children-list"),
    path("children/<int:student_id>/", ParentChildStarsDetailView.as_view(), name="stars-child-detail"),
    path("children/<int:student_id>/entries/", ParentChildStarEntriesView.as_view(), name="stars-child-entries"),
    path("children/<int:student_id>/redemptions/", ParentChildRedemptionsView.as_view(), name="stars-child-redemptions"),
    path("students/", StaffStudentsStarsListView.as_view(), name="stars-students-list"),
    path("students/<int:student_id>/", StaffStudentStarsDetailView.as_view(), name="stars-student-detail"),
    path("students/<int:student_id>/entries/", StaffStudentStarEntriesView.as_view(), name="stars-student-entries"),
    path("students/<int:student_id>/adjust/", AdminAdjustStudentStarsView.as_view(), name="stars-student-adjust"),
    path("admin/redemptions/", StaffRedemptionsListView.as_view(), name="stars-admin-redemptions"),
    path("admin/redemptions/<int:redemption_id>/review/", AdminReviewRedemptionView.as_view(), name="stars-admin-redemption-review"),
    path("rules/", AdminStarRulesView.as_view(), name="stars-rules"),
]
