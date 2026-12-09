from django.urls import path
from .views import (
    WorkingHoursView,
    LeavesView,
    LeaveDetailView,
    HolidaysView,
    HolidayDetailView,
    FacultyListView,
    StudentListView,
    StudentWorkingHoursView,
    StudentLeavesView,
    StudentLeaveDetailView,
    ValidateStudentsAvailabilityView,
    StudentSlotsView,
)

urlpatterns = [
    path('faculty/', FacultyListView.as_view(), name='availability-faculty-list'),
    path('working-hours/', WorkingHoursView.as_view(), name='availability-working-hours'),
    path('leaves/', LeavesView.as_view(), name='availability-leaves'),
    path('leaves/<int:pk>/', LeaveDetailView.as_view(), name='availability-leave-detail'),
    path('holidays/', HolidaysView.as_view(), name='availability-holidays'),
    path('holidays/<int:pk>/', HolidayDetailView.as_view(), name='availability-holiday-detail'),

    # Student Availability
    path('students/', StudentListView.as_view(), name='availability-student-list'),
    path('student/working-hours/', StudentWorkingHoursView.as_view(), name='availability-student-working-hours'),
    path('student/leaves/', StudentLeavesView.as_view(), name='availability-student-leaves'),
    path('student/leaves/<int:pk>/', StudentLeaveDetailView.as_view(), name='availability-student-leave-detail'),
    path('student/validate/', ValidateStudentsAvailabilityView.as_view(), name='availability-student-validate'),
    path('student/slots/', StudentSlotsView.as_view(), name='availability-student-slots'),
]
