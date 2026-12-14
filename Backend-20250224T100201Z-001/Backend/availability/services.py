import datetime
from datetime import timedelta
from django.conf import settings
from django.db import transaction, models
from django.utils import timezone

from user_manager.models import User
from .constants import (
    OUTSIDE_AVAILABILITY,
    FACULTY_ON_LEAVE,
    INSTITUTE_HOLIDAY,
    LEAVE_OVERLAP,
    INVALID_HOURS,
    RANGES_OVERLAP,
    PAST_LEAVE,
    UNAUTHORIZED_ACTION,
    STUDENT_ON_LEAVE,
    STUDENT_OUTSIDE_AVAILABILITY,
    STUDENT_UNAVAILABLE,
)
from .models import (
    FacultyWorkingHours,
    FacultyLeave,
    InstituteHoliday,
    FacultySchedulePreference,
    StudentWorkingHours,
    StudentLeave,
    StudentSchedulePreference,
)
from django.utils.dateparse import parse_datetime


def _ensure_datetime(val, tz=None):
    if val is None:
        return None
    if isinstance(val, str):
        parsed = parse_datetime(val)
        if parsed is not None:
            val = parsed
        else:
            try:
                val = datetime.datetime.fromisoformat(val.replace('Z', '+00:00'))
            except Exception:
                return None
    if tz is None:
        tz = timezone.get_current_timezone()
    if timezone.is_naive(val):
        val = timezone.make_aware(val, tz)
    return val


class AvailabilityServiceException(Exception):
    def __init__(self, code, message, extra_data=None):
        self.code = code
        self.message = message
        self.extra_data = extra_data or {}
        super().__init__(f"[{code}] {message}")


def is_admin_user(user):
    return getattr(user, 'is_superuser', False) or (getattr(user, 'role', None) and user.role.name == 'admin')


def is_faculty_user(user):
    return getattr(user, 'role', None) and user.role.name == 'faculty'


def is_student_user(user):
    return getattr(user, 'role', None) and user.role.name == 'student'



def parse_time_field(val):
    if isinstance(val, datetime.time):
        return val
    if isinstance(val, str):
        val = val.strip()
        parts = val.split(':')
        if len(parts) >= 2:
            hour = int(parts[0])
            minute = int(parts[1])
            second = int(parts[2]) if len(parts) > 2 else 0
            return datetime.time(hour, minute, second)
    raise ValueError(f"Invalid time format: {val}")


def merge_time_ranges(ranges):
    """
    Given a list of (start_time, end_time) tuples for a single day,
    sorts them and merges touching or overlapping intervals.
    e.g. (09:00, 12:00) and (12:00, 17:00) -> (09:00, 17:00)
    """
    if not ranges:
        return []
    sorted_ranges = sorted(ranges, key=lambda r: r[0])
    merged = [sorted_ranges[0]]
    for cur_s, cur_e in sorted_ranges[1:]:
        prev_s, prev_e = merged[-1]
        if cur_s <= prev_e:
            # Touching or overlapping
            merged[-1] = (prev_s, max(prev_e, cur_e))
        else:
            merged.append((cur_s, cur_e))
    return merged


def set_working_hours(actor, faculty, ranges):
    """
    Replaces all weekly working hours for the given faculty.
    Actor must be Admin, or the faculty themselves.
    Ranges must be valid, within 0..6 weekday, start_time < end_time (no midnight crossing).
    Rejects overlapping ranges on the same weekday (touching ranges are allowed).
    """
    faculty_id = faculty.id if hasattr(faculty, 'id') else int(faculty)
    try:
        faculty_obj = User.objects.get(id=faculty_id)
    except User.DoesNotExist:
        raise AvailabilityServiceException("NOT_FOUND", "Faculty not found.")

    if not faculty_obj.is_active or not is_faculty_user(faculty_obj):
        raise AvailabilityServiceException("INVALID_FACULTY", "Target user is not an active faculty member.")

    if not is_admin_user(actor) and actor.id != faculty_obj.id:
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to set working hours for this faculty.")

    validated_ranges = []
    by_weekday = {}

    for r in ranges:
        weekday = int(r.get('weekday'))
        if weekday < 0 or weekday > 6:
            raise AvailabilityServiceException(INVALID_HOURS, f"Invalid weekday {weekday}. Must be 0 (Mon) to 6 (Sun).")

        start_t = parse_time_field(r.get('start_time'))
        end_t = parse_time_field(r.get('end_time'))

        if end_t <= start_t:
            raise AvailabilityServiceException(INVALID_HOURS, f"End time ({end_t}) must be after start time ({start_t}). Ranges cannot cross midnight.")

        by_weekday.setdefault(weekday, []).append((start_t, end_t))
        validated_ranges.append({
            'weekday': weekday,
            'start_time': start_t,
            'end_time': end_t,
        })

    # Validate no strict overlaps on the same weekday (touching is permitted)
    for wday, time_pairs in by_weekday.items():
        sorted_pairs = sorted(time_pairs, key=lambda x: x[0])
        for i in range(len(sorted_pairs) - 1):
            cur_s, cur_e = sorted_pairs[i]
            nxt_s, nxt_e = sorted_pairs[i + 1]
            if nxt_s < cur_e:
                raise AvailabilityServiceException(
                    RANGES_OVERLAP,
                    f"Overlapping working hours detected on weekday {wday}: ({cur_s} - {cur_e}) and ({nxt_s} - {nxt_e})."
                )

    with transaction.atomic():
        FacultyWorkingHours.objects.filter(faculty=faculty_obj).delete()
        to_create = [
            FacultyWorkingHours(
                faculty=faculty_obj,
                weekday=item['weekday'],
                start_time=item['start_time'],
                end_time=item['end_time']
            )
            for item in validated_ranges
        ]
        created = FacultyWorkingHours.objects.bulk_create(to_create)
        return created


