import datetime
from datetime import timedelta
import logging
import uuid
from django.conf import settings
from django.db import transaction, IntegrityError, models
from django.db.models import Sum
from django.utils import timezone

logger = logging.getLogger(__name__)

from course_manager.models import CourseSubjects, CourseEnrollment, FacultyCourseSubject
from course_manager.services import set_session_types
from system_manager.models import FacultyTimeSlot
from user_manager.models import User
from .constants import (
    DEFAULT_OPENING_CREDITS,
    ONE_TO_ONE_SESSION_COST,    
    GROUP_SESSION_COST_FOR_ONE_TO_ONE,
    STUDENT_CANCEL_REFUND_HOURS,
    SESSION_DURATION_MINUTES,
    GROUP_DURATION_CHOICES,
    ONE_TO_ONE_DURATION_CHOICES,
)
from .models import CreditLedger, Session, SessionParticipant, SessionRequest, SessionRefundRequest
from .credit_summary import (
    summarize_credits,
    get_student_credit_summary,
    get_previous_credit_cycles,
)


class TutoringServiceException(Exception):
    def __init__(self, code, message, extra_data=None):
        self.code = code
        self.message = message
        self.extra_data = extra_data or {}
        super().__init__(f"[{code}] {message}")


# Standard machine-readable error codes
INSUFFICIENT_CREDITS = 'INSUFFICIENT_CREDITS'
NOT_ONE_TO_ONE = 'NOT_ONE_TO_ONE'
FACULTY_NOT_MAPPED = 'FACULTY_NOT_MAPPED'
FACULTY_BUSY = 'FACULTY_BUSY'
STUDENT_BUSY = 'STUDENT_BUSY'
PAST_START = 'PAST_START'
ALREADY_CANCELLED = 'ALREADY_CANCELLED'
CANCEL_NOT_ALLOWED = 'CANCEL_NOT_ALLOWED'
NOT_ENROLLED = 'NOT_ENROLLED'
STUDENT_ALREADY_IN_SESSION = 'STUDENT_ALREADY_IN_SESSION'
SESSION_NOT_JOINABLE = 'SESSION_NOT_JOINABLE'
REQUEST_DUPLICATE = 'REQUEST_DUPLICATE'
ALREADY_DECIDED = 'ALREADY_DECIDED'
ALREADY_ONE_TO_ONE = 'ALREADY_ONE_TO_ONE'
NOT_GROUP_ENROLLED = 'NOT_GROUP_ENROLLED'


def get_balance(student):
    """
    Returns the sum of all ledger amounts for the student.
    Never uses a cached column.
    """
    student_id = student.id if hasattr(student, 'id') else student
    result = CreditLedger.objects.filter(student_id=student_id).aggregate(
        total=models.Sum('amount')
    )['total']
    return result or 0


def _format_session_name_date(session, tz=None):
    """Build a human-readable session name and date label without exposing internal session IDs."""
    if not session:
        return "Scheduled Session"
    title = (getattr(session, 'title', '') or '').strip()
    cs = getattr(session, 'course_subject', None)
    course_name = getattr(getattr(cs, 'course', None), 'name', '') if cs else ''
    subject_name = getattr(getattr(cs, 'subject', None), 'name', '') if cs else ''
    if course_name and subject_name:
        cs_label = f"{course_name} - {subject_name}"
    else:
        cs_label = course_name or subject_name
    name = title or cs_label or "Tutoring Session"
    start_at = getattr(session, 'start_at', None)
    if start_at:
        dt = start_at.astimezone(tz) if tz else timezone.localtime(start_at)
        return f"{name} ({dt.strftime('%d %b %Y, %I:%M %p')})"
    return name


def format_session_credit_description(
    session,
    action=None,
    minutes=None,
    minutes_detail=None,
    series_seq=None,
    series_total=None,
):
    """
    Build a readable CreditLedger description containing session title,
    session type (including recurring sequence), course-subject, and minutes,
    without exposing internal session IDs.
    """
    if not session:
        return (action or "Session credit entry")[:255]

    session_type_label = "1 on 1 Session" if session.session_type == Session.ONE_TO_ONE else "Group Session"

    if series_seq is None or series_total is None:
        from .models import SessionSeriesOccurrence
        occ = SessionSeriesOccurrence.objects.filter(session_id=session.id).select_related('series').first()
        if occ:
            series_seq = occ.sequence
            series_total = SessionSeriesOccurrence.objects.filter(series_id=occ.series_id).count()

    if series_seq and series_total:
        type_label = f"Recurring {session_type_label} ({series_seq}/{series_total})"
    else:
        type_label = session_type_label

    title = (getattr(session, 'title', '') or '').strip()

    cs = getattr(session, 'course_subject', None)
    course_name = getattr(getattr(cs, 'course', None), 'name', '') if cs else ''
    subject_name = getattr(getattr(cs, 'subject', None), 'name', '') if cs else ''
    if course_name and subject_name:
        cs_label = f"{course_name} - {subject_name}"
    else:
        cs_label = course_name or subject_name

    if minutes_detail:
        min_label = minutes_detail
    else:
        resolved_mins = minutes if minutes is not None else getattr(session, 'scheduled_minutes', 0)
        if (not resolved_mins) and getattr(session, 'start_at', None) and getattr(session, 'end_at', None):
            resolved_mins = int(round((session.end_at - session.start_at).total_seconds() / 60.0))
        min_label = f"{int(resolved_mins)} min" if resolved_mins else ""

    parts = [p for p in [title, type_label, cs_label, min_label] if p]
    body = " | ".join(parts)
    if action:
        return f"{action}: {body}"[:255]
    return body[:255]


def grant_opening_credits(student, amount=DEFAULT_OPENING_CREDITS):
    """
    Grants the initial credits to a 1:1 student.
    Idempotent: Enforced via UniqueConstraint on (student, entry_type='OPENING').
    An amount of 0 skips the grant.
    """
    if amount == 0:
        return None

    student_obj = User.objects.get(id=student.id) if hasattr(student, 'id') else User.objects.get(id=student)
    if CreditLedger.objects.filter(student=student_obj, entry_type=CreditLedger.OPENING).exists():
        return None

    try:
        return CreditLedger.objects.create(
            student=student_obj,
            amount=amount,
            entry_type=CreditLedger.OPENING,
            reason="Initial 1 on 1 opening credits grant"
        )
    except IntegrityError:
        # Race condition handled by database unique constraint
        return None



def charge(student, amount, session=None, reason=""):
    """
    Records a session charge (negative ledger amount).
    """
    if amount <= 0:
        raise ValueError("Charge amount must be positive.")
    student_obj = User.objects.get(id=student.id) if hasattr(student, 'id') else User.objects.get(id=student)
    return CreditLedger.objects.create(
        student=student_obj,
        amount=-amount,
        entry_type=CreditLedger.SESSION_CHARGE,
        session=session,
        reason=reason
    )


def refund(student, amount, session=None, reason=""):
    """
    Records a refund (positive ledger amount).
    """
    if amount <= 0:
        raise ValueError("Refund amount must be positive.")
    student_obj = User.objects.get(id=student.id) if hasattr(student, 'id') else User.objects.get(id=student)
    return CreditLedger.objects.create(
        student=student_obj,
        amount=amount,
        entry_type=CreditLedger.REFUND,
        session=session,
        reason=reason
    )


def adjust(admin, student, amount=None, set_balance_to=None, reason=None, entry_type=None):
    """
    Adjusts the credit balance for a student.
    Accepts either signed amount or set_balance_to (exactly one).
    Mandatory reason required.
    Balance must never be negative.
    Amount / target balance cannot exceed 60,000 minutes.
    Supports entry_type (e.g. PURCHASE, ADMIN_ADJUSTMENT) and dispatches student email notification.
    """
    MAX_CREDIT_TX_AMOUNT = 60000

    if (amount is None and set_balance_to is None) or (amount is not None and set_balance_to is not None):
        raise TutoringServiceException(
            "INVALID_PARAMETERS",
            "Provide either amount or set_balance_to, but not both."
        )

    if not reason or not str(reason).strip():
        raise TutoringServiceException(
            "REASON_REQUIRED",
            "A reason is mandatory for credit adjustments."
        )

    if set_balance_to is not None and set_balance_to > MAX_CREDIT_TX_AMOUNT:
        raise TutoringServiceException(
            "INVALID_AMOUNT",
            "Target credit balance cannot exceed 60,000 minutes."
        )

    if amount is not None and (amount == 0 or abs(amount) > MAX_CREDIT_TX_AMOUNT):
        raise TutoringServiceException(
            "INVALID_AMOUNT",
            "Credit amount must be between 1 and 60,000 minutes."
        )

    student_id = student.id if hasattr(student, 'id') else student

    with transaction.atomic():
        # Lock student User row
        student_user = User.objects.select_for_update().get(id=student_id)
        current_balance = get_balance(student_user)

        if set_balance_to is not None:
            if set_balance_to < 0:
                raise TutoringServiceException(
                    INSUFFICIENT_CREDITS,
                    "Credit balance cannot be set to a negative number."
                )
            delta = set_balance_to - current_balance
            action_type = "SET_BALANCE"
        else:
            delta = amount
            if current_balance + delta < 0:
                raise TutoringServiceException(
                    INSUFFICIENT_CREDITS,
                    f"Deduction exceeds balance. Current: {current_balance}, Attempted change: {delta}."
                )
            if delta < 0:
                action_type = "DEDUCT"
            elif entry_type == CreditLedger.PURCHASE:
                action_type = "PURCHASE"
            else:
                action_type = "BONUS"

        if delta == 0:
            return current_balance

        chosen_entry_type = entry_type or CreditLedger.ADMIN_ADJUSTMENT
        if chosen_entry_type not in dict(CreditLedger.ENTRY_TYPE_CHOICES):
            chosen_entry_type = CreditLedger.ADMIN_ADJUSTMENT

        clean_reason = str(reason).strip()
        ledger = CreditLedger.objects.create(
            student=student_user,
            amount=delta,
            entry_type=chosen_entry_type,
            reason=clean_reason,
            created_by=admin
        )
        new_balance = current_balance + delta

        def _send_credit_email(
            eid=uuid.uuid4().hex,
            stu_id=student_user.id,
            adm_id=getattr(admin, 'id', None),
            act=action_type,
            amt=delta,
            prev_b=current_balance,
            new_b=new_balance,
            rsn=clean_reason,
            led_id=ledger.id,
        ):
            try:
                from notification_manager.session_email_tasks import send_credit_transaction_email_task
                send_credit_transaction_email_task.delay(
                    event_id=eid,
                    student_id=stu_id,
                    admin_id=adm_id,
                    action_type=act,
                    amount_delta=amt,
                    previous_balance=prev_b,
                    new_balance=new_b,
                    reason=rsn,
                    ledger_id=led_id,
                )
            except Exception as e:
                logger.warning(f"Could not queue credit transaction email for student {stu_id}: {e}")

        transaction.on_commit(_send_credit_email)
        return new_balance


def calculate_one_to_one_credits(duration_minutes):
    """
    60 minutes = 60 credits
    120 minutes = 120 credits
    Scale proportionally with duration: round((duration_minutes / 60.0) * ONE_TO_ONE_SESSION_COST)
    """
    return int(round((duration_minutes / 60.0) * ONE_TO_ONE_SESSION_COST))


def check_occurrence_timing(session_type, start_at, duration_minutes, now=None):
    """
    Shared helper validating duration choices and future start time.
    Returns list of violation dicts: [{'code', 'message', 'extra_data'}].
    """
    violations = []
    allowed = ONE_TO_ONE_DURATION_CHOICES if session_type == Session.ONE_TO_ONE else GROUP_DURATION_CHOICES
    if duration_minutes not in allowed:
        violations.append({
            'code': 'INVALID_DURATION',
            'message': f"Duration must be one of {allowed} minutes.",
            'extra_data': {}
        })
        return violations

    if not start_at:
        violations.append({'code': PAST_START, 'message': "Start time is required.", 'extra_data': {}})
        return violations

    ref_now = now or timezone.now()
    if start_at <= ref_now:
        violations.append({'code': PAST_START, 'message': "Session start time must be in the future.", 'extra_data': {}})

    return violations


def check_occurrence_availability(session_type, faculty, student_users, start_at, end_at, override_availability=False):
    """
    Shared helper checking faculty and student availability (working hours, leaves, holidays).
    Returns list of violation dicts: [{'code', 'message', 'extra_data'}].
    """
    from .constants import ENFORCE_AVAILABILITY
    violations = []
    if not ENFORCE_AVAILABILITY:
        return violations

    from availability.constants import OUTSIDE_AVAILABILITY
    from availability.services import check_available, check_student_available, validate_students_availability
    fac_violations = check_available(faculty, start_at, end_at)
    if override_availability:
        # Admin override bypasses faculty working hours only (still blocks faculty leave & institute holidays)
        fac_violations = [v for v in fac_violations if v != OUTSIDE_AVAILABILITY]
    if fac_violations:
        violations.append({
            'code': fac_violations[0],
            'message': f"Faculty availability violation: {fac_violations[0]}",
            'extra_data': {'violations': fac_violations}
        })

    if student_users:
        if session_type == Session.ONE_TO_ONE and len(student_users) == 1:
            stu = student_users[0]
            stu_violations = check_student_available(stu, start_at, end_at)
            if stu_violations:
                s_name = stu.name or stu.get_full_name() or stu.email
                violations.append({
                    'code': stu_violations[0],
                    'message': f"Student availability conflict: {s_name} is unavailable ({stu_violations[0]}).",
                    'extra_data': {'student_violations': stu_violations, 'student_id': stu.id}
                })
        else:
            s_ids = [s.id for s in student_users]
            stu_val = validate_students_availability(s_ids, start_at, end_at)
            if not stu_val['all_available']:
                conflicts_msg = "; ".join([c['message'] for c in stu_val['conflicts']])
                violations.append({
                    'code': 'STUDENT_UNAVAILABLE',
                    'message': f"Student availability conflict: {conflicts_msg}",
                    'extra_data': {'conflicts': stu_val['conflicts']}
                })

    return violations


def check_occurrence_zoom_capacity(session_type, mode, faculty, course_subject, start_at, end_at, duration_minutes, student=None):
    """
    Shared helper running pre-booking validators (e.g. Zoom host capacity for ONLINE sessions).
    Returns list of violation dicts: [{'code', 'message', 'extra_data'}].
    """
    if mode != Session.ONLINE:
        return []

    from .validators import run_pre_booking_validators
    try:
        kwargs = {
            'session_type': session_type,
            'mode': mode,
            'faculty': faculty,
            'start_at': start_at,
            'end_at': end_at,
            'duration_minutes': duration_minutes,
            'course_subject': course_subject,
        }
        if student is not None:
            kwargs['student'] = student
        run_pre_booking_validators(**kwargs)
        return []
    except TutoringServiceException as e:
        return [{'code': e.code, 'message': e.message, 'extra_data': e.extra_data}]


