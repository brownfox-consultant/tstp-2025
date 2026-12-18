from rest_framework import permissions


def normalized_role_name(user):
    if not user or not user.is_authenticated:
        return ""
    role = getattr(user, "role", None)
    if role and getattr(role, "name", None):
        return role.name.strip().lower()
    return ""


def is_stars_admin(user):
    if not user or not user.is_authenticated:
        return False
    role_name = normalized_role_name(user)
    if role_name in ("mentor", "content_developer"):
        return False
    if getattr(user, "is_superuser", False):
        return True
    return role_name in ("admin", "super admin", "super_admin")


def is_stars_faculty(user):
    return normalized_role_name(user) in ("faculty", "tutor")


def is_stars_student(user):
    return normalized_role_name(user) == "student"


def is_stars_parent(user):
    return normalized_role_name(user) == "parent"


class IsStarsStudent(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and is_stars_student(request.user))


class IsStarsParent(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and is_stars_parent(request.user))


class IsStarsAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and is_stars_admin(request.user))


class IsStarsAdminOrFaculty(permissions.BasePermission):
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        return is_stars_admin(request.user) or is_stars_faculty(request.user)


class IsStarsDashboardViewer(permissions.BasePermission):
    """Allow Admin, Faculty, Student, and Parent; deny Mentor & Content Developer."""

    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        return (
            is_stars_admin(request.user)
            or is_stars_faculty(request.user)
            or is_stars_student(request.user)
            or is_stars_parent(request.user)
        )