def add_leave(actor, faculty, start_at, end_at, all_day=False, reason=""):
    """
    Adds a leave for faculty.
    Actor must be Admin, or the faculty themselves.
    end_at must be in the future.
    Rejects overlap with another leave for the same faculty (LEAVE_OVERLAP).
    """
    faculty_id = faculty.id if hasattr(faculty, 'id') else int(faculty)
    try:
        faculty_obj = User.objects.get(id=faculty_id)
    except User.DoesNotExist:
        raise AvailabilityServiceException("NOT_FOUND", "Faculty not found.")

    if not faculty_obj.is_active or not is_faculty_user(faculty_obj):
        raise AvailabilityServiceException("INVALID_FACULTY", "Target user is not an active faculty member.")

    if not is_admin_user(actor) and actor.id != faculty_obj.id:
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to add leave for this faculty.")

    tz = timezone.get_current_timezone()
    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, tz)
    if timezone.is_naive(end_at):
        end_at = timezone.make_aware(end_at, tz)

    if all_day:
        start_local = timezone.localtime(start_at, tz)
        end_local = timezone.localtime(end_at, tz)
        start_date = start_local.date()
        end_date = end_local.date()
        if start_date > end_date:
            raise AvailabilityServiceException(INVALID_HOURS, "Leave start date must be before or equal to end date.")

        # Local midnight of first day to local midnight after last day (end exclusive)
        start_at = timezone.make_aware(datetime.datetime.combine(start_date, datetime.time.min), tz)
        end_at = timezone.make_aware(datetime.datetime.combine(end_date + timedelta(days=1), datetime.time.min), tz)

    if end_at <= start_at:
        raise AvailabilityServiceException(INVALID_HOURS, "Leave end must be after start.")

    now = timezone.now()
    if end_at <= now:
        raise AvailabilityServiceException(PAST_LEAVE, "Leave end time must be in the future.")

    # Check leave overlap (boundary touch is allowed: leave1.end == leave2.start)
    overlapping = FacultyLeave.objects.filter(
        faculty=faculty_obj,
        start_at__lt=end_at,
        end_at__gt=start_at
    ).exists()
    if overlapping:
        raise AvailabilityServiceException(LEAVE_OVERLAP, "This leave period overlaps with an existing leave.")

    leave = FacultyLeave.objects.create(
        faculty=faculty_obj,
        start_at=start_at,
        end_at=end_at,
        all_day=all_day,
        reason=(reason or '').strip(),
        created_by=actor
    )

    cancelled_list = cancel_sessions_for_faculty_leave(leave, actor=actor)
    leave.cancelled_sessions_count = len(cancelled_list)

    return leave


def cancel_sessions_for_faculty_leave(leave, actor=None):
    """
    Automatically cancels all future scheduled sessions that conflict with a faculty leave.
    Records cancellation reason as 'Faculty Leave'.
    Dispatches cancellation emails, Zoom cleanup, Google calendar sync, and credit refunds.
    """
    import logging
    from tutoring.models import Session
    from tutoring.services import cancel_session
    logger = logging.getLogger(__name__)

    if not actor:
        actor = getattr(leave, 'created_by', None) or getattr(leave, 'faculty', None)

    now = timezone.now()
    affected_sessions = Session.objects.filter(
        faculty=leave.faculty,
        status=Session.SCHEDULED,
        start_at__lt=leave.end_at,
        end_at__gt=leave.start_at,
        start_at__gt=now
    ).order_by('start_at')

    reason = "Faculty Leave"
    cancelled_list = []

    for sess in affected_sessions:
        try:
            cancelled_sess, refund_applied = cancel_session(actor, sess, reason=reason)
            cancelled_list.append(cancelled_sess)
            logger.info(
                f"[Auto-Cancel] Session {sess.id} cancelled due to Faculty Leave {leave.id} "
                f"for faculty {leave.faculty_id}. Refund applied: {refund_applied}"
            )
        except Exception as e:
            logger.error(
                f"[Auto-Cancel] Failed to cancel session {sess.id} for faculty leave {leave.id}: {e}",
                exc_info=True
            )

    return cancelled_list