def check_occurrence_overlaps(session_type, faculty, course_subject, student_users, start_at, end_at, override_availability=False, include_group_details=True):
    """
    Shared helper checking faculty session overlaps, course-subject overlaps,
    faculty 15m rest period (1:1), booked FacultyTimeSlots, and student session overlaps.
    Returns list of violation dicts: [{'code', 'message', 'extra_data'}].
    """
    violations = []

    # 1. Overlapping Session for faculty
    overlapping_faculty_qs = Session.objects.filter(
        faculty=faculty,
        status=Session.SCHEDULED,
        start_at__lt=end_at,
        end_at__gt=start_at
    )
    if session_type == Session.ONE_TO_ONE and include_group_details:
        overlapping_faculty_sessions = list(overlapping_faculty_qs.select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty'
        ).prefetch_related('participants__student'))
        if overlapping_faculty_sessions:
            overlapping_groups = [s for s in overlapping_faculty_sessions if s.session_type == Session.GROUP]
            extra_data = {}
            if overlapping_groups:
                from .serializers import SessionSerializer
                extra_data['group_sessions'] = SessionSerializer(overlapping_groups, many=True).data
                extra_data['has_overlapping_group_session'] = True
                extra_data['matching_group_session'] = SessionSerializer(overlapping_groups[0]).data
            violations.append({
                'code': FACULTY_BUSY,
                'message': "Faculty is already scheduled for another session during this time.",
                'extra_data': extra_data
            })
    elif overlapping_faculty_qs.exists():
        violations.append({
            'code': FACULTY_BUSY,
            'message': "Faculty has an overlapping scheduled session.",
            'extra_data': {}
        })

    # 2. Overlapping scheduled sessions for the same course and subject
    overlapping_course_sessions = Session.objects.filter(
        course_subject=course_subject,
        status=Session.SCHEDULED,
        start_at__lt=end_at,
        end_at__gt=start_at
    )
    if overlapping_course_sessions.exists():
        s_conflict = overlapping_course_sessions.select_related('faculty', 'course_subject__course', 'course_subject__subject').first()
        fac_str = s_conflict.faculty.name or s_conflict.faculty.email if s_conflict.faculty else "another faculty"
        course_name = s_conflict.course_subject.course.name if s_conflict.course_subject and s_conflict.course_subject.course else "this course"
        subject_name = s_conflict.course_subject.subject.name if s_conflict.course_subject and s_conflict.course_subject.subject else "subject"
        violations.append({
            'code': 'COURSE_SUBJECT_BUSY',
            'message': f"Another session for {course_name} — {subject_name} is already scheduled during this time with {fac_str}.",
            'extra_data': {}
        })

    # 3. Faculty 15-minute rest period check (1:1 only, unless overridden)
    if session_type == Session.ONE_TO_ONE and not override_availability:
        rest_gap = timedelta(minutes=15)
        prior_session = Session.objects.filter(
            faculty=faculty,
            status__in=[Session.SCHEDULED, Session.COMPLETED],
            end_at__gt=start_at - rest_gap,
            end_at__lte=start_at
        ).first()
        if prior_session:
            violations.append({
                'code': 'FACULTY_REST_PERIOD',
                'message': f"Faculty requires a 15-minute rest period after {_format_session_name_date(prior_session)}.",
                'extra_data': {}
            })
        next_session = Session.objects.filter(
            faculty=faculty,
            status__in=[Session.SCHEDULED, Session.COMPLETED],
            start_at__gte=end_at,
            start_at__lt=end_at + rest_gap
        ).first()
        if next_session:
            violations.append({
                'code': 'FACULTY_REST_PERIOD',
                'message': f"Faculty requires a 15-minute rest period before {_format_session_name_date(next_session)}.",
                'extra_data': {}
            })

    # 4. Overlapping booked FacultyTimeSlot
    proj_tz = timezone.get_current_timezone()
    local_start = timezone.localtime(start_at, proj_tz)
    local_end = timezone.localtime(end_at, proj_tz)
    booked_slots = FacultyTimeSlot.objects.filter(
        faculty=faculty,
        is_booked=True,
        date__gte=local_start.date() - timedelta(days=1),
        date__lte=local_end.date() + timedelta(days=1),
    )
    for slot in booked_slots:
        slot_start = timezone.make_aware(datetime.datetime.combine(slot.date, slot.start_time), proj_tz)
        slot_end = timezone.make_aware(datetime.datetime.combine(slot.date, slot.end_time), proj_tz)
        if slot_start < end_at and slot_end > start_at:
            violations.append({
                'code': FACULTY_BUSY,
                'message': "Faculty has a booked timeslot during this time.",
                'extra_data': {}
            })
            break

    # 5. Overlapping SessionParticipant for student(s)
    if student_users:
        s_ids = [s.id for s in student_users]
        if SessionParticipant.objects.filter(
            student_id__in=s_ids,
            status=SessionParticipant.BOOKED,
            session__status=Session.SCHEDULED,
            session__start_at__lt=end_at,
            session__end_at__gt=start_at
        ).exists():
            violations.append({
                'code': STUDENT_BUSY,
                'message': "Student is already booked for another session during this time.",
                'extra_data': {}
            })

    return violations


def validate_occurrence_checks(
    *,
    session_type,
    mode,
    faculty,
    course_subject,
    student_users,
    start_at,
    end_at,
    duration_minutes,
    override_availability=False,
    include_group_details=False,
    now=None,
):
    """
    Runs all per-occurrence validation checks in the canonical order and returns
    a list of violation dicts [{'code', 'message', 'extra_data'}]. Empty = OK.
    """
    violations = []
    violations.extend(check_occurrence_timing(session_type, start_at, duration_minutes, now=now))
    violations.extend(check_occurrence_availability(
        session_type, faculty, student_users, start_at, end_at, override_availability=override_availability
    ))
    violations.extend(check_occurrence_zoom_capacity(
        session_type, mode, faculty, course_subject, start_at, end_at, duration_minutes,
        student=student_users[0] if (session_type == Session.ONE_TO_ONE and len(student_users) == 1) else None
    ))
    violations.extend(check_occurrence_overlaps(
        session_type, faculty, course_subject, student_users, start_at, end_at,
        override_availability=override_availability, include_group_details=include_group_details
    ))
    return violations


def _resolve_topic_subtopic(course_subject, topic_id=None, subtopic_id=None):
    """Validates optional Topic and SubTopic belonging to `course_subject`."""
    from course_manager.models import Topic, SubTopic
    topic_obj = None
    subtopic_obj = None
    if subtopic_id:
        try:
            subtopic_obj = SubTopic.objects.select_related('topic').get(id=int(subtopic_id))
        except (SubTopic.DoesNotExist, ValueError, TypeError):
            raise TutoringServiceException("INVALID_SUBTOPIC", "Selected subtopic does not exist.")
        if subtopic_obj.topic.course_subject_id != course_subject.id:
            raise TutoringServiceException("INVALID_SUBTOPIC", "Selected subtopic does not belong to the chosen subject.")
        if topic_id and int(topic_id) != subtopic_obj.topic_id:
            raise TutoringServiceException("INVALID_SUBTOPIC", "Selected subtopic does not belong to the chosen topic.")
        topic_obj = subtopic_obj.topic
    elif topic_id:
        try:
            topic_obj = Topic.objects.get(id=int(topic_id), course_subject=course_subject)
        except (Topic.DoesNotExist, ValueError, TypeError):
            raise TutoringServiceException("INVALID_TOPIC", "Selected topic does not belong to the chosen subject.")
    return topic_obj, subtopic_obj


def book_one_to_one(student, course_subject_id, faculty_id, start_at, mode, location="", duration_minutes=60, booked_by=None, override_availability=False, title="", topic_id=None, subtopic_id=None):
    """
    Books a 1:1 session:
    1. Lock faculty and student User rows in ascending ID order inside transaction.atomic.
    2. Validate student role, 1:1 enrollment, active mapped faculty, future start time.
    3. Check faculty availability (working hours, leaves, holidays).
    4. Check for overlapping faculty sessions, booked FacultyTimeSlots, and student sessions.
    5. Validate student credit balance >= credits required (60m = 60 credits, 120m = 120 credits).
    6. Create Session, SessionParticipant, and CreditLedger charge.
    """
    student_id = student.id if hasattr(student, 'id') else int(student)
    faculty_id = int(faculty_id)
    duration_minutes = int(duration_minutes or 60)

    if duration_minutes not in ONE_TO_ONE_DURATION_CHOICES:
        raise TutoringServiceException("INVALID_DURATION", f"Duration must be one of {ONE_TO_ONE_DURATION_CHOICES} minutes.")

    if not start_at:
        raise TutoringServiceException(PAST_START, "Start time is required.")

    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, timezone.get_current_timezone())

    now = timezone.now()
    if start_at <= now:
        raise TutoringServiceException(PAST_START, "Session start time must be in the future.")

    end_at = start_at + timedelta(minutes=duration_minutes)
    credits_to_charge = calculate_one_to_one_credits(duration_minutes)

    # 1. Atomic transaction with deadlock-free row locking
    with transaction.atomic():
        first_id, second_id = sorted([student_id, faculty_id])
        locked_users = {
            u.id: u for u in User.objects.select_for_update().filter(id__in=[first_id, second_id])
        }

        locked_student = locked_users.get(student_id)
        locked_faculty = locked_users.get(faculty_id)

        # 2. Validation
        if not locked_student or not locked_student.is_active or not (locked_student.role and locked_student.role.name == 'student'):
            raise TutoringServiceException(NOT_ONE_TO_ONE, "Invalid or inactive student.")

        try:
            course_subject = CourseSubjects.objects.select_related('course', 'subject').get(id=course_subject_id)
        except CourseSubjects.DoesNotExist:
            raise TutoringServiceException("INVALID_COURSE_SUBJECT", "Course-subject does not exist.")

        # Check 1:1 enrollment
        has_one_to_one = CourseEnrollment.objects.filter(
            student=locked_student,
            course=course_subject.course,
            is_one_to_one=True
        ).exists()
        if not has_one_to_one:
            raise TutoringServiceException(
                NOT_ONE_TO_ONE,
                "Student is not enrolled with 1 on 1 tutoring privileges for this course."
            )

        # Check faculty role and mapping
        if not locked_faculty or not locked_faculty.is_active or not (locked_faculty.role and locked_faculty.role.name == 'faculty'):
            raise TutoringServiceException(FACULTY_NOT_MAPPED, "Faculty is not active or does not have faculty role.")

        is_mapped = FacultyCourseSubject.objects.filter(
            faculty=locked_faculty,
            course_subject=course_subject
        ).exists()
        if not is_mapped:
            raise TutoringServiceException(
                FACULTY_NOT_MAPPED,
                "The selected faculty is not assigned to teach this course-subject."
            )

        # Check Faculty & Student Availability (if enabled)
        avail_violations = check_occurrence_availability(
            Session.ONE_TO_ONE, locked_faculty, [locked_student], start_at, end_at,
            override_availability=override_availability
        )
        if avail_violations:
            v = avail_violations[0]
            raise TutoringServiceException(v['code'], v['message'], extra_data=v.get('extra_data'))

        # Pre-booking validators (e.g. Zoom host capacity for ONLINE sessions)
        zoom_violations = check_occurrence_zoom_capacity(
            Session.ONE_TO_ONE, mode, locked_faculty, course_subject, start_at, end_at, duration_minutes, student=locked_student
        )
        if zoom_violations:
            v = zoom_violations[0]
            raise TutoringServiceException(v['code'], v['message'], extra_data=v.get('extra_data'))

        # 3. Overlap Checks (faculty, course_subject, rest period, booked slots, student)
        overlap_violations = check_occurrence_overlaps(
            Session.ONE_TO_ONE, locked_faculty, course_subject, [locked_student], start_at, end_at,
            override_availability=override_availability, include_group_details=True
        )
        if overlap_violations:
            v = overlap_violations[0]
            raise TutoringServiceException(v['code'], v['message'], extra_data=v.get('extra_data'))

        # 4. Check Credit Balance
        balance = get_balance(locked_student)
        if balance < credits_to_charge:
            raise TutoringServiceException(
                INSUFFICIENT_CREDITS,
                f"Insufficient credits. Booking requires {credits_to_charge} credits, but current balance is {balance}."
            )

        # 5. Create Session, Participant, and CreditLedger charge
        topic_obj, subtopic_obj = _resolve_topic_subtopic(course_subject, topic_id=topic_id, subtopic_id=subtopic_id)
        session = Session.objects.create(
            course_subject=course_subject,
            title=(title or '').strip(),
            topic=topic_obj,
            subtopic=subtopic_obj,
            faculty=locked_faculty,
            session_type=Session.ONE_TO_ONE,
            mode=mode,
            location=location or '',
            start_at=start_at,
            end_at=end_at,
            status=Session.SCHEDULED,
            created_by=booked_by or locked_student
        )

        SessionParticipant.objects.create(
            session=session,
            student=locked_student,
            status=SessionParticipant.BOOKED,
            credits_charged=credits_to_charge
        )

        CreditLedger.objects.create(
            student=locked_student,
            amount=-credits_to_charge,
            entry_type=CreditLedger.SESSION_CHARGE,
            reason=format_session_credit_description(session, minutes=duration_minutes),
            session=session,
            created_by=booked_by or locked_student
        )

        booker = booked_by or locked_student
        transaction.on_commit(lambda s_id=session.id, act=booker, eid=uuid.uuid4().hex: _dispatch_session_scheduled(s_id, actor=act, event_id=eid, source="BOOK_ONE_TO_ONE"))

        return session


