from rest_framework import permissions


def is_admin_user(user):
    """
    Check if user has Admin or Super Admin privileges.
    """
    if not user or not user.is_authenticated:
        return False
    if getattr(user, 'is_superuser', False) or getattr(user, 'is_staff', False):
        return True
    role = getattr(user, 'role', None)
    if role and getattr(role, 'name', None):
        return role.name.strip().lower() in ['admin', 'super admin', 'super_admin']
    return False


def is_faculty_user(user):
    """
    Check if user is a Faculty.
    """
    if not user or not user.is_authenticated:
        return False
    role = getattr(user, 'role', None)
    if role and getattr(role, 'name', None):
        return role.name.strip().lower() in ['faculty', 'tutor']
    return False


class IsAdminUserRole(permissions.BasePermission):
    """
    Only Super Admin / Admin roles are allowed.
    All others (Faculty, Student, Parent, Mentor, Content Developer) get 403.
    """
    def has_permission(self, request, view):
        return is_admin_user(request.user)


class IsFacultyUserRole(permissions.BasePermission):
    """
    Only Faculty roles are allowed.
    All others get 403.
    """
    def has_permission(self, request, view):
        return is_faculty_user(request.user)


class IsAdminOrFacultyOwner(permissions.BasePermission):
    """
    Allowed if Admin, or if Faculty accessing their own payout/object.
    """
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
        return is_admin_user(request.user) or is_faculty_user(request.user)

    def has_object_permission(self, request, view, obj):
        if is_admin_user(request.user):
            return True
        if is_faculty_user(request.user):
            # Check ownership on obj
            faculty_id = getattr(obj, 'faculty_id', None)
            if faculty_id is None and hasattr(obj, 'payout'):
                faculty_id = getattr(obj.payout, 'faculty_id', None)
            return faculty_id == request.user.id
        return False