def cancel_sessions_for_institute_holiday(holiday, actor=None):
    """
    Automatically cancels all future scheduled sessions across all faculty on an institute holiday date.
    Records cancellation reason as 'Institute Holiday: {name}' or 'Institute Holiday'.
    Dispatches cancellation emails, Zoom cleanup, Google calendar sync, and credit refunds.
    """
    import logging
    from tutoring.models import Session
    from tutoring.services import cancel_session
    logger = logging.getLogger(__name__)

    if not actor:
        actor = getattr(holiday, 'created_by', None)
    if not actor or not is_admin_user(actor):
        actor = User.objects.filter(role__name='admin', is_active=True).first() or \
                User.objects.filter(is_superuser=True, is_active=True).first()

    tz = timezone.get_current_timezone()
    holiday_date = holiday.date
    holiday_start = timezone.make_aware(datetime.datetime.combine(holiday_date, datetime.time.min), tz)
    holiday_end = timezone.make_aware(datetime.datetime.combine(holiday_date + timedelta(days=1), datetime.time.min), tz)

    now = timezone.now()

    affected_sessions = Session.objects.filter(
        status=Session.SCHEDULED,
        start_at__lt=holiday_end,
        end_at__gt=holiday_start,
        start_at__gt=now
    ).order_by('start_at')

    holiday_name = (holiday.name or '').strip()
    reason = f"Institute Holiday: {holiday_name}" if holiday_name else "Institute Holiday"
    cancelled_list = []

    for sess in affected_sessions:
        try:
            cancelled_sess, refund_applied = cancel_session(actor, sess, reason=reason)
            cancelled_list.append(cancelled_sess)
            logger.info(
                f"[Auto-Cancel] Session {sess.id} cancelled due to Institute Holiday {holiday.id} "
                f"({holiday_name}). Refund applied: {refund_applied}"
            )
        except Exception as e:
            logger.error(
                f"[Auto-Cancel] Failed to cancel session {sess.id} for holiday {holiday.id}: {e}",
                exc_info=True
            )

    return cancelled_list


def add_holiday(actor, date_val, name=""):
    """
    Adds an Institute Holiday and automatically cancels all affected scheduled sessions.
    """
    if not is_admin_user(actor):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "Only administrators can add institute holidays.")

    if InstituteHoliday.objects.filter(date=date_val).exists():
        raise AvailabilityServiceException("HOLIDAY_EXISTS", f"A holiday on {date_val} already exists.")

    holiday = InstituteHoliday.objects.create(
        date=date_val,
        name=(name or '').strip(),
        created_by=actor
    )

    cancelled_list = cancel_sessions_for_institute_holiday(holiday, actor=actor)
    holiday.cancelled_sessions_count = len(cancelled_list)
    return holiday


def _ensure_before_leave_day(leave):
    """Raise UNAUTHORIZED_ACTION if leave starts today or in the past (local timezone)."""
    tz = timezone.get_current_timezone()
    now = timezone.now()
    if timezone.localdate(leave.start_at, tz) <= timezone.localdate(now, tz):
        raise AvailabilityServiceException(
            UNAUTHORIZED_ACTION,
            "Leaves cannot be edited or deleted on or after the leave date."
        )


def update_leave(actor, leave, start_at, end_at, all_day=False, reason=""):
    """
    Updates an existing faculty leave.
    Only the faculty member who owns the leave can edit it, and only strictly before its leave date.
    Administrators cannot edit leaves.
    """
    if is_admin_user(actor):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "Administrators cannot edit leaves.")

    if not (is_faculty_user(actor) and leave.faculty_id == actor.id):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to edit this leave.")

    _ensure_before_leave_day(leave)

    tz = timezone.get_current_timezone()
    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, tz)
    if timezone.is_naive(end_at):
        end_at = timezone.make_aware(end_at, tz)

    if all_day:
        start_local = timezone.localtime(start_at, tz)
        end_local = timezone.localtime(end_at, tz)
        start_date = start_local.date()
        end_date = end_local.date()
        if start_date > end_date:
            raise AvailabilityServiceException(INVALID_HOURS, "Leave start date must be before or equal to end date.")

        start_at = timezone.make_aware(datetime.datetime.combine(start_date, datetime.time.min), tz)
        end_at = timezone.make_aware(datetime.datetime.combine(end_date + timedelta(days=1), datetime.time.min), tz)

    if end_at <= start_at:
        raise AvailabilityServiceException(INVALID_HOURS, "Leave end must be after start.")

    now = timezone.now()
    if end_at <= now:
        raise AvailabilityServiceException(PAST_LEAVE, "Leave end time must be in the future.")

    overlapping = FacultyLeave.objects.filter(
        faculty=leave.faculty,
        start_at__lt=end_at,
        end_at__gt=start_at
    ).exclude(id=leave.id).exists()
    if overlapping:
        raise AvailabilityServiceException(LEAVE_OVERLAP, "This leave period overlaps with an existing leave.")

    leave.start_at = start_at
    leave.end_at = end_at
    leave.all_day = all_day
    leave.reason = (reason or '').strip()
    leave.save(update_fields=['start_at', 'end_at', 'all_day', 'reason'])

    cancelled_list = cancel_sessions_for_faculty_leave(leave, actor=actor)
    leave.cancelled_sessions_count = len(cancelled_list)

    return leave