def cancel_session(actor, session, reason="", source=None, series_id=None):
    """
    Cancels a session (1:1 or GROUP):
    - 1:1 sessions:
      - Allowed for admin, session faculty, or booked student.
      - Refund: admin/faculty always full refund; student > 1h full refund, <= 1h (within 1h) no refund.
    - GROUP sessions:
      - Allowed for admin or session faculty only (students get CANCEL_NOT_ALLOWED).
      - All BOOKED participants become CANCELLED with a full refund of credits_charged.
    - Only SCHEDULED sessions starting in the future.
    - Idempotent: cannot refund or cancel twice.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)

    with transaction.atomic():
        # Lock session row
        try:
            locked_session = Session.objects.select_for_update().get(id=session_id)
        except Session.DoesNotExist:
            raise TutoringServiceException("NOT_FOUND", "Session does not exist.")

        if locked_session.status == Session.CANCELLED:
            raise TutoringServiceException(ALREADY_CANCELLED, "This session has already been cancelled.")

        is_completed = (locked_session.status == Session.COMPLETED)
        if not is_completed and locked_session.status != Session.SCHEDULED:
            raise TutoringServiceException(CANCEL_NOT_ALLOWED, "Only scheduled or completed sessions can be cancelled.")

        # Determine actor roles
        is_admin = getattr(actor, 'is_superuser', False) or (getattr(actor, 'role', None) and actor.role.name == 'admin')
        is_faculty = (locked_session.faculty_id == getattr(actor, 'id', None))
        is_student = locked_session.participants.filter(student=actor, status=SessionParticipant.BOOKED).exists()

        now = timezone.now()
        if is_completed:
            if not is_admin:
                raise TutoringServiceException(CANCEL_NOT_ALLOWED, "Only administrators can cancel or correct completed sessions.")
            refund_applies = True
        else:
            if locked_session.start_at <= now:
                raise TutoringServiceException(PAST_START, "Past sessions cannot be cancelled.")

            if locked_session.session_type == Session.GROUP:
                if not (is_admin or is_faculty):
                    raise TutoringServiceException(CANCEL_NOT_ALLOWED, "Students cannot cancel group sessions.")
                refund_applies = True
            else:
                if not (is_admin or is_faculty or is_student):
                    raise TutoringServiceException(CANCEL_NOT_ALLOWED, "You are not authorized to cancel this session.")

                refund_applies = False
                if is_admin or is_faculty:
                    refund_applies = True
                elif is_student:
                    hours_to_start = (locked_session.start_at - now).total_seconds() / 3600.0
                    if hours_to_start > STUDENT_CANCEL_REFUND_HOURS:
                        refund_applies = True

        # Update Session
        locked_session.status = Session.CANCELLED
        locked_session.cancelled_at = now
        locked_session.cancelled_by = actor
        locked_session.cancel_reason = reason.strip() if reason else ''
        locked_session.save(update_fields=['status', 'cancelled_at', 'cancelled_by', 'cancel_reason', 'updated_at'])

        # Update Participants & CreditLedger (idempotent, records compensating transaction instead of deleting original audit entry)
        participants_to_cancel = list(locked_session.participants.exclude(status=SessionParticipant.CANCELLED).select_related('student'))
        for participant in participants_to_cancel:
            participant.status = SessionParticipant.CANCELLED
            participant.save(update_fields=['status'])

            if refund_applies:
                already_refunded = CreditLedger.objects.filter(
                    session=locked_session,
                    student=participant.student,
                    entry_type=CreditLedger.REFUND
                ).exists()

                charge_entry = CreditLedger.objects.filter(
                    session=locked_session,
                    student=participant.student,
                    entry_type=CreditLedger.SESSION_CHARGE
                ).first()
                amount_to_refund = abs(charge_entry.amount) if charge_entry else participant.credits_charged

                if not already_refunded and amount_to_refund > 0:
                    CreditLedger.objects.create(
                        student=participant.student,
                        amount=amount_to_refund,
                        entry_type=CreditLedger.REFUND,
                        reason=format_session_credit_description(
                            locked_session,
                            action="Cancelled Session Refund",
                            minutes=amount_to_refund,
                        ),
                        session=locked_session,
                        created_by=actor
                    )

        transaction.on_commit(lambda s_id=locked_session.id, act=actor, eid=uuid.uuid4().hex, r=reason, src=source or "CANCEL_SESSION", ser_id=series_id: _dispatch_session_cancelled(s_id, actor=act, event_id=eid, source=src, reason=r, series_id=ser_id))

        # Re-sync faculty payout to remove cancelled session from completed lines
        try:
            from payouts.services import sync_payout_for_session
            sync_payout_for_session(locked_session)
        except Exception as payout_err:
            logger.error(f"Error syncing payout after session #{locked_session.id} cancellation: {payout_err}", exc_info=True)

        return locked_session, refund_applies


def calculate_group_session_credits_for_1to1(duration_minutes):
    """
    Calculate credit deduction for 1:1 students in a Group Session:
    50% of the total session duration in minutes.
    - 120 minutes -> 60 credits
    - 90 minutes -> 45 credits
    - 60 minutes -> 30 credits
    - 40 minutes -> 20 credits
    - 30 minutes -> 15 credits
    - 15 minutes -> 7.5 credits, if fractional credits are supported.
    """
    if not duration_minutes:
        return 0
    val = float(duration_minutes) * 0.5
    return int(val) if val.is_integer() else val


def create_group_session(
    admin,
    course_subject_id,
    faculty_id,
    start_at,
    duration_minutes,
    mode,
    location="",
    student_ids=None,
    one_to_one_student_ids=None,
    group_student_ids=None,
    override_availability=False,
    creator=None,
    title="",
    topic_id=None,
    subtopic_id=None,
):
    """
    Creates a new GROUP session with validations:
    - faculty active, faculty role, mapped in FacultyCourseSubject
    - duration_minutes in GROUP_DURATION_CHOICES ([60, 120])
    - start_at in the future
    - faculty availability (working hours, leaves, holidays) unless admin overrides
    - no overlap with faculty's SCHEDULED sessions or booked FacultyTimeSlot rows
    Enrolls group students (0 credits) and 1:1 students (scaled credits: 40 for 60m, 80 for 120m).
    """
    if duration_minutes not in GROUP_DURATION_CHOICES:
        raise TutoringServiceException("INVALID_DURATION", f"Duration must be one of {GROUP_DURATION_CHOICES} minutes.")

    if mode not in [Session.ONLINE, Session.OFFLINE]:
        raise TutoringServiceException("INVALID_MODE", "Mode must be ONLINE or OFFLINE.")

    now = timezone.now()
    if start_at <= now:
        raise TutoringServiceException(PAST_START, "Session start time must be in the future.")

    try:
        cs = CourseSubjects.objects.select_related('course', 'subject').get(id=course_subject_id)
    except CourseSubjects.DoesNotExist:
        raise TutoringServiceException("NOT_FOUND", "Course subject not found.")

    try:
        faculty = User.objects.get(id=faculty_id)
    except User.DoesNotExist:
        raise TutoringServiceException("NOT_FOUND", "Faculty not found.")

    if not faculty.is_active or not (getattr(faculty, 'role', None) and faculty.role.name == 'faculty'):
        raise TutoringServiceException("INVALID_FACULTY", "Selected user is not an active faculty member.")

    if not FacultyCourseSubject.objects.filter(course_subject=cs, faculty=faculty, faculty__is_active=True).exists():
        raise TutoringServiceException(FACULTY_NOT_MAPPED, "Faculty is not mapped to this course subject.")

    end_at = start_at + timedelta(minutes=duration_minutes)

    # Check faculty availability & overlaps using shared helpers
    fac_avail_violations = check_occurrence_availability(
        Session.GROUP, faculty, [], start_at, end_at, override_availability=override_availability
    )
    if fac_avail_violations:
        v = fac_avail_violations[0]
        raise TutoringServiceException(v['code'], v['message'], extra_data=v.get('extra_data'))

    fac_overlap_violations = check_occurrence_overlaps(
        Session.GROUP, faculty, cs, [], start_at, end_at,
        override_availability=override_availability, include_group_details=False
    )
    if fac_overlap_violations:
        v = fac_overlap_violations[0]
        raise TutoringServiceException(v['code'], v['message'], extra_data=v.get('extra_data'))

    # Prepare students & credit deductions
    one_to_one_set = set(one_to_one_student_ids or [])
    group_set = set(group_student_ids or [])

    # If general student_ids provided, classify them
    if student_ids:
        for s_id in student_ids:
            if s_id not in one_to_one_set and s_id not in group_set:
                enrollment = CourseEnrollment.objects.filter(student_id=s_id, course=cs.course).first()
                if enrollment and enrollment.is_one_to_one:
                    one_to_one_set.add(s_id)
                else:
                    group_set.add(s_id)

    # Deduplicate: if student is in both, 1:1 deduction applies once
    group_set = group_set - one_to_one_set

    credits_for_1to1 = calculate_group_session_credits_for_1to1(duration_minutes)

    # Pre-validate credit balances for 1:1 students before creating session
    for s_id in one_to_one_set:
        try:
            student_obj = User.objects.get(id=s_id)
        except User.DoesNotExist:
            raise TutoringServiceException("INVALID_STUDENT", f"Student with ID {s_id} does not exist.")
        bal = get_balance(student_obj)
        if bal < credits_for_1to1:
            raise TutoringServiceException(
                INSUFFICIENT_CREDITS,
                f"Student {student_obj.name or student_obj.email} has insufficient credits. Required: {credits_for_1to1}, available: {bal}."
            )

    all_student_ids = list(one_to_one_set | group_set)
    from .constants import ENFORCE_AVAILABILITY
    if ENFORCE_AVAILABILITY and all_student_ids:
        from availability.services import validate_students_availability
        stu_val = validate_students_availability(all_student_ids, start_at, end_at)
        if not stu_val['all_available']:
            conflicts_msg = "; ".join([c['message'] for c in stu_val['conflicts']])
            raise TutoringServiceException(
                "STUDENT_UNAVAILABLE",
                f"Student availability conflict: {conflicts_msg}",
                extra_data={'conflicts': stu_val['conflicts']}
            )

    if mode == Session.ONLINE:
        from .validators import run_pre_booking_validators
        run_pre_booking_validators(
            session_type=Session.GROUP,
            mode=mode,
            faculty=faculty,
            start_at=start_at,
            end_at=end_at,
            duration_minutes=duration_minutes,
            course_subject=cs
        )

    creator_user = creator or admin
    with transaction.atomic():
        topic_obj, subtopic_obj = _resolve_topic_subtopic(cs, topic_id=topic_id, subtopic_id=subtopic_id)
        session = Session.objects.create(
            course_subject=cs,
            title=(title or '').strip(),
            topic=topic_obj,
            subtopic=subtopic_obj,
            faculty=faculty,
            session_type=Session.GROUP,
            mode=mode,
            location=location.strip() if location else '',
            start_at=start_at,
            end_at=end_at,
            status=Session.SCHEDULED,
            created_by=creator_user
        )

        # Enroll Group students with 0 credits
        for s_id in sorted(list(group_set)):
            add_participant(admin=creator_user, session=session, student=s_id, credits=0, source="GROUP_CREATION")

        # Enroll 1:1 students with proportional credit charge
        for s_id in sorted(list(one_to_one_set)):
            add_participant(admin=creator_user, session=session, student=s_id, credits=credits_for_1to1, source="GROUP_CREATION")

        transaction.on_commit(lambda s_id=session.id, act=creator_user, eid=uuid.uuid4().hex: _dispatch_session_scheduled(s_id, actor=act, event_id=eid, source="GROUP_CREATION"))

        return session


def add_participant(admin, session, student, credits=None, source="MANUAL_ADD", series_id=None):
    """
    Adds a student participant to a GROUP session:
    1. Lock session, faculty, student rows in ascending id order inside transaction.atomic.
    2. Session must be GROUP, SCHEDULED, future.
    3. Student must be active, role student, enrolled in session.course_subject.course.
    4. Student must not already be BOOKED in it; reactivate CANCELLED participation if present.
    5. No overlapping BOOKED participation for student.
    6. Default charge: scales with duration if is_one_to_one=True and is_group=False (40 for 60m, 80 for 120m), else 0.
       Admin override allowed (>= 0). If amount > 0, check balance >= amount, write SESSION_CHARGE.
       Non-1:1 students can only have amount 0.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)
    student_id = student.id if hasattr(student, 'id') else int(student)

    with transaction.atomic():
        session_obj = Session.objects.select_related('course_subject__course', 'course_subject__subject').get(id=session_id)
        u1, u2 = sorted([session_obj.faculty_id, student_id])
        locked_users = {u.id: u for u in User.objects.select_for_update().filter(id__in=[u1, u2]).order_by('id')}
        locked_student = locked_users.get(student_id)
        if not locked_student or not locked_student.is_active or not (getattr(locked_student, 'role', None) and locked_student.role.name == 'student'):
            raise TutoringServiceException("INVALID_STUDENT", "User must be an active student.")

        locked_session = Session.objects.select_for_update().get(id=session_id)
        if locked_session.session_type != Session.GROUP:
            raise TutoringServiceException(SESSION_NOT_JOINABLE, "Participants can only be added to group sessions.")
        if locked_session.status != Session.SCHEDULED:
            raise TutoringServiceException(SESSION_NOT_JOINABLE, "Session is not scheduled.")
        if locked_session.end_at <= timezone.now():
            raise TutoringServiceException(PAST_START, "Cannot add participants to ended sessions.")

        enrollment = CourseEnrollment.objects.filter(
            student=locked_student,
            course=locked_session.course_subject.course
        ).first()
        if not enrollment:
            enrollment = CourseEnrollment.objects.create(
                student=locked_student,
                course=locked_session.course_subject.course,
                is_group=True,
                is_one_to_one=False,
            )
        elif not enrollment.is_group and not enrollment.is_one_to_one:
            enrollment.is_group = True
            enrollment.save(update_fields=['is_group'])

        if SessionParticipant.objects.filter(session=locked_session, student=locked_student, status=SessionParticipant.BOOKED).exists():
            raise TutoringServiceException(STUDENT_ALREADY_IN_SESSION, "Student is already booked in this session.")

        if SessionParticipant.objects.filter(
            student=locked_student,
            status=SessionParticipant.BOOKED,
            session__status=Session.SCHEDULED,
            session__start_at__lt=locked_session.end_at,
            session__end_at__gt=locked_session.start_at
        ).exists():
            raise TutoringServiceException(STUDENT_BUSY, "Student has an overlapping booked session.")

        from .constants import ENFORCE_AVAILABILITY
        if ENFORCE_AVAILABILITY:
            from availability.services import check_student_available
            student_violations = check_student_available(locked_student, locked_session.start_at, locked_session.end_at)
            if student_violations:
                s_name = locked_student.name or locked_student.get_full_name() or locked_student.email
                raise TutoringServiceException(
                    student_violations[0],
                    f"Student availability conflict: {s_name} is unavailable ({student_violations[0]}).",
                    extra_data={'student_violations': student_violations, 'student_id': locked_student.id}
                )

        is_1to1 = bool(enrollment.is_one_to_one)    
        is_group = bool(enrollment.is_group)            

        if credits is None:
            duration_minutes = int((locked_session.end_at - locked_session.start_at).total_seconds() / 60)
            scaled_cost = calculate_group_session_credits_for_1to1(duration_minutes)
            amount = scaled_cost if is_1to1 else 0
        else:
            try:
                num = float(credits)
                amount = int(num) if num.is_integer() else num
            except (ValueError, TypeError):
                raise TutoringServiceException("INVALID_CREDITS", "Credits must be a valid number.")
            if amount < 0:
                raise TutoringServiceException("INVALID_CREDITS", "Credits cannot be negative.")
            if not is_1to1 and amount > 0:
                raise TutoringServiceException("INVALID_CREDITS", "Non-1 on 1 students cannot be charged credits.")

        charge_val = int(round(amount)) if isinstance(amount, float) else amount
        if charge_val > 0:
            bal = get_balance(locked_student)
            if bal < charge_val:
                raise TutoringServiceException(INSUFFICIENT_CREDITS, f"Insufficient credits. Required: {charge_val}, available: {bal}.")
            CreditLedger.objects.create(
                student=locked_student,
                amount=-charge_val,
                entry_type=CreditLedger.SESSION_CHARGE,
                reason=format_session_credit_description(locked_session, minutes=duration_minutes if credits is None else charge_val),
                session=locked_session,
                created_by=admin
            )

        participant = SessionParticipant.objects.filter(session=locked_session, student=locked_student).first()
        if participant:
            participant.status = SessionParticipant.BOOKED
            participant.credits_charged = charge_val
            participant.save(update_fields=['status', 'credits_charged'])
        else:
            participant = SessionParticipant.objects.create(
                session=locked_session,
                student=locked_student,
                status=SessionParticipant.BOOKED,
                credits_charged=charge_val
            )

        transaction.on_commit(lambda s_id=locked_session.id, st_id=locked_student.id, act=admin, src=source, ser_id=series_id, eid=uuid.uuid4().hex: _dispatch_participant_added(s_id, st_id, actor=act, event_id=eid, source=src, series_id=ser_id))
        return participant


