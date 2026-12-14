from django.urls import path

from .views import (
    AdminAdjustStudentStarsView,
    AdminStarRulesView,
    ParentChildStarEntriesView,
    ParentChildStarsDetailView,
    ParentChildrenStarsListView,
    StaffStudentStarEntriesView,
    StaffStudentStarsDetailView,
    StaffStudentsStarsListView,
    StudentAwardStatusView,
    StudentMyStarEntriesView,
    StudentMyStarsView,
)

urlpatterns = [
    path("me/", StudentMyStarsView.as_view(), name="stars-me"),
    path("me/entries/", StudentMyStarEntriesView.as_view(), name="stars-me-entries"),
    path("award-status/", StudentAwardStatusView.as_view(), name="stars-award-status"),
    path("children/", ParentChildrenStarsListView.as_view(), name="stars-children-list"),
    path("children/<int:student_id>/", ParentChildStarsDetailView.as_view(), name="stars-child-detail"),
    path("children/<int:student_id>/entries/", ParentChildStarEntriesView.as_view(), name="stars-child-entries"),
    path("students/", StaffStudentsStarsListView.as_view(), name="stars-students-list"),
    path("students/<int:student_id>/", StaffStudentStarsDetailView.as_view(), name="stars-student-detail"),
    path("students/<int:student_id>/entries/", StaffStudentStarEntriesView.as_view(), name="stars-student-entries"),
    path("students/<int:student_id>/adjust/", AdminAdjustStudentStarsView.as_view(), name="stars-student-adjust"),
    path("rules/", AdminStarRulesView.as_view(), name="stars-rules"),
]