def delete_leave(actor, leave):
    """
    Deletes a leave.
    Only the faculty member who owns the leave can delete it, and only strictly before its leave date.
    Administrators cannot delete leaves.
    """
    if is_admin_user(actor):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "Administrators cannot delete leaves.")

    if is_faculty_user(actor) and leave.faculty_id == actor.id:
        _ensure_before_leave_day(leave)
        leave.delete()
        return True

    raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to delete this leave.")


def get_windows_bulk(faculty_ids, from_dt, to_dt):
    """
    Returns a dict mapping faculty_id -> list of merged available windows [(win_start, win_end), ...]
    between from_dt and to_dt.
    Queries working hours, leaves, and holidays in bulk (Zero N+1).
    """
    if not faculty_ids:
        return {}

    faculty_ids = list(faculty_ids)
    tz = timezone.get_current_timezone()

    if timezone.is_naive(from_dt):
        from_dt = timezone.make_aware(from_dt, tz)
    if timezone.is_naive(to_dt):
        to_dt = timezone.make_aware(to_dt, tz)

    local_from_date = timezone.localtime(from_dt, tz).date()
    local_to_date = timezone.localtime(to_dt, tz).date()

    # 1. Bulk query Working Hours
    all_hours = FacultyWorkingHours.objects.filter(faculty_id__in=faculty_ids)
    hours_by_faculty = {}
    for h in all_hours:
        hours_by_faculty.setdefault(h.faculty_id, {}).setdefault(h.weekday, []).append((h.start_time, h.end_time))

    # 2. Bulk query Leaves
    all_leaves = FacultyLeave.objects.filter(
        faculty_id__in=faculty_ids,
        start_at__lt=to_dt,
        end_at__gt=from_dt
    ).order_by('start_at')
    leaves_by_faculty = {}
    for l in all_leaves:
        leaves_by_faculty.setdefault(l.faculty_id, []).append((l.start_at, l.end_at))

    # 3. Bulk query Holidays
    holidays = set(InstituteHoliday.objects.filter(
        date__gte=local_from_date,
        date__lte=local_to_date
    ).values_list('date', flat=True))

    results = {}

    for f_id in faculty_ids:
        f_hours = hours_by_faculty.get(f_id, {})
        f_leaves = leaves_by_faculty.get(f_id, [])

        faculty_windows = []
        cur_date = local_from_date
        while cur_date <= local_to_date:
            if cur_date in holidays:
                cur_date += timedelta(days=1)
                continue

            wday = cur_date.weekday()
            day_ranges = f_hours.get(wday, [])
            merged_day_ranges = merge_time_ranges(day_ranges)

            for s_time, e_time in merged_day_ranges:
                win_start = timezone.make_aware(datetime.datetime.combine(cur_date, s_time), tz)
                win_end = timezone.make_aware(datetime.datetime.combine(cur_date, e_time), tz)

                # Clamp to requested query range
                clamped_start = max(from_dt, win_start)
                clamped_end = min(to_dt, win_end)

                if clamped_end > clamped_start:
                    faculty_windows.append([clamped_start, clamped_end])

            cur_date += timedelta(days=1)

        # Subtract leaves from daily windows
        final_windows = []
        for win in faculty_windows:
            w_segments = [win]
            for l_start, l_end in f_leaves:
                next_segments = []
                for s_start, s_end in w_segments:
                    # Check intersection
                    if l_start >= s_end or l_end <= s_start:
                        # No overlap
                        next_segments.append([s_start, s_end])
                    else:
                        # Overlap: punch hole
                        if s_start < l_start:
                            next_segments.append([s_start, l_start])
                        if l_end < s_end:
                            next_segments.append([l_end, s_end])
                w_segments = next_segments
            for seg in w_segments:
                if seg[1] > seg[0]:
                    final_windows.append((seg[0], seg[1]))

        final_windows.sort(key=lambda w: w[0])
        results[f_id] = final_windows

    return results