def remove_participant(admin, session, student, source=None, series_id=None):
    """
    Removes a student participant from a GROUP session.
    Sets status=CANCELLED; if credits_charged > 0, writes a full REFUND ledger row.
    Idempotent.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)
    student_id = student.id if hasattr(student, 'id') else int(student)

    with transaction.atomic():
        participant = (
            SessionParticipant.objects.select_for_update()
            .select_related('session__course_subject__course', 'session__course_subject__subject')
            .filter(session_id=session_id, student_id=student_id)
            .first()
        )
        if not participant or participant.status == SessionParticipant.CANCELLED:
            return participant

        participant.status = SessionParticipant.CANCELLED
        participant.save(update_fields=['status'])

        if participant.credits_charged > 0:
            CreditLedger.objects.create(
                student_id=student_id,
                amount=participant.credits_charged,
                entry_type=CreditLedger.REFUND,
                reason=format_session_credit_description(
                    participant.session,
                    action="Removed from Group Session Refund",
                    minutes=participant.credits_charged,
                ),
                session_id=session_id,
                created_by=admin
            )

        transaction.on_commit(lambda s_id=session_id, st_id=student_id, act=admin, src=source or "MANUAL_REMOVE", ser_id=series_id, eid=uuid.uuid4().hex: _dispatch_participant_removed(s_id, st_id, actor=act, event_id=eid, source=src, series_id=ser_id))
        return participant


def create_request(student, request_type, course_subject_id=None, session_id=None, note=""):
    """
    Creates a SessionRequest:
    - ONE_TO_ONE_ACCESS: student has enrollment with is_group=True and is_one_to_one=False.
    - GROUP_JOIN: student has is_one_to_one=True on course; session is GROUP, SCHEDULED, future, not booked.
    - Rejects duplicates with REQUEST_DUPLICATE.
    """
    student_obj = User.objects.get(id=student.id) if hasattr(student, 'id') else User.objects.get(id=student)
    if not student_obj.is_active or not (getattr(student_obj, 'role', None) and student_obj.role.name == 'student'):
        raise TutoringServiceException("INVALID_STUDENT", "Only active students can submit requests.")

    if request_type == SessionRequest.ONE_TO_ONE_ACCESS:
        if not course_subject_id:
            raise TutoringServiceException("MISSING_COURSE_SUBJECT", "course_subject_id is required for 1 on 1 access request.")
        try:
            cs = CourseSubjects.objects.select_related('course').get(id=course_subject_id)
        except CourseSubjects.DoesNotExist:
            raise TutoringServiceException("NOT_FOUND", "Course subject not found.")

        enrollment = CourseEnrollment.objects.filter(student=student_obj, course=cs.course).first()
        if not enrollment:
            raise TutoringServiceException(NOT_GROUP_ENROLLED, "You must be enrolled in this course to request 1 on 1 access.")
        if enrollment.is_one_to_one:
            raise TutoringServiceException(ALREADY_ONE_TO_ONE, "You already have 1 on 1 access for this course.")

        if SessionRequest.objects.filter(
            student=student_obj,
            course_subject=cs,
            request_type=SessionRequest.ONE_TO_ONE_ACCESS,
            status=SessionRequest.PENDING
        ).exists():
            raise TutoringServiceException(REQUEST_DUPLICATE, "A pending 1 on 1 request already exists for this subject.")

        req = SessionRequest.objects.create(
            student=student_obj,
            request_type=SessionRequest.ONE_TO_ONE_ACCESS,
            course_subject=cs,
            session=None,
            note=note.strip() if note else '',
            status=SessionRequest.PENDING
        )
        transaction.on_commit(lambda r_id=req.id, act_id=student_obj.id, eid=uuid.uuid4().hex: _dispatch_session_request_created(r_id, actor_id=act_id, event_id=eid))
        return req

    elif request_type == SessionRequest.GROUP_JOIN:
        if not session_id:
            raise TutoringServiceException("MISSING_SESSION", "session_id is required for group join request.")
        try:
            target_session = Session.objects.select_related('course_subject__course').get(id=session_id)
        except Session.DoesNotExist:
            raise TutoringServiceException("NOT_FOUND", "Session not found.")

        if target_session.session_type != Session.GROUP or target_session.status != Session.SCHEDULED or target_session.end_at <= timezone.now():
            raise TutoringServiceException(SESSION_NOT_JOINABLE, "Session is not available for joining.")

        enrollment = CourseEnrollment.objects.filter(student=student_obj, course=target_session.course_subject.course).first()
        if not enrollment:
            enrollment = CourseEnrollment.objects.filter(student=student_obj).first()
        if not enrollment:
            raise TutoringServiceException(SESSION_NOT_JOINABLE, "You must be enrolled to request joining this session.")

        if SessionParticipant.objects.filter(session=target_session, student=student_obj, status=SessionParticipant.BOOKED).exists():
            raise TutoringServiceException(SESSION_NOT_JOINABLE, "You are already booked in this session.")

        if SessionRequest.objects.filter(
            student=student_obj,
            session=target_session,
            request_type=SessionRequest.GROUP_JOIN,
            status=SessionRequest.PENDING
        ).exists():
            raise TutoringServiceException(REQUEST_DUPLICATE, "A pending join request already exists for this session.")

        req = SessionRequest.objects.create(
            student=student_obj,
            request_type=SessionRequest.GROUP_JOIN,
            course_subject=target_session.course_subject,
            session=target_session,
            note=note.strip() if note else '',
            status=SessionRequest.PENDING
        )
        transaction.on_commit(lambda r_id=req.id, act_id=student_obj.id, eid=uuid.uuid4().hex: _dispatch_session_request_created(r_id, actor_id=act_id, event_id=eid))
        return req
    else:
        raise TutoringServiceException("INVALID_REQUEST_TYPE", "Invalid request type.")


def approve_request(admin, request, credits=None, admin_note=""):
    """
    Approves a SessionRequest:
    1. Lock request row first (must be PENDING, else ALREADY_DECIDED).
    2. Lock student, then session (if any).
    3. ONE_TO_ONE_ACCESS: enables 1:1 on enrollment and grants credits (default 3300 or custom).
    4. GROUP_JOIN: calls add_participant with default 40 credits or custom.
    5. Sets status APPROVED, decided_by, decided_at, admin_note, credits_applied.
    """
    request_id = request.id if hasattr(request, 'id') else int(request)

    with transaction.atomic():
        locked_req = SessionRequest.objects.select_for_update().get(id=request_id)

        if locked_req.status != SessionRequest.PENDING:

            raise TutoringServiceException(ALREADY_DECIDED, "This request has already been decided.")

        locked_student = User.objects.select_for_update().get(id=locked_req.student_id)

        if locked_req.request_type == SessionRequest.ONE_TO_ONE_ACCESS:
            enrollment = CourseEnrollment.objects.filter(student=locked_student, course=locked_req.course_subject.course).first()
            if not enrollment:
                raise TutoringServiceException(NOT_GROUP_ENROLLED, "Student is not enrolled in this course.")
            if enrollment.is_one_to_one:
                raise TutoringServiceException(ALREADY_ONE_TO_ONE, "Student already has 1 on 1 access on this course.")

            grant_amount = credits if credits is not None else DEFAULT_OPENING_CREDITS
            set_session_types(enrollment, is_one_to_one=True, is_group=enrollment.is_group, opening_credits=grant_amount)
            locked_req.credits_applied = grant_amount

        elif locked_req.request_type == SessionRequest.GROUP_JOIN:
            dur = 60
            if locked_req.session and locked_req.session.start_at and locked_req.session.end_at:
                dur = int((locked_req.session.end_at - locked_req.session.start_at).total_seconds() / 60)
            charge_amount = credits if credits is not None else calculate_group_session_credits_for_1to1(dur)
            add_participant(admin, locked_req.session, locked_student, credits=charge_amount, source="SESSION_REQUEST_APPROVAL")
            locked_req.credits_applied = int(round(charge_amount)) if isinstance(charge_amount, float) else int(charge_amount)

        locked_req.status = SessionRequest.APPROVED
        locked_req.decided_by = admin
        locked_req.decided_at = timezone.now()
        locked_req.admin_note = admin_note.strip() if admin_note else ''
        locked_req.save()

        admin_user = admin if hasattr(admin, 'id') else User.objects.get(id=admin)
        transaction.on_commit(lambda r_id=locked_req.id, act_id=admin_user.id, eid=uuid.uuid4().hex: _dispatch_session_request_decided(r_id, actor_id=act_id, decision="APPROVED", event_id=eid))
        return locked_req


def reject_request(admin, request, admin_note=""):
    """
    Rejects a SessionRequest.
    Must be PENDING, else ALREADY_DECIDED.
    """
    request_id = request.id if hasattr(request, 'id') else int(request)

    with transaction.atomic():
        locked_req = SessionRequest.objects.select_for_update().get(id=request_id)
        if locked_req.status != SessionRequest.PENDING:
            raise TutoringServiceException(ALREADY_DECIDED, "This request has already been decided.")

        locked_req.status = SessionRequest.REJECTED
        locked_req.decided_by = admin
        locked_req.decided_at = timezone.now()
        locked_req.admin_note = admin_note.strip() if admin_note else ''
        locked_req.save()

        admin_user = admin if hasattr(admin, 'id') else User.objects.get(id=admin)
        transaction.on_commit(lambda r_id=locked_req.id, act_id=admin_user.id, eid=uuid.uuid4().hex: _dispatch_session_request_decided(r_id, actor_id=act_id, decision="REJECTED", event_id=eid))
        return locked_req


def cancel_request(student, request):
    """
    Allows a student to cancel their own PENDING request.
    """
    request_id = request.id if hasattr(request, 'id') else int(request)
    student_id = student.id if hasattr(student, 'id') else int(student)

    with transaction.atomic():
        locked_req = SessionRequest.objects.select_for_update().get(id=request_id)
        if locked_req.student_id != student_id:
            raise TutoringServiceException(CANCEL_NOT_ALLOWED, "You cannot cancel another student's request.")

        if locked_req.status != SessionRequest.PENDING:
            raise TutoringServiceException(ALREADY_DECIDED, "Only pending requests can be cancelled.")

        locked_req.status = SessionRequest.CANCELLED
        locked_req.save(update_fields=['status', 'updated_at'])
        return locked_req


def get_faculty_slots(faculty_id, date_obj, duration_minutes=15, course_subject_id=None, session_type=None, exclude_group_conflicts=None, exclude_session_id=None, mode=None, student_ids=None):
    """
    Computes available 15-minute start slots for a faculty member on a given date.
    Checks existing session records for:
      - Faculty availability and booked sessions
      - Course & Subject conflicts (already booked for the same course and subject)
      - Institute holidays and faculty leaves
      - Zoom host capacity for ONLINE sessions
      - Student availability and leaves if student_ids are provided
    If exclude_session_id is provided, that session is excluded from conflict checks (for rescheduling).
    """
    from availability.models import FacultyWorkingHours, FacultyLeave, InstituteHoliday
    from tutoring.constants import ENFORCE_AVAILABILITY, EXCLUDE_GROUP_CONFLICTS_FOR_1TO1
    from django.contrib.auth import get_user_model
    from django.db.models import Q

    FacUser = get_user_model()
    fac_obj = FacUser.objects.filter(id=faculty_id).only('id', 'name', 'email').first()
    faculty_name = (fac_obj.name or fac_obj.email) if fac_obj else ""

    weekday = date_obj.weekday()  # 0=Mon .. 6=Sun
    raw_wh_ranges = list(FacultyWorkingHours.objects.filter(
        faculty_id=faculty_id,
        weekday=weekday
    ).order_by('start_time'))
    working_hours_payload = [
        {
            "start_time": wh.start_time.strftime("%I:%M %p"),
            "end_time": wh.end_time.strftime("%I:%M %p"),
        }
        for wh in raw_wh_ranges
    ]

    clean_student_ids = []
    if student_ids:
        if isinstance(student_ids, (list, tuple, set)):
            for sid in student_ids:
                try:
                    clean_student_ids.append(int(sid.id if hasattr(sid, 'id') else sid))
                except (ValueError, TypeError):
                    pass
        elif isinstance(student_ids, (int, str)):
            for sid in str(student_ids).split(','):
                try:
                    clean_student_ids.append(int(sid.strip()))
                except (ValueError, TypeError):
                    pass
        clean_student_ids = list(dict.fromkeys(clean_student_ids))

    if exclude_group_conflicts is None:
        exclude_group_conflicts = bool(
            EXCLUDE_GROUP_CONFLICTS_FOR_1TO1 and (
                session_type in ('ONE_TO_ONE', Session.ONE_TO_ONE)
            )
        )

    tz = timezone.get_current_timezone()
    now_tz = timezone.now().astimezone(tz)

    # Check institute holiday
    if InstituteHoliday.objects.filter(date=date_obj).exists():
        holiday = InstituteHoliday.objects.filter(date=date_obj).first()
        return {
            "faculty_id": faculty_id,
            "faculty_name": faculty_name,
            "working_hours": working_hours_payload,
            "date": str(date_obj),
            "duration_minutes": duration_minutes,
            "is_holiday": True,
            "message": f"Institute Holiday: {holiday.name}",
            "slots": [],
        }

    # Day boundaries in current timezone (inclusive start, exclusive next-day start)
    day_start = timezone.make_aware(datetime.datetime.combine(date_obj, datetime.time.min), tz)
    day_end = timezone.make_aware(datetime.datetime.combine(date_obj, datetime.time.max), tz)
    next_day_start = timezone.make_aware(datetime.datetime.combine(date_obj + timedelta(days=1), datetime.time.min), tz)

    # Check all-day leave for faculty
    all_day_leave = FacultyLeave.objects.filter(
        faculty_id=faculty_id,
        all_day=True,
        start_at__lt=next_day_start,
        end_at__gt=day_start
    ).first()
    if all_day_leave:
        return {
            "faculty_id": faculty_id,
            "faculty_name": faculty_name,
            "working_hours": working_hours_payload,
            "date": str(date_obj),
            "duration_minutes": duration_minutes,
            "on_leave": True,
            "message": f"Faculty on leave: {all_day_leave.reason or 'Personal'}",
            "slots": [],
        }

    # Partial leaves for faculty on date
    partial_leaves = list(FacultyLeave.objects.filter(
        faculty_id=faculty_id,
        all_day=False,
        start_at__lt=day_end,
        end_at__gt=day_start
    ))

    # Working hours on this weekday
    wh_ranges = raw_wh_ranges

    if not wh_ranges and ENFORCE_AVAILABILITY:
        return {
            "faculty_id": faculty_id,
            "faculty_name": faculty_name,
            "working_hours": [],
            "date": str(date_obj),
            "duration_minutes": duration_minutes,
            "has_working_hours": False,
            "message": "No working hours configured for this day",
            "slots": [],
        }

    if not wh_ranges and not ENFORCE_AVAILABILITY:
        wh_ranges = [type('MockWH', (), {'start_time': datetime.time(9, 0), 'end_time': datetime.time(18, 0)})()]
        working_hours_payload = [{"start_time": "09:00 AM", "end_time": "06:00 PM"}]

    # Existing scheduled sessions on this day:
    # 1. Sessions for the selected faculty
    # 2. Sessions already booked for the selected course & subject (to prevent conflicting bookings)
    session_filter = Q(faculty_id=faculty_id)
    if course_subject_id:
        try:
            cs_id = int(course_subject_id)
            session_filter |= Q(course_subject_id=cs_id)
        except (ValueError, TypeError):
            pass

    existing_sessions_qs = Session.objects.filter(
        session_filter,
        status__in=['SCHEDULED', 'COMPLETED', 'ONGOING'],
        start_at__lt=day_end + timedelta(minutes=30),
        end_at__gt=day_start - timedelta(minutes=30)
    ).select_related('course_subject__course', 'course_subject__subject', 'faculty').prefetch_related('participants__student')

    if exclude_session_id:
        try:
            ex_id = int(exclude_session_id)
            existing_sessions_qs = existing_sessions_qs.exclude(id=ex_id)
        except (ValueError, TypeError):
            pass

    existing_sessions = list(existing_sessions_qs)

    # Booked FacultyTimeSlots for faculty on this day
    booked_time_slots = list(FacultyTimeSlot.objects.filter(
        faculty_id=faculty_id,
        is_booked=True,
        date=date_obj
    ))

    # Zoom capacity check setup for ONLINE sessions
    check_zoom = getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False) and getattr(settings, 'ZOOM_ENFORCE_HOST_CAPACITY', True)
    if mode and str(mode).upper() == 'OFFLINE':
        check_zoom = False

    exclude_meeting_id = None
    if check_zoom and exclude_session_id:
        try:
            from liveclass.models import ZoomMeeting
            zm = ZoomMeeting.objects.filter(session_id=int(exclude_session_id)).first()
            if zm:
                exclude_meeting_id = zm.id
        except Exception:
            pass

    slot_interval = timedelta(minutes=15)
    duration = timedelta(minutes=duration_minutes)
    slots = []
    zoom_slots_cache = {}

    for wh in wh_ranges:
        cur_t = wh.start_time
        while True:
            cand_start = timezone.make_aware(datetime.datetime.combine(date_obj, cur_t), tz)
            cand_end = cand_start + duration

            if cand_end.date() != date_obj or cand_end.time() > wh.end_time:
                break

            # Past slot check
            if cand_start <= now_tz:
                next_dt = datetime.datetime.combine(date_obj, cur_t) + slot_interval
                if next_dt.date() != date_obj:
                    break
                cur_t = next_dt.time()
                continue

            # Partial leave conflict check
            leaf_conflict = any(
                cand_start < pl.end_at and cand_end > pl.start_at
                for pl in partial_leaves
            )
            if leaf_conflict:
                next_dt = datetime.datetime.combine(date_obj, cur_t) + slot_interval
                if next_dt.date() != date_obj:
                    break
                cur_t = next_dt.time()
                continue

            # Existing sessions overlap check and faculty 15-minute rest period check
            slot_status = "AVAILABLE"
            group_info = None
            occupied_info = None
            rest_gap = timedelta(minutes=15)

            for s in existing_sessions:
                is_same_fac = bool(s.faculty_id == int(faculty_id))
                is_same_cs = False
                if course_subject_id:
                    try:
                        is_same_cs = (s.course_subject_id == int(course_subject_id))
                    except (ValueError, TypeError):
                        pass

                # Direct session overlap
                if cand_start < s.end_at and cand_end > s.start_at:
                    booked_participants = [p for p in s.participants.all() if p.status == 'BOOKED']
                    names = [p.student.name or p.student.email for p in booked_participants if p.student]
                    student_summary = ", ".join(names) if names else ("1 on 1 Student" if s.session_type == Session.ONE_TO_ONE else "No students enrolled")
                    fac_name = s.faculty.name or s.faculty.email if s.faculty else "Faculty"

                    if is_same_cs and is_same_fac:
                        conflict_reason = f"Slot already booked for this course & subject with {fac_name}"
                    elif is_same_cs:
                        course_desc = f"{s.course_subject.course.name} — {s.course_subject.subject.name}" if s.course_subject else "Course & Subject"
                        conflict_reason = f"Already booked for {course_desc} (Faculty: {fac_name})"
                    else:
                        conflict_reason = f"Faculty {fac_name} already has a scheduled session"

                    occupied_info = {
                        "session_id": s.id,
                        "title": (getattr(s, "title", "") or "").strip(),
                        "session_type": s.session_type,
                        "course_name": s.course_subject.course.name if s.course_subject and s.course_subject.course else "",
                        "subject_name": s.course_subject.subject.name if s.course_subject and s.course_subject.subject else "",
                        "faculty_name": fac_name,
                        "student_name": student_summary,
                        "mode": s.mode,
                        "location": s.location or "",
                        "session_date": s.start_at.astimezone(tz).strftime("%d %b %Y"),
                        "start_time": s.start_at.astimezone(tz).strftime("%I:%M %p"),
                        "end_time": s.end_at.astimezone(tz).strftime("%I:%M %p"),
                        "conflict_reason": conflict_reason,
                        "is_same_course_subject": is_same_cs,
                    }

                    if is_same_cs:
                        slot_status = "COURSE_SUBJECT_BUSY"
                        break
                    elif s.session_type == Session.ONE_TO_ONE:
                        slot_status = "BUSY_1TO1"
                        break
                    elif s.session_type == Session.GROUP:
                        slot_status = "BUSY_GROUP"
                        break

                # 15-minute rest period for faculty (after session completion or before upcoming session)
                elif is_same_fac:
                    fac_name = s.faculty.name or s.faculty.email if s.faculty else "Faculty"
                    if cand_start < s.end_at + rest_gap and cand_start >= s.end_at:
                        slot_status = "FACULTY_REST"
                        conflict_reason = f"Faculty {fac_name} rest period (15m after {_format_session_name_date(s, tz)})"
                        occupied_info = {
                            "session_id": s.id,
                            "title": (getattr(s, "title", "") or "").strip(),
                            "session_type": "FACULTY_REST",
                            "faculty_name": fac_name,
                            "session_date": s.start_at.astimezone(tz).strftime("%d %b %Y"),
                            "start_time": s.end_at.astimezone(tz).strftime("%I:%M %p"),
                            "end_time": (s.end_at + rest_gap).astimezone(tz).strftime("%I:%M %p"),
                            "conflict_reason": conflict_reason,
                            "is_rest_period": True,
                        }
                        break
                    elif cand_end > s.start_at - rest_gap and cand_end <= s.start_at:
                        slot_status = "FACULTY_REST"
                        conflict_reason = f"Faculty {fac_name} rest period (15m before {_format_session_name_date(s, tz)})"
                        occupied_info = {
                            "session_id": s.id,
                            "title": (getattr(s, "title", "") or "").strip(),
                            "session_type": "FACULTY_REST",
                            "faculty_name": fac_name,
                            "session_date": s.start_at.astimezone(tz).strftime("%d %b %Y"),
                            "start_time": (s.start_at - rest_gap).astimezone(tz).strftime("%I:%M %p"),
                            "end_time": s.start_at.astimezone(tz).strftime("%I:%M %p"),
                            "conflict_reason": conflict_reason,
                            "is_rest_period": True,
                        }
                        break

            # If no direct session conflict, check booked faculty timeslots
            if slot_status == "AVAILABLE":
                for bts in booked_time_slots:
                    bts_start = timezone.make_aware(datetime.datetime.combine(date_obj, bts.start_time), tz)
                    bts_end = timezone.make_aware(datetime.datetime.combine(date_obj, bts.end_time), tz)
                    if cand_start < bts_end and cand_end > bts_start:
                        slot_status = "BUSY_TIMESLOT"
                        occupied_info = {
                            "session_type": "BOOKED_SLOT",
                            "conflict_reason": "Faculty timeslot is already booked",
                            "start_time": bts_start.astimezone(tz).strftime("%I:%M %p"),
                            "end_time": bts_end.astimezone(tz).strftime("%I:%M %p"),
                            "faculty_name": "Faculty",
                            "student_name": "Booked Time Slot",
                            "mode": "OFFLINE/ONLINE",
                        }
                        break

            # If no direct session conflict, check Zoom host capacity for ONLINE sessions
            if slot_status == "AVAILABLE" and check_zoom:
                try:
                    from liveclass.zoom.host_pool import get_free_host
                    from liveclass.constants import HOST_GRACE_MINUTES
                    from liveclass.models import ZoomMeeting

                    free_host = get_free_host(
                        cand_start,
                        cand_end,
                        exclude_meeting_id=exclude_meeting_id,
                        request_cache=zoom_slots_cache
                    )
                    if not free_host:
                        slot_status = "ZOOM_HOSTS_BUSY"

                        # Retrieve the active online session(s) occupying the Zoom host capacity
                        window_start = cand_start - timedelta(minutes=HOST_GRACE_MINUTES)
                        window_end = cand_end + timedelta(minutes=HOST_GRACE_MINUTES)

                        busy_zm_qs = ZoomMeeting.objects.filter(
                            status__in=[ZoomMeeting.PENDING, ZoomMeeting.READY, ZoomMeeting.LIVE],
                            session__start_at__lt=window_end,
                            session__end_at__gt=window_start
                        ).select_related(
                            'session__faculty',
                            'session__course_subject__course',
                            'session__course_subject__subject'
                        ).prefetch_related('session__participants__student')

                        if exclude_meeting_id:
                            busy_zm_qs = busy_zm_qs.exclude(id=exclude_meeting_id)

                        occupying_sessions = []
                        seen_session_ids = set()
                        for zm in busy_zm_qs:
                            s = zm.session
                            if s and s.id not in seen_session_ids:
                                seen_session_ids.add(s.id)
                                occupying_sessions.append((s, zm.host_email))

                        # Fallback: if no ZoomMeeting rows found, check Session directly
                        if not occupying_sessions:
                            scheduled_online_qs = Session.objects.filter(
                                mode=Session.ONLINE,
                                status=Session.SCHEDULED,
                                start_at__lt=window_end,
                                end_at__gt=window_start
                            ).select_related(
                                'faculty',
                                'course_subject__course',
                                'course_subject__subject'
                            ).prefetch_related('participants__student')
                            if exclude_session_id:
                                try:
                                    scheduled_online_qs = scheduled_online_qs.exclude(id=int(exclude_session_id))
                                except (ValueError, TypeError):
                                    pass
                            for s in scheduled_online_qs:
                                if s.id not in seen_session_ids:
                                    seen_session_ids.add(s.id)
                                    zm_host = getattr(getattr(s, 'zoom_meeting', None), 'host_email', '')
                                    occupying_sessions.append((s, zm_host))

                        concurrent_sessions_list = []
                        for s, host_email in occupying_sessions:
                            c_name = s.course_subject.course.name if s.course_subject and s.course_subject.course else ""
                            sub_name = s.course_subject.subject.name if s.course_subject and s.course_subject.subject else ""
                            fac_name = s.faculty.name or s.faculty.email if s.faculty else "Faculty"
                            booked_parts = [p for p in s.participants.all() if p.status == 'BOOKED' and p.student]
                            if not booked_parts:
                                booked_parts = [p for p in s.participants.all() if p.student]
                            st_names = [p.student.name or p.student.email for p in booked_parts if p.student]
                            student_summary = ", ".join(st_names) if st_names else ("1 on 1 Student" if s.session_type == Session.ONE_TO_ONE else "Enrolled Student")

                            concurrent_sessions_list.append({
                                "session_id": s.id,
                                "title": (getattr(s, "title", "") or "").strip(),
                                "session_type": s.session_type,
                                "course_name": c_name,
                                "subject_name": sub_name,
                                "faculty_name": fac_name,
                                "student_name": student_summary,
                                "host_email": host_email or "",
                                "session_date": s.start_at.astimezone(tz).strftime("%d %b %Y"),
                                "start_time": s.start_at.astimezone(tz).strftime("%I:%M %p"),
                                "end_time": s.end_at.astimezone(tz).strftime("%I:%M %p"),
                                "mode": s.mode,
                                "location": s.location or "",
                            })

                        first_cs = concurrent_sessions_list[0] if concurrent_sessions_list else None
                        all_courses = [f"{cs['course_name']} — {cs['subject_name']}" for cs in concurrent_sessions_list if cs['course_name']]
                        all_faculties = list(dict.fromkeys(cs['faculty_name'] for cs in concurrent_sessions_list if cs['faculty_name']))
                        all_students = list(dict.fromkeys(cs['student_name'] for cs in concurrent_sessions_list if cs['student_name']))

                        course_name = first_cs['course_name'] if first_cs else ""
                        subject_name = first_cs['subject_name'] if first_cs else ""
                        faculty_name = ", ".join(all_faculties) if all_faculties else (first_cs['faculty_name'] if first_cs else "Faculty")
                        student_name = ", ".join(all_students) if all_students else (first_cs['student_name'] if first_cs else "Occupied by online session")

                        if all_courses and all_faculties and all_students:
                            conflict_reason = f"Zoom host busy: Session for {all_courses[0]} with Faculty {all_faculties[0]} ({all_students[0]})"
                        else:
                            conflict_reason = "All live class Zoom hosts are currently busy for this time slot (Available for Offline mode only)."

                        occupied_info = {
                            "session_id": first_cs.get("session_id") if first_cs else None,
                            "session_type": first_cs.get("session_type", "ONLINE") if first_cs else "ONLINE",
                            "course_name": course_name,
                            "subject_name": subject_name,
                            "faculty_name": faculty_name,
                            "student_name": student_name,
                            "mode": "ONLINE",
                            "location": first_cs.get("location", "") if first_cs else "",
                            "start_time": cand_start.astimezone(tz).strftime("%I:%M %p"),
                            "end_time": cand_end.astimezone(tz).strftime("%I:%M %p"),
                            "conflict_reason": conflict_reason,
                            "zoom_busy": True,
                            "concurrent_sessions": concurrent_sessions_list,
                        }
                except Exception:
                    pass

            # When exclude_group_conflicts is active for 1:1 scheduling, exclude time slots that conflict with existing Group sessions
            if exclude_group_conflicts and slot_status in ("BUSY_GROUP", "COURSE_SUBJECT_BUSY"):
                next_dt = datetime.datetime.combine(date_obj, cur_t) + slot_interval
                if next_dt.date() != date_obj:
                    break
                cur_t = next_dt.time()
                continue

            student_conflicts = []
            students_all_available = True
            if clean_student_ids:
                from availability.services import validate_students_availability
                s_val = validate_students_availability(
                    clean_student_ids, cand_start, cand_end, exclude_session_id=exclude_session_id
                )
                student_conflicts = s_val.get("conflicts", [])
                students_all_available = s_val.get("all_available", True)

            slot_data = {
                "start_time": cur_t.strftime("%H:%M"),
                "end_time": cand_end.time().strftime("%H:%M"),
                "start_at": cand_start.isoformat(),
                "end_at": cand_end.isoformat(),
                "status": slot_status,
            }
            if clean_student_ids:
                slot_data["student_available"] = students_all_available
                slot_data["student_conflicts"] = student_conflicts
                slot_data["students_available_count"] = len(clean_student_ids) - len(student_conflicts)
                slot_data["students_total_count"] = len(clean_student_ids)
                if not students_all_available:
                    slot_data["student_conflict_reason"] = "; ".join(c.get("message", "") for c in student_conflicts)
            if group_info:
                slot_data["group_session"] = group_info
            if occupied_info:
                slot_data["occupied_info"] = occupied_info

            slots.append(slot_data)

            next_dt = datetime.datetime.combine(date_obj, cur_t) + slot_interval
            if next_dt.date() != date_obj:
                break
            cur_t = next_dt.time()

    return {
        "faculty_id": faculty_id,
        "faculty_name": faculty_name,
        "working_hours": working_hours_payload,
        "date": str(date_obj),
        "duration_minutes": duration_minutes,
        "slots": slots,
    }


def find_available_faculty(start_at, end_at, course_id=None, subject_id=None, course_subject_id=None, duration_minutes=15):
    """
    Finds available faculty for a requested time range and course/subject.
    If the time range is wide (e.g. 10:00 to 20:00), checks if faculty has at least
    one available slot of `duration_minutes` within that window.
    Categorizes status: AVAILABLE, HOLIDAY, ON_LEAVE, OUTSIDE_HOURS, BUSY_1TO1, BUSY_GROUP.
    """
    from availability.models import FacultyWorkingHours, FacultyLeave, InstituteHoliday
    from tutoring.constants import ENFORCE_AVAILABILITY

    tz = timezone.get_current_timezone()
    start_tz = start_at.astimezone(tz)
    end_tz = end_at.astimezone(tz)
    date_val = start_tz.date()

    if course_subject_id:
        fac_ids = FacultyCourseSubject.objects.filter(
            course_subject_id=course_subject_id,
            faculty__is_active=True
        ).values_list('faculty_id', flat=True)
    elif course_id and subject_id:
        fac_ids = FacultyCourseSubject.objects.filter(
            course_subject__course_id=course_id,
            course_subject__subject_id=subject_id,
            faculty__is_active=True
        ).values_list('faculty_id', flat=True)
    elif course_id:
        fac_ids = FacultyCourseSubject.objects.filter(
            course_subject__course_id=course_id,
            faculty__is_active=True
        ).values_list('faculty_id', flat=True)
    else:
        fac_ids = User.objects.filter(
            role__name__in=['faculty', 'instructor', 'tutor'],
            is_active=True
        ).values_list('id', flat=True)

    faculty_users = list(User.objects.filter(id__in=fac_ids).order_by('name', 'email'))
    holiday = InstituteHoliday.objects.filter(date=date_val).first()

    results = []
    for fac in faculty_users:
        if holiday:
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "HOLIDAY",
                "status_detail": f"Institute Holiday: {holiday.name}",
            })
            continue

        # Check full-day leave
        day_start = timezone.make_aware(datetime.datetime.combine(date_val, datetime.time.min), tz)
        next_day_start = timezone.make_aware(datetime.datetime.combine(date_val + timedelta(days=1), datetime.time.min), tz)

        all_day_leave = FacultyLeave.objects.filter(
            faculty=fac,
            all_day=True,
            start_at__lt=next_day_start,
            end_at__gt=day_start
        ).first()
        if all_day_leave:
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "ON_LEAVE",
                "status_detail": f"On Leave ({all_day_leave.reason or 'Personal'})",
            })
            continue

        # Compute slots for this faculty on date_val
        slots_data = get_faculty_slots(
            faculty_id=fac.id,
            date_obj=date_val,
            duration_minutes=duration_minutes,
            course_subject_id=course_subject_id
        )

        if slots_data.get("is_holiday"):
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "HOLIDAY",
                "status_detail": slots_data.get("message", "Institute Holiday"),
            })
            continue

        if slots_data.get("on_leave"):
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "ON_LEAVE",
                "status_detail": slots_data.get("message", "Faculty on leave"),
            })
            continue

        if slots_data.get("has_working_hours") is False and ENFORCE_AVAILABILITY:
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "OUTSIDE_HOURS",
                "status_detail": "No working hours configured for this day",
            })
            continue

        all_slots = slots_data.get("slots", [])

        # Filter slots that start and end within requested window [start_tz, end_tz]
        window_slots = []
        for s in all_slots:
            try:
                s_start = datetime.datetime.fromisoformat(s["start_at"])
                s_end = datetime.datetime.fromisoformat(s["end_at"])
                if s_start >= start_tz and s_end <= end_tz:
                    window_slots.append(s)
            except Exception:
                pass

        if not window_slots:
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "OUTSIDE_HOURS",
                "status_detail": "Requested time window falls outside working hours",
            })
            continue

        available_slots = [s for s in window_slots if s.get("status") == "AVAILABLE"]

        if available_slots:
            first_slot = available_slots[0]
            count = len(available_slots)
            slot_word = "slot" if count == 1 else "slots"
            results.append({
                "faculty_id": fac.id,
                "faculty_name": fac.name or fac.email,
                "faculty_email": fac.email,
                "match_status": "AVAILABLE",
                "status_detail": f"Available ({count} {slot_word} found, starting {first_slot['start_time']})",
                "first_available_slot": first_slot["start_time"],
                "available_slots_count": count,
            })
        else:
            has_1to1 = any(s.get("status") == "BUSY_1TO1" for s in window_slots)
            has_group = any(s.get("status") in ("BUSY_GROUP", "GROUP_BUSY") for s in window_slots)
            if has_1to1:
                results.append({
                    "faculty_id": fac.id,
                    "faculty_name": fac.name or fac.email,
                    "faculty_email": fac.email,
                    "match_status": "BUSY_1TO1",
                    "status_detail": "Busy with 1 on 1 session(s) during this window",
                })
            elif has_group:
                results.append({
                    "faculty_id": fac.id,
                    "faculty_name": fac.name or fac.email,
                    "faculty_email": fac.email,
                    "match_status": "BUSY_GROUP",
                    "status_detail": "Busy with group session(s) during this window",
                })
            else:
                results.append({
                    "faculty_id": fac.id,
                    "faculty_name": fac.name or fac.email,
                    "faculty_email": fac.email,
                    "match_status": "OUTSIDE_HOURS",
                    "status_detail": "Requested time falls outside working hours",
                })

    return results


def get_session_conflicts(user=None, faculty_id=None):
    """
    Identifies upcoming scheduled sessions that conflict with institute holidays,
    faculty leaves, or working hours.
    """
    from availability.models import FacultyWorkingHours, FacultyLeave, InstituteHoliday
    from tutoring.constants import ENFORCE_AVAILABILITY

    tz = timezone.get_current_timezone()
    now = timezone.now()

    sessions_qs = Session.objects.filter(
        status='SCHEDULED',
        start_at__gte=now
    ).select_related('faculty', 'course_subject__course', 'course_subject__subject')

    if faculty_id:
        sessions_qs = sessions_qs.filter(faculty_id=faculty_id)

    sessions_list = list(sessions_qs.order_by('start_at'))
    conflicts = []

    for s in sessions_list:
        s_start_tz = s.start_at.astimezone(tz)
        s_end_tz = s.end_at.astimezone(tz)
        date_val = s_start_tz.date()

        holiday = InstituteHoliday.objects.filter(date=date_val).first()
        if holiday:
            conflicts.append({
                "session_id": s.id,
                "session_title": (getattr(s, "title", "") or "").strip(),
                "session_type": s.session_type,
                "faculty_id": s.faculty_id,
                "faculty_name": s.faculty.name or s.faculty.email,
                "faculty_email": s.faculty.email,
                "course_name": s.course_subject.course.name if s.course_subject else "",
                "subject_name": s.course_subject.subject.name if s.course_subject else "",
                "start_at": s.start_at.isoformat(),
                "end_at": s.end_at.isoformat(),
                "conflict_type": "HOLIDAY_CONFLICT",
                "conflict_detail": f"Institute Holiday: {holiday.name}",
            })
            continue

        leave = FacultyLeave.objects.filter(
            faculty=s.faculty,
            start_at__lt=s.end_at,
            end_at__gt=s.start_at
        ).first()
        if leave:
            conflicts.append({
                "session_id": s.id,
                "session_title": (getattr(s, "title", "") or "").strip(),
                "session_type": s.session_type,
                "faculty_id": s.faculty_id,
                "faculty_name": s.faculty.name or s.faculty.email,
                "faculty_email": s.faculty.email,
                "course_name": s.course_subject.course.name if s.course_subject else "",
                "subject_name": s.course_subject.subject.name if s.course_subject else "",
                "start_at": s.start_at.isoformat(),
                "end_at": s.end_at.isoformat(),
                "conflict_type": "LEAVE_CONFLICT",
                "conflict_detail": f"Faculty on leave ({leave.reason or 'Personal'})",
            })
            continue

        if ENFORCE_AVAILABILITY:
            weekday = s_start_tz.weekday()
            wh_ranges = FacultyWorkingHours.objects.filter(faculty=s.faculty, weekday=weekday)
            s_time = s_start_tz.time()
            e_time = s_end_tz.time()
            if s_start_tz.date() != s_end_tz.date():
                inside = False
            else:
                inside = any(wh.start_time <= s_time and wh.end_time >= e_time for wh in wh_ranges)
            if not inside:
                conflicts.append({
                    "session_id": s.id,
                    "session_title": (getattr(s, "title", "") or "").strip(),
                    "session_type": s.session_type,
                    "faculty_id": s.faculty_id,
                    "faculty_name": s.faculty.name or s.faculty.email,
                    "faculty_email": s.faculty.email,
                    "course_name": s.course_subject.course.name if s.course_subject else "",
                    "subject_name": s.course_subject.subject.name if s.course_subject else "",
                    "start_at": s.start_at.isoformat(),
                    "end_at": s.end_at.isoformat(),
                    "conflict_type": "OUTSIDE_WORKING_HOURS",
                    "conflict_detail": "Session falls outside current weekly working hours",
                })

    return conflicts


def _dispatch_session_scheduled(session_id, actor=None, event_id=None, source=None, series_id=None):
    try:
        sess = Session.objects.get(id=session_id)
        from .signals import session_scheduled
        session_scheduled.send(sender=Session, session=sess, actor=actor, event_id=event_id, source=source, series_id=series_id)
    except Exception:
        pass


def _dispatch_session_cancelled(session_id, actor=None, event_id=None, source=None, reason=None, series_id=None):
    try:
        sess = Session.objects.get(id=session_id)
        from .signals import session_cancelled
        session_cancelled.send(sender=Session, session=sess, actor=actor, event_id=event_id, source=source, reason=reason, series_id=series_id)
    except Exception:
        pass


def _dispatch_session_rescheduled(session_id, old_start_at=None, old_mode=None, actor=None, event_id=None, source=None, changes=None, series_id=None):
    try:
        sess = Session.objects.get(id=session_id)
        from .signals import session_rescheduled
        session_rescheduled.send(sender=Session, session=sess, old_start_at=old_start_at, old_mode=old_mode, actor=actor, event_id=event_id, source=source, changes=changes, series_id=series_id)
    except Exception:
        pass


def _dispatch_participant_added(session_id, student_id, actor=None, event_id=None, source=None, series_id=None):
    try:
        sess = Session.objects.get(id=session_id)
        from user_manager.models import User
        student = User.objects.get(id=student_id)
        from .signals import participant_added
        participant_added.send(sender=Session, session=sess, student=student, actor=actor, event_id=event_id, source=source, series_id=series_id)
    except Exception:
        pass


def _dispatch_participant_removed(session_id, student_id, actor=None, event_id=None, source=None, series_id=None):
    try:
        sess = Session.objects.get(id=session_id)
        from user_manager.models import User
        student = User.objects.get(id=student_id)
        from .signals import participant_removed
        participant_removed.send(sender=Session, session=sess, student=student, actor=actor, event_id=event_id, source=source, series_id=series_id)
    except Exception:
        pass


def _dispatch_series_created(series_id, actor=None, event_id=None):
    try:
        from .models import SessionSeries
        from .signals import series_created
        ser = SessionSeries.objects.get(id=series_id)
        series_created.send(sender=SessionSeries, series=ser, actor=actor, event_id=event_id)
    except Exception:
        pass


def _dispatch_series_updated(series_id, actor=None, scope=None, changes=None, affected_count=0, affected_student_id=None, event_id=None):
    try:
        from .models import SessionSeries
        from .signals import series_updated
        ser = SessionSeries.objects.get(id=series_id)
        series_updated.send(
            sender=SessionSeries,
            series=ser,
            actor=actor,
            scope=scope,
            changes=changes or {},
            affected_count=affected_count,
            affected_student_id=affected_student_id,
            event_id=event_id,
        )
    except Exception:
        pass


def _dispatch_series_cancelled(series_id, actor=None, scope=None, affected_count=0, reason=None, event_id=None):
    try:
        from .models import SessionSeries
        from .signals import series_cancelled
        ser = SessionSeries.objects.get(id=series_id)
        series_cancelled.send(
            sender=SessionSeries,
            series=ser,
            actor=actor,
            scope=scope,
            affected_count=affected_count,
            reason=reason,
            event_id=event_id,
        )
    except Exception:
        pass


def _dispatch_session_changed(session_id, reason):
    try:
        sess = Session.objects.get(id=session_id)
        from .signals import session_changed
        session_changed.send(sender=Session, session=sess, reason=reason)
    except Exception:
        pass


def _dispatch_session_request_created(request_id, actor_id=None, event_id=None):
    try:
        from .models import SessionRequest
        from user_manager.models import User
        req = SessionRequest.objects.get(id=request_id)
        actor = User.objects.get(id=actor_id) if actor_id else getattr(req, 'student', None)
        from .signals import session_request_created
        session_request_created.send(sender=SessionRequest, request=req, actor=actor, event_id=event_id)
    except Exception:
        pass


def _dispatch_session_request_decided(request_id, actor_id=None, decision=None, event_id=None):
    try:
        from .models import SessionRequest
        from user_manager.models import User
        req = SessionRequest.objects.get(id=request_id)
        actor = User.objects.get(id=actor_id) if actor_id else getattr(req, 'decided_by', None)
        from .signals import session_request_decided
        session_request_decided.send(sender=SessionRequest, request=req, actor=actor, decision=decision, event_id=event_id)
    except Exception:
        pass


def reschedule_session(
    actor,
    session_id,
    start_at,
    mode=None,
    location=None,
    duration_minutes=None,
    override_availability=False,
    faculty_id=None,
    credit_adjustment_mode="apply",
    custom_credit_adjustments=None,
    source=None,
    series_id=None,
    title=None,
    topic_id=None,
    subtopic_id=None,
    update_topic_fields=False,
):
    """
    Reschedules an existing SCHEDULED session (1:1 or GROUP):
    - Actor: Admin or assigned session faculty (session.faculty_id == actor.id).
    - Status: Only SCHEDULED sessions starting in the future.
    - Duration:
        - 1:1 sessions: Duration cannot be changed (blocked with INVALID_DURATION).
        - GROUP sessions: Duration must be in GROUP_DURATION_CHOICES ([60, 120]).
    - Faculty:
        - Admin can reassign faculty by providing faculty_id.
    - Credit Ledger:
        - For GROUP sessions when duration changes:
            - Proportional adjustment: 40 credits for 60m, 80 credits for 120m.
            - Difference (+/- 40 credits) is charged or refunded for 1:1 students.
            - Admin can choose 'apply', 'skip', or 'custom'.
            - Faculty edits always use 'apply'.
    - Validations:
        - start_at must be in the future.
        - Faculty availability (working hours, leaves, holidays) strictly enforced for faculty.
          Admin can override if override_availability=True.
        - Overlapping scheduled sessions for faculty (excluding current session).
        - Overlapping booked FacultyTimeSlots for faculty.
        - Overlapping booked sessions for participants (excluding current session).
        - Zoom host capacity validation for ONLINE mode.
    - Signals:
        - Dispatches session_rescheduled via transaction.on_commit.
    """
    sess_id = session_id.id if hasattr(session_id, 'id') else int(session_id)

    with transaction.atomic():
        try:
            locked_session = Session.objects.select_for_update().select_related(
                'course_subject__course',
                'course_subject__subject',
                'faculty'
            ).get(id=sess_id)
        except Session.DoesNotExist:
            raise TutoringServiceException("NOT_FOUND", "Session does not exist.")

        if locked_session.status == Session.CANCELLED:
            raise TutoringServiceException(ALREADY_CANCELLED, "This session has already been cancelled.")

        if locked_session.status != Session.SCHEDULED:
            raise TutoringServiceException(CANCEL_NOT_ALLOWED, "Only scheduled sessions can be rescheduled.")

        now = timezone.now()
        if locked_session.start_at <= now:
            raise TutoringServiceException(PAST_START, "Past sessions cannot be rescheduled.")

        # Actor permissions
        is_admin = getattr(actor, 'is_superuser', False) or (getattr(actor, 'role', None) and actor.role.name == 'admin')
        is_faculty = (locked_session.faculty_id == actor.id)
        if not (is_admin or is_faculty):
            raise TutoringServiceException(CANCEL_NOT_ALLOWED, "You are not authorized to reschedule this session.")


        # Faculty reassignment (Admin only)
        target_faculty = locked_session.faculty
        if faculty_id is not None and is_admin:
            try:
                target_faculty = User.objects.get(id=int(faculty_id))
            except User.DoesNotExist:
                raise TutoringServiceException("NOT_FOUND", "Selected faculty does not exist.")

        # Validating start_at
        if not start_at:
            raise TutoringServiceException(PAST_START, "Start time is required.")
        if timezone.is_naive(start_at):
            start_at = timezone.make_aware(start_at, timezone.get_current_timezone())
        if start_at <= now:
            raise TutoringServiceException(PAST_START, "New session start time must be in the future.")

        # Duration validation
        current_duration = int((locked_session.end_at - locked_session.start_at).total_seconds() / 60)
        if duration_minutes is not None:
            duration_minutes = int(duration_minutes)
            if is_faculty and duration_minutes != current_duration:
                raise TutoringServiceException(
                    "INVALID_DURATION",
                    "Faculty cannot change session duration. Session duration can only be managed by administrators."
                )
            if locked_session.session_type == Session.ONE_TO_ONE:
                if duration_minutes not in ONE_TO_ONE_DURATION_CHOICES:
                    raise TutoringServiceException("INVALID_DURATION", f"Duration for 1 on 1 sessions must be one of {ONE_TO_ONE_DURATION_CHOICES} minutes.")
            else:
                if duration_minutes not in GROUP_DURATION_CHOICES:
                    raise TutoringServiceException("INVALID_DURATION", f"Duration must be one of {GROUP_DURATION_CHOICES} minutes.")
        else:
            duration_minutes = current_duration

        end_at = start_at + timedelta(minutes=duration_minutes)

        # Mode and location
        target_mode = mode if mode else locked_session.mode
        if target_mode not in [Session.ONLINE, Session.OFFLINE]:
            raise TutoringServiceException("INVALID_MODE", "Mode must be ONLINE or OFFLINE.")

        target_location = location.strip() if location is not None else locked_session.location

        # Availability validation
        from .constants import ENFORCE_AVAILABILITY
        if ENFORCE_AVAILABILITY:
            from availability.constants import OUTSIDE_AVAILABILITY
            from availability.services import check_available
            violations = check_available(target_faculty, start_at, end_at)
            if override_availability:
                # Admin override bypasses faculty working hours only (still blocks faculty leave & institute holidays)
                violations = [v for v in violations if v != OUTSIDE_AVAILABILITY]
            if violations:
                raise TutoringServiceException(
                    violations[0],
                    f"Faculty availability violation: {violations[0]}",
                    extra_data={'violations': violations}
                )

        # Overlapping sessions for faculty (excluding this session)
        overlapping_faculty_sessions = Session.objects.filter(
            faculty=target_faculty,
            status=Session.SCHEDULED,
            start_at__lt=end_at,
            end_at__gt=start_at
        ).exclude(id=locked_session.id)
        if overlapping_faculty_sessions.exists():
            raise TutoringServiceException(FACULTY_BUSY, "Faculty is already scheduled for another session during this time.")

        # Overlapping sessions for the same course and subject (excluding this session)
        overlapping_course_sessions = Session.objects.filter(
            course_subject=locked_session.course_subject,
            status=Session.SCHEDULED,
            start_at__lt=end_at,
            end_at__gt=start_at
        ).exclude(id=locked_session.id)
        if overlapping_course_sessions.exists():
            s_conflict = overlapping_course_sessions.select_related('faculty', 'course_subject__course', 'course_subject__subject').first()
            fac_str = s_conflict.faculty.name or s_conflict.faculty.email if s_conflict.faculty else "another faculty"
            course_name = s_conflict.course_subject.course.name if s_conflict.course_subject and s_conflict.course_subject.course else "this course"
            subject_name = s_conflict.course_subject.subject.name if s_conflict.course_subject and s_conflict.course_subject.subject else "subject"
            raise TutoringServiceException(
                "COURSE_SUBJECT_BUSY",
                f"Another session for {course_name} — {subject_name} is already scheduled during this time with {fac_str}."
            )

        # Faculty 15-minute rest period check after session completion
        if not override_availability:
            rest_gap = timedelta(minutes=15)
            prior_session = Session.objects.filter(
                faculty=target_faculty,
                status__in=[Session.SCHEDULED, Session.COMPLETED],
                end_at__gt=start_at - rest_gap,
                end_at__lte=start_at
            ).exclude(id=locked_session.id).first()
            if prior_session:
                raise TutoringServiceException(
                    "FACULTY_REST_PERIOD",
                    f"Faculty requires a 15-minute rest period after {_format_session_name_date(prior_session)}."
                )
            next_session = Session.objects.filter(
                faculty=target_faculty,
                status__in=[Session.SCHEDULED, Session.COMPLETED],
                start_at__gte=end_at,
                start_at__lt=end_at + rest_gap
            ).exclude(id=locked_session.id).first()
            if next_session:
                raise TutoringServiceException(
                    "FACULTY_REST_PERIOD",
                    f"Faculty requires a 15-minute rest period before {_format_session_name_date(next_session)}."
                )

        # Overlapping booked FacultyTimeSlots
        proj_tz = timezone.get_current_timezone()
        local_start = timezone.localtime(start_at, proj_tz)
        local_end = timezone.localtime(end_at, proj_tz)
        dates_to_check = {local_start.date(), local_end.date()}

        booked_slots = FacultyTimeSlot.objects.filter(
            faculty=target_faculty,
            is_booked=True,
            date__in=dates_to_check
        )
        for slot in booked_slots:
            slot_start = timezone.make_aware(datetime.datetime.combine(slot.date, slot.start_time), proj_tz)
            slot_end = timezone.make_aware(datetime.datetime.combine(slot.date, slot.end_time), proj_tz)
            if slot_start < end_at and slot_end > start_at:
                raise TutoringServiceException(FACULTY_BUSY, "Faculty has a booked timeslot during this period.")

        # Overlapping SessionParticipant for booked students (excluding this session)
        booked_participants = list(locked_session.participants.filter(status=SessionParticipant.BOOKED).select_related('student'))
        for p in booked_participants:
            student_overlap = SessionParticipant.objects.filter(
                student=p.student,
                status=SessionParticipant.BOOKED,
                session__status=Session.SCHEDULED,
                session__start_at__lt=end_at,
                session__end_at__gt=start_at
            ).exclude(session_id=locked_session.id).exists()
            if student_overlap:
                raise TutoringServiceException(
                    STUDENT_BUSY,
                    f"Student {p.student.name or p.student.email} is already booked for another session during this time."
                )

        if ENFORCE_AVAILABILITY:
            from availability.services import check_student_available
            for p in booked_participants:
                s_viol = check_student_available(p.student, start_at, end_at, exclude_session_id=locked_session.id)
                if s_viol:
                    s_name = p.student.name or p.student.get_full_name() or p.student.email
                    raise TutoringServiceException(
                        s_viol[0],
                        f"Student availability conflict: {s_name} is unavailable ({s_viol[0]}).",
                        extra_data={'student_violations': s_viol, 'student_id': p.student.id}
                    )

        # Zoom host capacity validation for ONLINE
        if target_mode == Session.ONLINE:
            from .validators import run_pre_booking_validators
            meeting_id = None
            if hasattr(locked_session, 'zoom_meeting'):
                meeting_id = locked_session.zoom_meeting.id
            run_pre_booking_validators(
                session_type=locked_session.session_type,
                mode=target_mode,
                faculty=target_faculty,
                start_at=start_at,
                end_at=end_at,
                duration_minutes=duration_minutes,
                course_subject=locked_session.course_subject,
                exclude_meeting_id=meeting_id
            )

        # Credit Adjustment when duration changes (Admin only for 1:1, or Group)
        if duration_minutes != current_duration:
            custom_map = {}
            if custom_credit_adjustments:
                if isinstance(custom_credit_adjustments, dict):
                    for k, v in custom_credit_adjustments.items():
                        try:
                            custom_map[int(k)] = int(v)
                        except (ValueError, TypeError):
                            pass
                elif isinstance(custom_credit_adjustments, list):
                    for item in custom_credit_adjustments:
                        try:
                            sid = int(item.get('student_id'))
                            adj = int(item.get('adjustment', item.get('delta', 0)))
                            custom_map[sid] = adj
                        except (ValueError, TypeError):
                            pass

            if locked_session.session_type == Session.GROUP:
                new_standard_cost = calculate_group_session_credits_for_1to1(duration_minutes)
                for p in booked_participants:
                    enr = CourseEnrollment.objects.filter(
                        student=p.student,
                        course=locked_session.course_subject.course
                    ).first()
                    is_1to1 = bool(enr and enr.is_one_to_one) or (p.credits_charged > 0)

                    # Duration credit adjustment in group sessions only applies to 1:1 students
                    if not is_1to1:
                        continue

                    already_deducted = p.credits_charged
                    if already_deducted == 0:
                        ledger_total = CreditLedger.objects.filter(
                            student=p.student,
                            session=locked_session,
                            entry_type=CreditLedger.SESSION_CHARGE
                        ).aggregate(total=Sum('amount'))['total']
                        if ledger_total:
                            already_deducted = abs(ledger_total)

                    if credit_adjustment_mode == 'skip' and is_admin:
                        delta = 0
                    elif credit_adjustment_mode == 'custom' and is_admin:
                        delta = custom_map.get(p.student_id, 0)
                    else:  # 'apply'
                        diff = new_standard_cost - already_deducted
                        delta = int(round(diff)) if isinstance(diff, float) else diff

                    if delta > 0:
                        bal = get_balance(p.student)
                        if bal < delta:
                            raise TutoringServiceException(
                                INSUFFICIENT_CREDITS,
                                f"Student {p.student.name or p.student.email} has insufficient credits for duration extension. Required: {delta}, available: {bal}."
                            )
                        entry_type = CreditLedger.SESSION_CHARGE if credit_adjustment_mode != 'custom' else CreditLedger.ADMIN_ADJUSTMENT
                        CreditLedger.objects.create(
                            student=p.student,
                            amount=-delta,
                            entry_type=entry_type,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Duration Extension (+{delta}m)",
                                minutes_detail=f"{current_duration} min -> {duration_minutes} min",
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                        p.credits_charged = already_deducted + delta
                        p.save(update_fields=['credits_charged'])

                    elif delta < 0:
                        refund_amount = abs(delta)
                        entry_type = CreditLedger.REFUND if credit_adjustment_mode != 'custom' else CreditLedger.ADMIN_ADJUSTMENT
                        CreditLedger.objects.create(
                            student=p.student,
                            amount=refund_amount,
                            entry_type=entry_type,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Duration Reduction ({delta}m)",
                                minutes_detail=f"{current_duration} min -> {duration_minutes} min",
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                        p.credits_charged = max(0, already_deducted + delta)
                        p.save(update_fields=['credits_charged'])

            elif locked_session.session_type == Session.ONE_TO_ONE:
                new_standard_cost = calculate_one_to_one_credits(duration_minutes)
                for p in booked_participants:
                    already_deducted = p.credits_charged
                    if already_deducted == 0:
                        ledger_total = CreditLedger.objects.filter(
                            student=p.student,
                            session=locked_session,
                            entry_type=CreditLedger.SESSION_CHARGE
                        ).aggregate(total=Sum('amount'))['total']
                        if ledger_total:
                            already_deducted = abs(ledger_total)

                    if credit_adjustment_mode == 'skip' and is_admin:
                        delta = 0
                    elif credit_adjustment_mode == 'custom' and is_admin:
                        delta = custom_map.get(p.student_id, 0)
                    else:  # 'apply'
                        delta = new_standard_cost - already_deducted

                    if delta > 0:
                        bal = get_balance(p.student)
                        if bal < delta:
                            raise TutoringServiceException(
                                INSUFFICIENT_CREDITS,
                                f"Student {p.student.name or p.student.email} has insufficient credits for duration extension. Required: {delta}, available: {bal}."
                            )
                        entry_type = CreditLedger.SESSION_CHARGE if credit_adjustment_mode != 'custom' else CreditLedger.ADMIN_ADJUSTMENT
                        CreditLedger.objects.create(
                            student=p.student,
                            amount=-delta,
                            entry_type=entry_type,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Duration Extension (+{delta}m)",
                                minutes_detail=f"{current_duration} min -> {duration_minutes} min",
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                        p.credits_charged = already_deducted + delta
                        p.save(update_fields=['credits_charged'])

                    elif delta < 0:
                        refund_amount = abs(delta)
                        entry_type = CreditLedger.REFUND if credit_adjustment_mode != 'custom' else CreditLedger.ADMIN_ADJUSTMENT
                        CreditLedger.objects.create(
                            student=p.student,
                            amount=refund_amount,
                            entry_type=entry_type,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Duration Reduction ({delta}m)",
                                minutes_detail=f"{current_duration} min -> {duration_minutes} min",
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                        p.credits_charged = max(0, already_deducted + delta)
                        p.save(update_fields=['credits_charged'])

        old_start_at = locked_session.start_at
        old_mode = locked_session.mode

        # Capture changes for audit & notifications
        changes = {}
        if locked_session.start_at != start_at or locked_session.end_at != end_at:
            from notification_manager.session_email_rules import format_session_time
            old_time_str = format_session_time(locked_session.start_at, locked_session.end_at)
            new_time_str = format_session_time(start_at, end_at)
            changes['session_time'] = (old_time_str, new_time_str)

        if locked_session.mode != target_mode:
            old_mode_str = locked_session.get_mode_display() if hasattr(locked_session, 'get_mode_display') else locked_session.mode
            new_mode_str = "Online (Zoom)" if target_mode == Session.ONLINE else "In-Person"
            changes['mode'] = (old_mode_str, new_mode_str)

        if locked_session.faculty_id != target_faculty.id:
            from notification_manager.session_email_rules import get_user_display_name
            old_fac_name = get_user_display_name(locked_session.faculty)
            new_fac_name = get_user_display_name(target_faculty)
            changes['faculty'] = (old_fac_name, new_fac_name)

        if (locked_session.location or "") != (target_location or ""):
            changes['location'] = (locked_session.location or "None", target_location or "None")

        current_duration = int((locked_session.end_at - locked_session.start_at).total_seconds() / 60)
        new_duration = int((end_at - start_at).total_seconds() / 60)
        if current_duration != new_duration:
            changes['duration'] = (f"{current_duration}m", f"{new_duration}m")

        locked_session.faculty = target_faculty
        locked_session.start_at = start_at
        locked_session.end_at = end_at
        locked_session.mode = target_mode
        locked_session.location = target_location
        update_fields = ['faculty', 'start_at', 'end_at', 'mode', 'location', 'updated_at']
        if title is not None:
            locked_session.title = (title or '').strip()
            update_fields.append('title')
        if update_topic_fields:
            topic_obj, subtopic_obj = _resolve_topic_subtopic(locked_session.course_subject, topic_id=topic_id, subtopic_id=subtopic_id)
            locked_session.topic = topic_obj
            locked_session.subtopic = subtopic_obj
            update_fields.extend(['topic', 'subtopic'])
        locked_session.save(update_fields=update_fields)

        event_id = uuid.uuid4().hex
        transaction.on_commit(
            lambda s_id=locked_session.id, o_start=old_start_at, o_mode=old_mode, act=actor, eid=event_id, ch=changes, src=source or "RESCHEDULE", ser_id=series_id:
                _dispatch_session_rescheduled(s_id, old_start_at=o_start, old_mode=o_mode, actor=act, event_id=eid, source=src, changes=ch, series_id=ser_id)
        )

        return locked_session


def mark_session_completed(session, actor=None, allow_early=False):
    """
    Marks a session as COMPLETED:
    - Idempotent: If already COMPLETED, returns session without error.
    - Transitions SCHEDULED -> COMPLETED only.
    - Allowed only when now >= start_at (or allow_early=True).
    - Deducts credits upon reaching billable Completed status if not yet deducted.
    - Prevents duplicate deductions if a session is saved or marked completed more than once.
    - Rejects deduction if it exceeds the student's available balance.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)

    with transaction.atomic():
        try:
            locked_session = Session.objects.select_for_update().get(id=session_id)
        except Session.DoesNotExist:
            raise TutoringServiceException("NOT_FOUND", "Session does not exist.")

        if locked_session.status == Session.COMPLETED:
            return locked_session

        if locked_session.status not in [Session.SCHEDULED, Session.LIVE]:
            raise TutoringServiceException(
                "INVALID_STATUS",
                f"Cannot complete session with status '{locked_session.status}'."
            )

        now = timezone.now()
        early_adjusted = False
        if now < locked_session.start_at:
            if allow_early:
                locked_session.start_at = now
                early_adjusted = True
            else:
                raise TutoringServiceException(
                    "TOO_EARLY",
                    "Session cannot be marked completed before its scheduled start time."
                )

        # Deduct credits for billable participants if not already deducted
        booked_participants = list(locked_session.participants.filter(status=SessionParticipant.BOOKED).select_related('student'))
        for participant in booked_participants:
            student_user = User.objects.select_for_update().get(id=participant.student_id)
            # Idempotency check: prevent duplicate deductions
            already_charged = CreditLedger.objects.filter(
                session=locked_session,
                student=student_user,
                entry_type=CreditLedger.SESSION_CHARGE
            ).exists()

            if not already_charged and participant.credits_charged > 0:
                available_balance = get_balance(student_user)
                if available_balance < participant.credits_charged:
                    raise TutoringServiceException(
                        INSUFFICIENT_CREDITS,
                        f"Session deduction of {participant.credits_charged} credits exceeds student {student_user.name}'s available balance of {available_balance}."
                    )
                CreditLedger.objects.create(
                    student=student_user,
                    amount=-participant.credits_charged,
                    entry_type=CreditLedger.SESSION_CHARGE,
                    reason=format_session_credit_description(
                        locked_session,
                        action="Completed Session Charge",
                        minutes=participant.credits_charged,
                    ),
                    session=locked_session,
                    created_by=actor
                )

        locked_session.status = Session.COMPLETED
        fields_to_update = ['status', 'updated_at']
        if early_adjusted:
            fields_to_update.append('start_at')
        if not locked_session.completed_minutes:
            dur = locked_session.scheduled_minutes
            if not dur and locked_session.start_at and locked_session.end_at:
                dur = max(15, int((locked_session.end_at - locked_session.start_at).total_seconds() / 60))
            locked_session.completed_minutes = dur or 60
            fields_to_update.append('completed_minutes')
        if not locked_session.actual_end_at and locked_session.end_at:
            locked_session.actual_end_at = locked_session.end_at
            fields_to_update.append('actual_end_at')

        locked_session.save(update_fields=fields_to_update)

        # Synchronize faculty payout entry for this completed session
        try:
            from payouts.services import sync_payout_for_session
            sync_payout_for_session(locked_session)
        except Exception as payout_err:
            logger.error(f"Error syncing payout for completed session #{locked_session.id}: {payout_err}", exc_info=True)

        return locked_session


