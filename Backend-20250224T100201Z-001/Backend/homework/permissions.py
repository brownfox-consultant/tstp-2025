from django.conf import settings
from django.db.models import Q
from rest_framework import permissions

from course_manager.models import FacultyCourseSubject
from user_manager.models import StudentMetadata

BACKDOOR_SESSION_KEY = "_backdoor_session"
IMPERSONATOR_ID = "_impersonator_id"


def is_backdoor_session(request):
    session = getattr(request, "session", None)
    if session is None:
        return False
    return bool(session.get(BACKDOOR_SESSION_KEY) or (IMPERSONATOR_ID in session))


def can_access_homework_module(request):
    backdoor_only = bool(getattr(settings, "SESSION_MODULES_BACKDOOR_ONLY", False))
    return (not backdoor_only) or is_backdoor_session(request)


def get_role_name(user):
    if not user or not user.is_authenticated or not getattr(user, "role", None):
        return ""
    return (user.role.name or "").strip().lower()


def get_parent_child_ids(parent_user):
    return list(
        StudentMetadata.objects.filter(
            Q(father=parent_user) | Q(mother=parent_user)
        ).values_list("student_id", flat=True)
    )


def get_faculty_course_subject_ids(faculty_user):
    return list(
        FacultyCourseSubject.objects.filter(faculty=faculty_user).values_list(
            "course_subject_id", flat=True
        )
    )


def faculty_can_manage_homework(user, homework):
    if get_role_name(user) == "admin":
        return True
    if get_role_name(user) != "faculty":
        return False
    if homework.faculty_id == user.id:
        return True
    return FacultyCourseSubject.objects.filter(
        faculty=user, course_subject_id=homework.course_subject_id
    ).exists()


class HasHomeworkAccess(permissions.BasePermission):
    """Requires authentication, valid role, and backdoor gate when SESSION_MODULES_BACKDOOR_ONLY is True."""

    message = "Homework module is currently restricted to authorized sessions."

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        if not can_access_homework_module(request):
            return False
        return get_role_name(request.user) in ("admin", "faculty", "student", "parent")


class IsHomeworkAdminOrFaculty(HasHomeworkAccess):
    message = "Only Admin or Faculty can perform this action."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return get_role_name(request.user) in ("admin", "faculty")


class IsHomeworkStudent(HasHomeworkAccess):
    message = "Only Students can submit homework."

    def has_permission(self, request, view):
        if not super().has_permission(request, view):
            return False
        return get_role_name(request.user) == "student"