def check_available(faculty, start_at, end_at):
    """
    Checks if a faculty member is available for a session from start_at to end_at.
    Returns a list of violation codes from:
    - INSTITUTE_HOLIDAY
    - FACULTY_ON_LEAVE
    - OUTSIDE_AVAILABILITY
    An empty list [] indicates the faculty is fully available.

    Rules:
    - Session must fit entirely inside ONE merged working window on a single local date.
    - Boundary touches are permitted:
      * start == window_start is allowed
      * end == window_end is allowed
      * leave_end == session_start is allowed
    """
    violations = []
    tz = timezone.get_current_timezone()

    start_at = _ensure_datetime(start_at, tz)
    end_at = _ensure_datetime(end_at, tz)
    if not start_at or not end_at:
        return []

    local_start = timezone.localtime(start_at, tz)
    local_end = timezone.localtime(end_at, tz)

    # 1. Check Holiday on start date
    if InstituteHoliday.objects.filter(date=local_start.date()).exists():
        violations.append(INSTITUTE_HOLIDAY)

    # 2. Check Faculty Leave overlap (boundary touch allowed)
    leave_overlap = FacultyLeave.objects.filter(
        faculty=faculty,
        start_at__lt=end_at,
        end_at__gt=start_at
    ).exists()
    if leave_overlap:
        violations.append(FACULTY_ON_LEAVE)

    # 3. Check Working Hours: session must not span multiple local days (unless ending exactly at midnight)
    if local_start.date() != local_end.date() and not (local_end.time() == datetime.time.min and (local_end.date() - local_start.date()).days == 1):
        if OUTSIDE_AVAILABILITY not in violations:
            violations.append(OUTSIDE_AVAILABILITY)
        return violations

    weekday = local_start.weekday()
    raw_ranges = list(FacultyWorkingHours.objects.filter(
        faculty=faculty,
        weekday=weekday
    ).values_list('start_time', 'end_time'))

    merged_ranges = merge_time_ranges(raw_ranges)

    fits_in_window = False
    s_time = local_start.time()
    # If end_time is midnight next day (00:00:00), treat as time.max for comparison
    e_time = datetime.time(23, 59, 59) if (local_end.date() > local_start.date() and local_end.time() == datetime.time.min) else local_end.time()

    for w_start, w_end in merged_ranges:
        if w_start <= s_time and e_time <= w_end:
            fits_in_window = True
            break

    if not fits_in_window:
        if OUTSIDE_AVAILABILITY not in violations:
            violations.append(OUTSIDE_AVAILABILITY)

    return violations


def set_student_working_hours(actor, student, ranges, is_custom=True):
    """
    Replaces weekly available hours for the given student.
    Actor can be Admin, Faculty, or the student themselves.
    Ranges must be valid, within 0..6 weekday, start_time < end_time (no midnight crossing).
    Rejects overlapping ranges on the same weekday.
    """
    student_id = student.id if hasattr(student, 'id') else int(student)
    try:
        student_obj = User.objects.get(id=student_id)
    except User.DoesNotExist:
        raise AvailabilityServiceException("NOT_FOUND", "Student not found.")

    if not student_obj.is_active or not is_student_user(student_obj):
        raise AvailabilityServiceException("INVALID_STUDENT", "Target user is not an active student.")

    if not is_admin_user(actor) and not is_faculty_user(actor) and actor.id != student_obj.id:
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to set working hours for this student.")

    validated_ranges = []
    by_weekday = {}

    for r in ranges:
        weekday = int(r.get('weekday'))
        if weekday < 0 or weekday > 6:
            raise AvailabilityServiceException(INVALID_HOURS, f"Invalid weekday {weekday}. Must be 0 (Mon) to 6 (Sun).")

        start_t = parse_time_field(r.get('start_time'))
        end_t = parse_time_field(r.get('end_time'))

        if end_t <= start_t:
            raise AvailabilityServiceException(
                INVALID_HOURS,
                f"End time ({end_t}) must be after start time ({start_t}). Midnight-crossing ranges are not supported."
            )

        if weekday not in by_weekday:
            by_weekday[weekday] = []
        by_weekday[weekday].append((start_t, end_t))
        validated_ranges.append({
            'weekday': weekday,
            'start_time': start_t,
            'end_time': end_t
        })

    # Validate no strictly overlapping ranges on same weekday
    for wd, wr_list in by_weekday.items():
        sorted_wr = sorted(wr_list, key=lambda x: x[0])
        for i in range(len(sorted_wr) - 1):
            cur_s, cur_e = sorted_wr[i]
            next_s, next_e = sorted_wr[i+1]
            if cur_e > next_s:
                raise AvailabilityServiceException(
                    RANGES_OVERLAP,
                    f"Overlapping time ranges on weekday {wd}: ({cur_s}–{cur_e}) and ({next_s}–{next_e})."
                )

    with transaction.atomic():
        StudentWorkingHours.objects.filter(student=student_obj).delete()

        created_objs = []
        for vr in validated_ranges:
            created_objs.append(
                StudentWorkingHours(
                    student=student_obj,
                    weekday=vr['weekday'],
                    start_time=vr['start_time'],
                    end_time=vr['end_time']
                )
            )
        StudentWorkingHours.objects.bulk_create(created_objs)

        StudentSchedulePreference.objects.update_or_create(
            student=student_obj,
            defaults={'is_custom': is_custom}
        )

    return StudentWorkingHours.objects.filter(student=student_obj).order_by('weekday', 'start_time')


def add_student_leave(actor, student, start_at, end_at, all_day=False, reason=""):
    """
    Schedules an unavailability/leave period for a student.
    Actor can be Admin, Faculty, or the student themselves.
    """
    student_id = student.id if hasattr(student, 'id') else int(student)
    try:
        student_obj = User.objects.get(id=student_id)
    except User.DoesNotExist:
        raise AvailabilityServiceException("NOT_FOUND", "Student not found.")

    if not is_admin_user(actor) and not is_faculty_user(actor) and actor.id != student_obj.id:
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to create leave for this student.")

    tz = timezone.get_current_timezone()
    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, tz)
    if timezone.is_naive(end_at):
        end_at = timezone.make_aware(end_at, tz)

    if end_at <= start_at:
        raise AvailabilityServiceException(INVALID_HOURS, "Leave end_at must be strictly greater than start_at.")

    # Check for overlapping existing leaves
    if StudentLeave.objects.filter(student=student_obj, start_at__lt=end_at, end_at__gt=start_at).exists():
        raise AvailabilityServiceException(LEAVE_OVERLAP, "A student leave already covers this time range.")

    leave = StudentLeave.objects.create(
        student=student_obj,
        start_at=start_at,
        end_at=end_at,
        all_day=all_day,
        reason=(reason or '').strip(),
        created_by=actor
    )
    return leave