def auto_complete_expired_offline_sessions():
    """
    Offline Sessions:
    Automatically change the session status to Completed when the scheduled end time is reached.
    Finds all OFFLINE sessions that are SCHEDULED and end_at <= now,
    and transitions them to COMPLETED idempotently.
    """
    now = timezone.now()
    expired_ids = list(Session.objects.filter(
        mode=Session.OFFLINE,
        status=Session.SCHEDULED,
        end_at__lte=now
    ).values_list('id', flat=True))

    completed_ids = []
    for sid in expired_ids:
        try:
            mark_session_completed(sid, allow_early=False)
            completed_ids.append(sid)
            logger.info(f"[AutoCompletion] Offline Session #{sid} automatically completed at scheduled end time.")
        except Exception as exc:
            logger.error(f"[AutoCompletion] Error auto-completing offline Session #{sid}: {exc}", exc_info=True)

    return completed_ids


def calculate_session_refund_credits(session, student, requested_minutes):
    """
    Calculates refundable credits for a student in a session given requested minutes.
    - Validates student participation and charged credits.
    - Validates requested minutes (0 < requested_minutes <= session duration).
    - Computes corresponding credit amount.
    - Prevents refunding more than the total remaining refundable credits (charged - already approved refunds).
    """
    participant = session.participants.filter(student=student, status=SessionParticipant.BOOKED).first()
    if not participant:
        participant = session.participants.filter(student=student).first()
    if not participant:
        raise TutoringServiceException("NOT_PARTICIPANT", "Student was not a participant in this session.")

    if participant.credits_charged <= 0:
        raise TutoringServiceException("NO_CHARGED_CREDITS", "Student was not charged credits for this session.")

    duration_minutes = 60
    if session.start_at and session.end_at:
        duration_minutes = int((session.end_at - session.start_at).total_seconds() / 60)
    if duration_minutes <= 0:
        duration_minutes = 60

    try:
        requested_minutes = int(requested_minutes)
    except (ValueError, TypeError):
        raise TutoringServiceException("INVALID_MINUTES", "Requested refund minutes must be a valid integer.")

    if requested_minutes <= 0:
        raise TutoringServiceException("INVALID_MINUTES", "Requested refund minutes must be greater than 0.")
    if requested_minutes > duration_minutes:
        raise TutoringServiceException("EXCEEDS_DURATION", f"Requested minutes ({requested_minutes}) cannot exceed session duration ({duration_minutes} minutes).")

    # Already approved refunds for this student & session
    already_refunded = SessionRefundRequest.objects.filter(
        session=session,
        student=student,
        status=SessionRefundRequest.APPROVED
    ).aggregate(total=models.Sum('refund_credits'))['total'] or 0

    remaining_refundable = participant.credits_charged - already_refunded
    if remaining_refundable <= 0:
        raise TutoringServiceException("ALREADY_FULLY_REFUNDED", "This session has already been fully refunded for this student.")

    if session.session_type == Session.ONE_TO_ONE:
        credits = min(requested_minutes, remaining_refundable)
    else:
        # Group session: proportional to credits charged
        calculated = int(round((float(requested_minutes) / float(duration_minutes)) * float(participant.credits_charged)))
        credits = max(1, min(calculated, remaining_refundable))

    return credits, duration_minutes, participant.credits_charged, already_refunded