def update_student_leave(actor, leave, start_at, end_at, all_day=False, reason=""):
    """
    Updates an existing student leave.
    Only the student who owns the leave can edit it, and only strictly before its leave date.
    Administrators cannot edit student leaves.
    """
    if is_admin_user(actor):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "Administrators cannot edit student leaves.")

    if not (is_student_user(actor) and leave.student_id == actor.id):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to edit this leave.")

    _ensure_before_leave_day(leave)

    tz = timezone.get_current_timezone()
    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, tz)
    if timezone.is_naive(end_at):
        end_at = timezone.make_aware(end_at, tz)

    if end_at <= start_at:
        raise AvailabilityServiceException(INVALID_HOURS, "Leave end_at must be strictly greater than start_at.")

    now = timezone.now()
    if end_at <= now:
        raise AvailabilityServiceException(PAST_LEAVE, "Leave end time must be in the future.")

    if StudentLeave.objects.filter(
        student=leave.student,
        start_at__lt=end_at,
        end_at__gt=start_at
    ).exclude(id=leave.id).exists():
        raise AvailabilityServiceException(LEAVE_OVERLAP, "A student leave already covers this time range.")

    leave.start_at = start_at
    leave.end_at = end_at
    leave.all_day = all_day
    leave.reason = (reason or '').strip()
    leave.save(update_fields=['start_at', 'end_at', 'all_day', 'reason'])
    return leave


def delete_student_leave(actor, leave):
    """
    Deletes a student leave.
    Only the student who owns the leave can delete it, and only strictly before its leave date.
    Administrators cannot delete student leaves.
    """
    if is_admin_user(actor):
        raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "Administrators cannot delete student leaves.")

    if is_student_user(actor) and leave.student_id == actor.id:
        _ensure_before_leave_day(leave)
        leave.delete()
        return True

    raise AvailabilityServiceException(UNAUTHORIZED_ACTION, "You are not authorized to delete this leave.")


def check_student_available(student, start_at, end_at, exclude_session_id=None):
    """
    Checks if a student is available for a session from start_at to end_at.
    Returns a list of violation codes:
    - INSTITUTE_HOLIDAY
    - STUDENT_ON_LEAVE
    - STUDENT_BUSY
    - STUDENT_OUTSIDE_AVAILABILITY
    """
    from tutoring.models import Session, SessionParticipant

    violations = []
    tz = timezone.get_current_timezone()

    start_at = _ensure_datetime(start_at, tz)
    end_at = _ensure_datetime(end_at, tz)
    if not start_at or not end_at:
        return []

    local_start = timezone.localtime(start_at, tz)
    local_end = timezone.localtime(end_at, tz)

    # 1. Holiday check
    if InstituteHoliday.objects.filter(date=local_start.date()).exists():
        violations.append(INSTITUTE_HOLIDAY)

    # 2. Student Leave check
    if StudentLeave.objects.filter(student=student, start_at__lt=end_at, end_at__gt=start_at).exists():
        violations.append(STUDENT_ON_LEAVE)

    # 3. Overlapping session booking
    overlap_qs = SessionParticipant.objects.filter(
        student=student,
        status=SessionParticipant.BOOKED,
        session__status=Session.SCHEDULED,
        session__start_at__lt=end_at,
        session__end_at__gt=start_at
    )
    if exclude_session_id:
        overlap_qs = overlap_qs.exclude(session_id=exclude_session_id)
    if overlap_qs.exists():
        violations.append('STUDENT_BUSY')

    # 4. Weekly Working Hours
    pref = StudentSchedulePreference.objects.filter(student=student).first()
    if pref and pref.is_custom:
        if local_start.date() != local_end.date() and not (local_end.time() == datetime.time.min and (local_end.date() - local_start.date()).days == 1):
            if STUDENT_OUTSIDE_AVAILABILITY not in violations:
                violations.append(STUDENT_OUTSIDE_AVAILABILITY)
            return violations

        weekday = local_start.weekday()
        raw_ranges = list(StudentWorkingHours.objects.filter(
            student=student,
            weekday=weekday
        ).values_list('start_time', 'end_time'))

        merged_ranges = merge_time_ranges(raw_ranges)
        fits = False
        s_time = local_start.time()
        e_time = datetime.time(23, 59, 59) if (local_end.date() > local_start.date() and local_end.time() == datetime.time.min) else local_end.time()

        for w_s, w_e in merged_ranges:
            if w_s <= s_time and e_time <= w_e:
                fits = True
                break

        if not fits:
            if STUDENT_OUTSIDE_AVAILABILITY not in violations:
                violations.append(STUDENT_OUTSIDE_AVAILABILITY)

    return violations


def validate_students_availability(student_ids, start_at, end_at, exclude_session_id=None):
    """
    Validates availability for a collection of students during a scheduled session window.
    Returns:
    {
        'all_available': bool,
        'conflicts': [
            {
                'student_id': int,
                'student_name': str,
                'student_email': str,
                'violations': list,
                'reason': str,
                'message': str
            }
        ]
    }
    """
    from user_manager.models import User

    if not student_ids:
        return {'all_available': True, 'conflicts': []}

    tz = timezone.get_current_timezone()
    start_at = _ensure_datetime(start_at, tz)
    end_at = _ensure_datetime(end_at, tz)
    if not start_at or not end_at:
        return {'all_available': True, 'conflicts': []}

    clean_ids = set()
    for sid in student_ids:
        try:
            clean_ids.add(int(sid.id if hasattr(sid, 'id') else sid))
        except (ValueError, TypeError):
            pass

    conflicts = []
    students = User.objects.filter(id__in=list(clean_ids), is_active=True)
    for stu in students:
        v_list = check_student_available(stu, start_at, end_at, exclude_session_id=exclude_session_id)
        if v_list:
            reasons = []
            if INSTITUTE_HOLIDAY in v_list:
                reasons.append("Institute Holiday")
            if STUDENT_ON_LEAVE in v_list:
                reasons.append("On Leave")
            if 'STUDENT_BUSY' in v_list:
                reasons.append("In Another Session")
            if STUDENT_OUTSIDE_AVAILABILITY in v_list:
                reasons.append("Outside Available Hours")

            clean_reason = ", ".join(reasons)
            msg = f"{stu.name or stu.email}: {clean_reason}."
            conflicts.append({
                'student_id': stu.id,
                'student_name': stu.name or stu.email,
                'student_email': stu.email,
                'violations': v_list,
                'reason': clean_reason,
                'message': msg
            })

    return {
        'all_available': len(conflicts) == 0,
        'conflicts': conflicts
    }