def create_session_refund_request(student, session_id, requested_minutes, reason):
    """
    Creates a refund request by a student for a completed session.
    """
    try:
        session = Session.objects.select_related('faculty', 'course_subject__course', 'course_subject__subject').prefetch_related('participants').get(id=session_id)
    except Session.DoesNotExist:
        raise TutoringServiceException("SESSION_NOT_FOUND", "Session not found.")

    if session.status != Session.COMPLETED:
        raise TutoringServiceException("SESSION_NOT_COMPLETED", "Refund requests can only be submitted for completed sessions.")

    # Check for pending refund request
    if SessionRefundRequest.objects.filter(session=session, student=student, status=SessionRefundRequest.PENDING).exists():
        raise TutoringServiceException("PENDING_REFUND_EXISTS", "A refund request for this session is already pending admin review.")

    if not reason or not reason.strip():
        raise TutoringServiceException("REASON_REQUIRED", "Please provide a reason or explanation for the credit refund request.")

    refund_credits, duration_minutes, credits_charged, already_refunded = calculate_session_refund_credits(
        session, student, requested_minutes
    )

    if refund_credits <= 0:
        raise TutoringServiceException("NO_REFUNDABLE_CREDITS", "No refundable credits available for this session.")

    refund_req = SessionRefundRequest.objects.create(
        session=session,
        student=student,
        faculty=session.faculty,
        requested_minutes=int(requested_minutes),
        refund_credits=refund_credits,
        reason=reason.strip(),
        status=SessionRefundRequest.PENDING
    )
    return refund_req


def decide_session_refund_request(admin_user, refund_request_id, decision, admin_remarks=""):
    """
    Admin decides a refund request: 'APPROVE' or 'REJECT'.
    On approval:
      - Issues CreditLedger REFUND transaction for the student.
      - Marks request APPROVED with decision metadata.
      - Structures record for future tutor payout deduction (payout_deducted=False).
    On rejection:
      - Marks request REJECTED with admin remarks.
    """
    clean_decision = (decision or "").strip().upper()
    if clean_decision not in ["APPROVE", "REJECT"]:
        raise TutoringServiceException("INVALID_DECISION", "Decision must be either 'APPROVE' or 'REJECT'.")

    try:
        refund_req = SessionRefundRequest.objects.select_related(
            'session', 'student', 'faculty', 'session__course_subject__course', 'session__course_subject__subject'
        ).get(id=refund_request_id)
    except SessionRefundRequest.DoesNotExist:
        raise TutoringServiceException("REFUND_NOT_FOUND", "Refund request not found.")

    if refund_req.status != SessionRefundRequest.PENDING:
        raise TutoringServiceException("ALREADY_DECIDED", f"This refund request has already been {refund_req.status.lower()}.")

    clean_remarks = (admin_remarks or "").strip()

    if clean_decision == "APPROVE":
        with transaction.atomic():
            locked_student = User.objects.select_for_update().get(id=refund_req.student_id)
            ledger_entry = CreditLedger.objects.create(
                student=locked_student,
                amount=refund_req.refund_credits,
                entry_type=CreditLedger.REFUND,
                reason=format_session_credit_description(
                    refund_req.session,
                    action="Approved Refund",
                    minutes_detail=f"{refund_req.requested_minutes} min ({clean_remarks or refund_req.reason})",
                ) if refund_req.session else f"Approved Refund ({refund_req.requested_minutes} min): {clean_remarks or refund_req.reason}"[:255],
                session=refund_req.session,
                created_by=admin_user
            )
            refund_req.status = SessionRefundRequest.APPROVED
            refund_req.decided_by = admin_user
            refund_req.decided_at = timezone.now()
            refund_req.admin_remarks = clean_remarks
            refund_req.credit_ledger_entry = ledger_entry
            refund_req.payout_deducted = False
            refund_req.save()

            if refund_req.session:
                try:
                    from payouts.services import sync_payout_for_session
                    sync_payout_for_session(refund_req.session)
                except Exception as p_err:
                    logger.error(f"Error syncing payout on refund approval: {p_err}", exc_info=True)
    else:
        refund_req.status = SessionRefundRequest.REJECTED
        refund_req.decided_by = admin_user
        refund_req.decided_at = timezone.now()
        refund_req.admin_remarks = clean_remarks
        refund_req.save()

    return refund_req


from .zoom_service import reconcile_session_zoom_duration