def get_student_slots(student_id, date_obj, duration_minutes=15):
    """
    Computes available and unavailable time slots for a student on a given date.
    Returns:
    - holiday status
    - leave status & details (all day and partial leaves)
    - working hours configured for this weekday
    - list of compact time slots with status:
        AVAILABLE, ON_LEAVE, STUDENT_BUSY, OUTSIDE_HOURS
    """
    from user_manager.models import User
    from tutoring.models import Session, SessionParticipant
    from availability.models import (
        StudentWorkingHours,
        StudentLeave,
        StudentSchedulePreference,
        InstituteHoliday,
    )
    import datetime

    student = User.objects.filter(id=student_id).first()
    if not student:
        return {"error": "Student not found", "slots": []}

    tz = timezone.get_current_timezone()
    now_tz = timezone.now().astimezone(tz)

    # 1. Holiday Check
    is_holiday = InstituteHoliday.objects.filter(date=date_obj).exists()
    holiday_name = ""
    if is_holiday:
        h = InstituteHoliday.objects.filter(date=date_obj).first()
        holiday_name = h.name if h else "Institute Holiday"

    # Day boundaries
    day_start = timezone.make_aware(datetime.datetime.combine(date_obj, datetime.time.min), tz)
    day_end = timezone.make_aware(datetime.datetime.combine(date_obj, datetime.time.max), tz)
    next_day_start = timezone.make_aware(datetime.datetime.combine(date_obj + datetime.timedelta(days=1), datetime.time.min), tz)

    # 2. Leaves Check
    all_day_leave = StudentLeave.objects.filter(
        student_id=student_id,
        all_day=True,
        start_at__lt=next_day_start,
        end_at__gt=day_start
    ).first()

    partial_leaves = list(StudentLeave.objects.filter(
        student_id=student_id,
        all_day=False,
        start_at__lt=day_end,
        end_at__gt=day_start
    ))

    leaves_summary = []
    if all_day_leave:
        leaves_summary.append({
            "all_day": True,
            "reason": all_day_leave.reason or "On Leave",
            "start_time": "12:00 AM",
            "end_time": "11:59 PM",
        })
    for pl in partial_leaves:
        pl_start = timezone.localtime(pl.start_at, tz)
        pl_end = timezone.localtime(pl.end_at, tz)
        leaves_summary.append({
            "all_day": False,
            "reason": pl.reason or "Partial Leave",
            "start_time": pl_start.strftime("%I:%M %p"),
            "end_time": pl_end.strftime("%I:%M %p"),
        })

    # 3. Working Hours Check
    weekday = date_obj.weekday()
    pref = StudentSchedulePreference.objects.filter(student_id=student_id).first()
    is_custom = bool(pref and pref.is_custom)

    working_hours_ranges = []
    wh_records = []
    if is_custom:
        wh_records = list(StudentWorkingHours.objects.filter(
            student_id=student_id,
            weekday=weekday
        ).order_by('start_time'))
        for wh in wh_records:
            working_hours_ranges.append({
                "start_time": wh.start_time.strftime("%I:%M %p"),
                "end_time": wh.end_time.strftime("%I:%M %p"),
            })
    else:
        # Default: Full day available (standard daylight/active hours 08:00 AM - 09:00 PM)
        working_hours_ranges = [{"start_time": "08:00 AM", "end_time": "09:00 PM"}]

    # 4. Existing Sessions
    booked_sessions = list(SessionParticipant.objects.filter(
        student_id=student_id,
        status=SessionParticipant.BOOKED,
        session__status=Session.SCHEDULED,
        session__start_at__lt=day_end,
        session__end_at__gt=day_start
    ).select_related('session', 'session__course_subject__course', 'session__course_subject__subject'))

    sessions_summary = []
    for bp in booked_sessions:
        s = bp.session
        s_start = timezone.localtime(s.start_at, tz)
        s_end = timezone.localtime(s.end_at, tz)
        c_name = s.course_subject.course.name if s.course_subject and s.course_subject.course else "Session"
        sub_name = s.course_subject.subject.name if s.course_subject and s.course_subject.subject else ""
        title = f"{c_name} ({sub_name})" if sub_name else c_name
        sessions_summary.append({
            "session_id": s.id,
            "title": title,
            "start_time": s_start.strftime("%I:%M %p"),
            "end_time": s_end.strftime("%I:%M %p"),
            "start_at": s.start_at.isoformat(),
            "end_at": s.end_at.isoformat(),
        })

    # 5. Generate Time Slots (15-min start intervals evaluated over selected duration, matching faculty slots)
    duration_val = duration_minutes if (isinstance(duration_minutes, int) and duration_minutes > 0) else 15
    slot_interval = datetime.timedelta(minutes=duration_val)
    slot_step = datetime.timedelta(minutes=15)
    slots = []

    # Determine timeline window: 08:00 to 21:00 or custom bounds
    if is_custom and wh_records:
        day_open = min(wh.start_time for wh in wh_records)
        day_close = max(wh.end_time for wh in wh_records)
        start_bound = min(day_open, datetime.time(8, 0))
        end_bound = max(day_close, datetime.time(20, 0))
    else:
        start_bound = datetime.time(8, 0)
        end_bound = datetime.time(21, 0)

    cur_dt = timezone.make_aware(datetime.datetime.combine(date_obj, start_bound), tz)
    end_dt = timezone.make_aware(datetime.datetime.combine(date_obj, end_bound), tz)

    while cur_dt + slot_interval <= end_dt:
        cand_start = cur_dt
        cand_end = cur_dt + slot_interval
        time_label = cand_start.strftime("%I:%M %p")
        end_time_label = cand_end.strftime("%I:%M %p")

        status_code = "AVAILABLE"
        reason = "Available"
        is_past = (cand_start <= now_tz)

        # Check holiday
        if is_holiday:
            status_code = "HOLIDAY"
            reason = f"Institute Holiday: {holiday_name}"
        # Check all day leave
        elif all_day_leave:
            status_code = "ON_LEAVE"
            reason = f"On Leave: {all_day_leave.reason or 'Personal'}"
        else:
            # Check partial leave
            leaf_hit = next((pl for pl in partial_leaves if cand_start < pl.end_at and cand_end > pl.start_at), None)
            if leaf_hit:
                status_code = "ON_LEAVE"
                reason = f"On Leave: {leaf_hit.reason or 'Leave'}"
            else:
                # Check session booking
                sess_hit = next((bp.session for bp in booked_sessions if cand_start < bp.session.end_at and cand_end > bp.session.start_at), None)
                if sess_hit:
                    status_code = "STUDENT_BUSY"
                    c_n = sess_hit.course_subject.course.name if sess_hit.course_subject and sess_hit.course_subject.course else "Class"
                    reason = f"In Session: {c_n}"
                elif is_past:
                    status_code = "PAST"
                    reason = "Past time slot"
                elif is_custom:
                    # Check working hours
                    s_t = cand_start.time()
                    e_t = cand_end.time()
                    fits = any(wh.start_time <= s_t and e_t <= wh.end_time for wh in wh_records)
                    if not fits:
                        status_code = "OUTSIDE_HOURS"
                        reason = "Outside Available Hours"

        slots.append({
            "start_time": time_label,
            "end_time": end_time_label,
            "start_at": cand_start.isoformat(),
            "end_at": cand_end.isoformat(),
            "status": status_code,
            "is_available": (status_code == "AVAILABLE" and not is_past),
            "is_past": is_past,
            "reason": reason,
        })
        cur_dt += slot_step

    return {
        "student_id": student.id,
        "student_name": student.name or student.email,
        "student_email": student.email,
        "date": str(date_obj),
        "duration_minutes": duration_val,
        "is_holiday": is_holiday,
        "holiday_name": holiday_name,
        "on_leave": bool(all_day_leave or partial_leaves),
        "all_day_leave": bool(all_day_leave),
        "leaves": leaves_summary,
        "working_hours": working_hours_ranges,
        "is_custom": is_custom,
        "has_working_hours": len(working_hours_ranges) > 0,
        "sessions": sessions_summary,
        "slots": slots,
    }

