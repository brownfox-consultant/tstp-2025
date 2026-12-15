import logging
import re
from datetime import timedelta
from decimal import Decimal
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from tutoring.models import Session, SessionParticipant, CreditLedger, SessionMinutesAdjustment
from liveclass.models import (
    ZoomMeeting,
    SessionAttendanceEvent,
    ParticipantAttendance,
    AttendanceAuditLog,
)

logger = logging.getLogger(__name__)

# Constants for attendance exceptions / error codes
ALREADY_JOINED = "ALREADY_JOINED"
FACULTY_NOT_STARTED = "FACULTY_NOT_STARTED"
SESSION_COMPLETED = "SESSION_COMPLETED"
FORBIDDEN = "FORBIDDEN"
NOT_FOUND = "NOT_FOUND"


class AttendanceServiceException(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def get_or_create_participant_attendance(session, user, role=None):
    """
    Retrieves or initializes the ParticipantAttendance record for a user in a session.
    """
    if role is None:
        if getattr(user, 'role', None) and user.role.name == 'faculty':
            role = 'faculty'
        else:
            role = 'student'

    with transaction.atomic():
        pa, created = ParticipantAttendance.objects.select_for_update().get_or_create(
            session=session,
            user=user,
            defaults={
                'role': role,
                'status': ParticipantAttendance.STATUS_NOT_JOINED,
                'is_in_meeting': False,
            }
        )
    return pa


def resolve_participant(session, payload_participant, payload_object=None):
    """
    Maps a Zoom webhook participant payload to an internal User and Role.
    Uses:
    1. Server-generated uname tag: [TSTP_F:{id}] or [TSTP_S:{id}]
    2. Email address matching faculty or enrolled students
    3. Zoom host / co-host role check against session.faculty
    4. 1:1 single enrolled student deduction (if non-host)
    """
    user_name = (payload_participant.get('user_name') or '').strip()
    email = (payload_participant.get('email') or '').strip().lower()
    participant_id = str(payload_participant.get('id') or payload_participant.get('user_id') or '')
    zoom_role = (payload_participant.get('role') or '').lower()

    from user_manager.models import User

    # 1. Check server-injected uname tokens
    match_faculty = re.search(r'\[TSTP_F:(\d+)\]', user_name)
    if match_faculty:
        fac_id = int(match_faculty.group(1))
        fac = User.objects.filter(id=fac_id).first()
        if fac:
            return fac, 'faculty', False, ''

    match_student = re.search(r'\[TSTP_S:(\d+)\]', user_name)
    if match_student:
        stu_id = int(match_student.group(1))
        stu = User.objects.filter(id=stu_id).first()
        if stu:
            return stu, 'student', False, ''

    match_admin = re.search(r'\[TSTP_A:(\d+)\]', user_name)
    if match_admin:
        adm_id = int(match_admin.group(1))
        adm = User.objects.filter(id=adm_id).first()
        if adm:
            return adm, 'admin', False, ''

    match_generic = re.search(r'\[(?:ID|U):(\d+)\]', user_name)
    if match_generic:
        u_id = int(match_generic.group(1))
        u = User.objects.filter(id=u_id).first()
        if u:
            r = 'faculty' if (u.role and u.role.name == 'faculty') else 'student'
            return u, r, False, ''

    # 2. Check email if populated by Zoom
    if email:
        if session.faculty and session.faculty.email.lower() == email:
            return session.faculty, 'faculty', False, ''

        student_match = User.objects.filter(
            email__iexact=email,
            session_participations__session=session
        ).first()
        if student_match:
            return student_match, 'student', False, ''

    # 3. Check Host ID or Host Role
    meeting = getattr(session, 'zoom_meeting', None)
    host_email = meeting.host_email.lower() if meeting and meeting.host_email else ''
    if payload_object and payload_object.get('host_id') and str(payload_participant.get('user_id')) == str(payload_object.get('host_id')):
        return session.faculty, 'faculty', False, ''

    if zoom_role in ['host', 'co-host'] or (email and host_email and email == host_email):
        return session.faculty, 'faculty', False, ''

    # 4. For 1 on 1 session: single non-host attendee is mapped to the enrolled student
    if session.session_type == Session.ONE_TO_ONE:
        booked_part = session.participants.filter(status=SessionParticipant.BOOKED).select_related('student').first()
        if not booked_part:
            booked_part = session.participants.first()
        if booked_part and booked_part.student:
            return booked_part.student, 'student', False, ''

    # 5. For group sessions, check if display name matches an enrolled student's name
    if session.session_type == Session.GROUP:
        clean_name = re.sub(r'\[.*?\]', '', user_name).strip().lower()
        if clean_name:
            for p in session.participants.select_related('student').all():
                if p.student and p.student.name and p.student.name.strip().lower() == clean_name:
                    return p.student, 'student', False, ''

    # Unidentified participant: do not auto-assign!
    reason = f"Unmatched participant: name='{user_name}', email='{email}', id='{participant_id}'"
    return None, 'unidentified', True, reason


def record_attendance_event(session, event_type, zoom_event_time=None, zoom_participant_id="",
                            user_name="", email="", raw_payload=None, event_id=None,
                            payload_object=None, source="webhook", user=None, role=None, participant_name=""):
    """
    Appends an immutable attendance event to SessionAttendanceEvent and updates
    ParticipantAttendance state idempotently.
    """
    if isinstance(zoom_event_time, str):
        parsed = parse_datetime(zoom_event_time)
        zoom_event_time = parsed if parsed else timezone.now()
    elif not zoom_event_time:
        zoom_event_time = timezone.now()

    # Normalize event_type to model choices (max length 20)
    if event_type in ['meeting.participant_joined', 'participant_joined', SessionAttendanceEvent.EVENT_JOINED]:
        event_type = SessionAttendanceEvent.EVENT_JOINED
    elif event_type in ['meeting.participant_left', 'participant_left', SessionAttendanceEvent.EVENT_LEFT]:
        event_type = SessionAttendanceEvent.EVENT_LEFT
    elif event_type in ['meeting.ended', 'ended', SessionAttendanceEvent.EVENT_ENDED]:
        event_type = SessionAttendanceEvent.EVENT_ENDED

    if participant_name and not user_name:
        user_name = participant_name
    if not zoom_participant_id and user:
        zoom_participant_id = f"usr_{user.id}"

    # Deduplication
    if event_id:
        existing = SessionAttendanceEvent.objects.filter(event_id=event_id).first()
        if existing:
            logger.info(f"[AttendanceService] Duplicate event_id {event_id} ignored.")
            return existing

    if zoom_participant_id:
        existing_dup = SessionAttendanceEvent.objects.filter(
            session=session,
            zoom_participant_id=zoom_participant_id,
            zoom_event_time=zoom_event_time,
            event_type=event_type
        ).first()
        if existing_dup:
            logger.info(f"[AttendanceService] Duplicate participant event ignored.")
            return existing_dup

    # Resolve user
    if user:
        if not role:
            role = 'faculty' if (getattr(user, 'role', None) and user.role.name == 'faculty') else 'student'
        is_unidentified = False
        unident_reason = ''
    else:
        payload_part = {
            'id': zoom_participant_id,
            'user_name': user_name,
            'email': email,
        }
        user, role, is_unidentified, unident_reason = resolve_participant(session, payload_part, payload_object)

    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session.id)
        if locked_session.is_finalized:
            locked_session.is_finalized = False
            locked_session.save(update_fields=['is_finalized'])
        meeting = getattr(locked_session, 'zoom_meeting', None)

        # Prevent duplicate JOINED events when portal button click + Zoom webhook
        # both fire for the same join, or when Zoom emits consecutive JOINED webhooks
        # (e.g. waiting room admit / retry) without an intervening LEFT/ENDED.
        if event_type == SessionAttendanceEvent.EVENT_JOINED and user:
            # 1) Check if the user has an open portal-click JOINED placeholder to upgrade in-place
            portal_evt = (
                SessionAttendanceEvent.objects.select_for_update()
                .filter(
                    session=locked_session,
                    user=user,
                    event_type=SessionAttendanceEvent.EVENT_JOINED,
                    zoom_participant_id='',
                )
                .order_by('-id')
                .first()
            )
            is_portal_placeholder = (
                portal_evt is not None
                and (
                    portal_evt.raw_payload is None
                    or (
                        isinstance(portal_evt.raw_payload, dict)
                        and portal_evt.raw_payload.get("source") == "portal_click"
                    )
                )
                and not SessionAttendanceEvent.objects.filter(
                    session=locked_session,
                    user=user,
                    id__gt=portal_evt.id,
                    event_type__in=[
                        SessionAttendanceEvent.EVENT_LEFT,
                        SessionAttendanceEvent.EVENT_ENDED,
                    ],
                ).exists()
            )
            if is_portal_placeholder:
                old_portal_time = portal_evt.zoom_event_time
                portal_evt.zoom_event_time = zoom_event_time
                portal_evt.zoom_participant_id = zoom_participant_id or ''
                portal_evt.user_name = user_name or portal_evt.user_name
                portal_evt.email = email or portal_evt.email
                portal_evt.raw_payload = raw_payload
                portal_evt.event_id = event_id
                portal_evt.save(update_fields=[
                    'zoom_event_time',
                    'zoom_participant_id',
                    'user_name',
                    'email',
                    'raw_payload',
                    'event_id',
                ])

                pa, _ = ParticipantAttendance.objects.select_for_update().get_or_create(
                    session=locked_session,
                    user=user,
                    defaults={
                        'role': role,
                        'status': ParticipantAttendance.STATUS_NOT_JOINED,
                        'is_in_meeting': False,
                    }
                )
                pa.is_in_meeting = True
                pa.status = ParticipantAttendance.STATUS_JOINED
                if not pa.first_joined_at or pa.first_joined_at == old_portal_time:
                    pa.first_joined_at = zoom_event_time
                pa.save(update_fields=['is_in_meeting', 'status', 'first_joined_at', 'updated_at'])

                if role == 'faculty' and locked_session.actual_start_at == old_portal_time:
                    locked_session.actual_start_at = zoom_event_time
                    locked_session.save(update_fields=['actual_start_at', 'updated_at'])
                    if meeting and meeting.started_at == old_portal_time:
                        meeting.started_at = zoom_event_time
                        meeting.save(update_fields=['started_at', 'updated_at'])

                recompute_participant_intervals(pa, session_actual_end=locked_session.actual_end_at)
                return portal_evt

            # 2) Deduplicate consecutive Zoom JOINED webhooks if chronologically no LEFT/ENDED occurred since last JOINED
            prior_evt = (
                SessionAttendanceEvent.objects.filter(
                    session=locked_session,
                    user=user,
                    zoom_event_time__lte=zoom_event_time,
                )
                .order_by('-zoom_event_time', '-id')
                .first()
            )
            if prior_evt and prior_evt.event_type == SessionAttendanceEvent.EVENT_JOINED:
                logger.info(
                    f"[AttendanceService] Duplicate consecutive JOINED ignored for user {user.id} in session #{locked_session.id}."
                )
                return prior_evt

        evt = SessionAttendanceEvent.objects.create(
            session=locked_session,
            user=user,
            role=role,
            event_type=event_type,
            zoom_event_time=zoom_event_time,
            zoom_participant_id=zoom_participant_id or '',
            user_name=user_name or '',
            email=email or '',
            is_unidentified=is_unidentified,
            unidentified_reason=unident_reason or '',
            raw_payload=raw_payload,
            event_id=event_id
        )

        if not user:
            logger.warning(f"[AttendanceService] Unidentified participant in Session #{locked_session.id}: {unident_reason}")
            return evt

        pa, _ = ParticipantAttendance.objects.select_for_update().get_or_create(
            session=locked_session,
            user=user,
            defaults={
                'role': role,
                'status': ParticipantAttendance.STATUS_NOT_JOINED,
                'is_in_meeting': False,
            }
        )

        if event_type == SessionAttendanceEvent.EVENT_JOINED:
            pa.is_in_meeting = True
            pa.status = ParticipantAttendance.STATUS_JOINED
            if not pa.first_joined_at:
                pa.first_joined_at = zoom_event_time

            if role == 'faculty':
                # Faculty joined: transition session to LIVE
                if locked_session.status == Session.SCHEDULED:
                    locked_session.status = Session.LIVE
                    if not locked_session.actual_start_at:
                        locked_session.actual_start_at = zoom_event_time
                    locked_session.save(update_fields=['status', 'actual_start_at', 'updated_at'])

                if meeting:
                    meeting.status = ZoomMeeting.LIVE
                    if not meeting.started_at:
                        meeting.started_at = zoom_event_time
                    meeting.save(update_fields=['status', 'started_at', 'updated_at'])

            pa.save(update_fields=['is_in_meeting', 'status', 'first_joined_at', 'updated_at'])

        elif event_type == SessionAttendanceEvent.EVENT_LEFT:
            pa.is_in_meeting = False
            pa.last_left_at = zoom_event_time

            if role == 'faculty':
                # HARD RULE 4: If faculty leaves even once, session is ended for good
                pa.status = ParticipantAttendance.STATUS_COMPLETED
                pa.save(update_fields=['is_in_meeting', 'status', 'last_left_at', 'updated_at'])
                logger.info(f"[AttendanceService] Faculty {user.email} left Session #{locked_session.id}. Ending session permanently.")
                recompute_participant_intervals(pa, session_actual_end=zoom_event_time)
                finalize_session_attendance(locked_session, reason="faculty_left", actual_end=zoom_event_time)
                return evt
            else:
                # Student left mid-session
                if locked_session.status == Session.LIVE:
                    pa.status = ParticipantAttendance.STATUS_LEFT
                else:
                    pa.status = ParticipantAttendance.STATUS_COMPLETED

            pa.save(update_fields=['is_in_meeting', 'status', 'last_left_at', 'updated_at'])

        elif event_type == SessionAttendanceEvent.EVENT_ENDED:
            pa.is_in_meeting = False
            pa.status = ParticipantAttendance.STATUS_COMPLETED
            pa.last_left_at = zoom_event_time
            pa.save(update_fields=['is_in_meeting', 'status', 'last_left_at', 'updated_at'])

        recompute_participant_intervals(pa, session_actual_end=locked_session.actual_end_at)

    return evt


def recompute_participant_intervals(pa, session_actual_end=None, session_end_time=None):
    """
    Reconstructs attendance intervals chronologically from SessionAttendanceEvent log.
    Handles out-of-order events and merges overlapping spans.
    Closes any unclosed interval with session_actual_end if available.
    """
    if session_end_time and not session_actual_end:
        session_actual_end = session_end_time
    events = list(SessionAttendanceEvent.objects.filter(
        session_id=pa.session_id,
        user_id=pa.user_id
    ).order_by('zoom_event_time', 'id'))

    intervals = []
    current_join = None

    for evt in events:
        if evt.event_type == SessionAttendanceEvent.EVENT_JOINED:
            if current_join is None:
                current_join = evt.zoom_event_time
        elif evt.event_type in [SessionAttendanceEvent.EVENT_LEFT, SessionAttendanceEvent.EVENT_ENDED]:
            if current_join is not None:
                leave_time = evt.zoom_event_time
                if leave_time > current_join:
                    duration_sec = (leave_time - current_join).total_seconds()
                    intervals.append({
                        "joined": current_join.isoformat(),
                        "left": leave_time.isoformat(),
                        "seconds": duration_sec,
                        "minutes": int(round(duration_sec / 60.0))
                    })
                current_join = None

    # If last join was never explicitly closed by a LEFT event
    if current_join is not None and session_actual_end:
        if session_actual_end > current_join:
            duration_sec = (session_actual_end - current_join).total_seconds()
            intervals.append({
                "joined": current_join.isoformat(),
                "left": session_actual_end.isoformat(),
                "seconds": duration_sec,
                "minutes": int(round(duration_sec / 60.0)),
                "auto_closed": True
            })

    total_seconds = sum(item.get("seconds", 0) for item in intervals)
    total_minutes = int(round(total_seconds / 60.0))

    pa.intervals = intervals
    pa.total_attended_minutes = total_minutes
    pa.save(update_fields=['intervals', 'total_attended_minutes', 'updated_at'])
    return total_minutes


def compute_final_session_minutes(session):
    """
    Single authoritative service function computing final session minutes.
    Used by both student credits and faculty payouts.
    """
    faculty_pa = ParticipantAttendance.objects.filter(
        session=session,
        role='faculty'
    ).first()

    if not faculty_pa or not faculty_pa.first_joined_at:
        return 0, 0  # Faculty never joined: 0 minutes

    # Faculty duration
    faculty_min = faculty_pa.total_attended_minutes
    if faculty_min <= 0 and session.actual_start_at and session.actual_end_at:
        if session.actual_end_at > session.actual_start_at:
            faculty_min = max(1, int(round((session.actual_end_at - session.actual_start_at).total_seconds() / 60.0)))

    # For 1:1 student minutes
    student_min = 0
    if session.session_type == Session.ONE_TO_ONE:
        student_pa = ParticipantAttendance.objects.filter(
            session=session,
            role='student'
        ).first()
        if student_pa:
            student_min = student_pa.total_attended_minutes

    return faculty_min, student_min


def finalize_session_attendance(session, actor=None, reason="normal", actual_end=None):
    """
    Finalizes attendance, records final minutes, and handles money handoff:
    - Idempotent: checks session.is_finalized under select_for_update.
    - If faculty never joined: marks NO_SHOW, 0 payout, 0 credit deduction.
    - If completed:
      - 1:1 Student credits: reconciles diff between scheduled credits and actual attended minutes.
      - Group sessions: never touches credits.
      - Faculty payouts: counts final faculty minutes once.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)

    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session_id)
        if locked_session.is_finalized:
            logger.info(f"[AttendanceService] Session #{session_id} is already finalized. Skipping.")
            return locked_session

        meeting = getattr(locked_session, 'zoom_meeting', None)
        if not actual_end:
            actual_end = timezone.now()

        faculty_pa = ParticipantAttendance.objects.filter(
            session=locked_session,
            role='faculty'
        ).first()

        faculty_joined = bool(faculty_pa and faculty_pa.first_joined_at)

        # 1. Edge Case: Faculty Never Joined -> NO_SHOW
        if not faculty_joined:
            logger.warning(f"[AttendanceService] Session #{session_id} Faculty never joined. Marking NO_SHOW.")
            locked_session.status = Session.NO_SHOW
            locked_session.completed_minutes = 0
            locked_session.final_minutes = 0
            locked_session.actual_duration_minutes = 0
            locked_session.is_finalized = True
            locked_session.finalized_at = timezone.now()
            locked_session.attendance_notes = f"Faculty No-Show ({reason}). Requires administrator review."
            locked_session.save(update_fields=[
                'status',
                'completed_minutes',
                'final_minutes',
                'actual_duration_minutes',
                'is_finalized',
                'finalized_at',
                'attendance_notes',
                'updated_at'
            ])

            if meeting:
                meeting.status = ZoomMeeting.ENDED
                meeting.ended_at = actual_end
                meeting.save(update_fields=['status', 'ended_at', 'updated_at'])

            # Mark all student attendance as COMPLETED with 0 min
            for pa in ParticipantAttendance.objects.filter(session=locked_session):
                pa.status = ParticipantAttendance.STATUS_COMPLETED
                pa.is_in_meeting = False
                pa.save(update_fields=['status', 'is_in_meeting', 'updated_at'])

            return locked_session

        # 2. Faculty Attended: Close all open intervals at actual_end
        if not locked_session.actual_end_at:
            locked_session.actual_end_at = actual_end

        for pa in ParticipantAttendance.objects.filter(session=locked_session):
            pa.is_in_meeting = False
            pa.status = ParticipantAttendance.STATUS_COMPLETED
            if not pa.last_left_at:
                pa.last_left_at = actual_end
            pa.save(update_fields=['is_in_meeting', 'status', 'last_left_at', 'updated_at'])
            recompute_participant_intervals(pa, session_actual_end=actual_end)

        faculty_minutes, student_minutes = compute_final_session_minutes(locked_session)

        locked_session.status = Session.COMPLETED
        locked_session.completed_minutes = faculty_minutes
        locked_session.final_minutes = faculty_minutes
        locked_session.actual_duration_minutes = faculty_minutes
        locked_session.zoom_reconciled = True
        locked_session.zoom_reconciled_at = timezone.now()
        locked_session.is_finalized = True
        locked_session.finalized_at = timezone.now()
        locked_session.attendance_notes = f"Session completed ({reason}). Final Faculty: {faculty_minutes}m, Student: {student_minutes}m."
        locked_session.save(update_fields=[
            'status',
            'completed_minutes',
            'final_minutes',
            'actual_duration_minutes',
            'zoom_reconciled',
            'zoom_reconciled_at',
            'is_finalized',
            'finalized_at',
            'actual_end_at',
            'attendance_notes',
            'updated_at'
        ])

        if meeting:
            meeting.status = ZoomMeeting.ENDED
            meeting.ended_at = actual_end
            meeting.save(update_fields=['status', 'ended_at', 'updated_at'])

        # 3. MONEY HANDOFF: Student Credits (1 on 1 Only)
        scheduled_minutes = locked_session.scheduled_minutes or 60
        if locked_session.session_type == Session.ONE_TO_ONE:
            booked_part = locked_session.participants.filter(status=SessionParticipant.BOOKED).first()
            if booked_part and booked_part.student:
                from django.db.models import Q, Sum
                from tutoring.services import format_session_credit_description

                payable_student_minutes = student_minutes

                # Preserve initial booking charges and manual entries; only replace prior auto-duration adjustments for idempotency
                auto_adj_filter = (
                    Q(reason__startswith="Actual attended duration adjustment") |
                    Q(reason__startswith="Zoom session duration") |
                    Q(reason__startswith="Extra Duration Adjustment") |
                    Q(reason__startswith="Session Duration Refund") |
                    Q(reason__startswith="Zoom Duration Adjustment") |
                    Q(reason__startswith="Zoom Duration Refund")
                )
                CreditLedger.objects.filter(session=locked_session).filter(auto_adj_filter).delete()
                SessionMinutesAdjustment.objects.filter(session=locked_session).delete()

                existing_net = CreditLedger.objects.filter(
                    session=locked_session,
                    student=booked_part.student,
                ).aggregate(total=Sum('amount'))['total'] or 0
                prior_charged = -existing_net if existing_net != 0 else (booked_part.credits_charged or scheduled_minutes)

                # Delta between actual attended minutes and prior charged minutes
                delta_m = payable_student_minutes - prior_charged

                if delta_m != 0:
                    sign_str = f"+{delta_m}" if delta_m > 0 else f"{delta_m}"
                    audit_reason = f"Automatic Zoom duration adjustment (Charged: {prior_charged}m, Attended: {payable_student_minutes}m, Difference: {sign_str}m)"

                    # Log minutes adjustment
                    SessionMinutesAdjustment.objects.create(
                        session=locked_session,
                        previous_minutes=prior_charged,
                        updated_minutes=payable_student_minutes,
                        reason=audit_reason,
                        adjustment_source=SessionMinutesAdjustment.SOURCE_ZOOM_AUTO,
                        scheduled_minutes=scheduled_minutes,
                        actual_minutes=payable_student_minutes,
                        delta_minutes=delta_m,
                        adjusted_by=actor
                    )

                    minutes_detail = f"Attended: {payable_student_minutes} min, Scheduled: {scheduled_minutes} min"
                    if delta_m > 0:
                        # Extra minutes attended: deduct additional credits as a separate entry
                        CreditLedger.objects.create(
                            student=booked_part.student,
                            amount=-abs(delta_m),
                            entry_type=CreditLedger.SESSION_CHARGE,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Extra Duration Adjustment ({sign_str}m)",
                                minutes_detail=minutes_detail,
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                    else:
                        # Student attended less or session cut short: refund credits
                        CreditLedger.objects.create(
                            student=booked_part.student,
                            amount=abs(delta_m),
                            entry_type=CreditLedger.REFUND,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Session Duration Refund ({sign_str}m)",
                                minutes_detail=minutes_detail,
                            ),
                            session=locked_session,
                            created_by=actor
                        )

        # 4. MONEY HANDOFF: Faculty Payouts
        # Faculty payout reads session.completed_minutes (which is final_minutes)
        if locked_session.faculty and locked_session.start_at:
            try:
                from payouts.services import sync_payout_for_session
                sync_payout_for_session(locked_session)
            except Exception as exc:
                logger.error(f"[AttendanceService] Error syncing faculty payout for session #{locked_session.id}: {exc}", exc_info=True)

    logger.info(f"[AttendanceService] Session #{session_id} successfully finalized. Faculty: {faculty_minutes}m, 1:1 Student: {student_minutes}m.")
    return locked_session


def acquire_join_lock(session, user, role):
    """
    Enforces atomic start/join rules:
    - Faculty must start first before students can join.
    - If user is already inside meeting: raises ALREADY_JOINED.
    - If session completed / faculty left: raises SESSION_COMPLETED.
    - Sets is_in_meeting = True and logs JOINED event.
    """
    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session.id)

        if locked_session.status in [Session.COMPLETED, Session.CANCELLED, Session.NO_SHOW]:
            raise AttendanceServiceException(SESSION_COMPLETED, "This session has already ended or completed.")

        pa, _ = ParticipantAttendance.objects.select_for_update().get_or_create(
            session=locked_session,
            user=user,
            defaults={'role': role}
        )

        # Student check: Faculty MUST have started the session
        if role == 'student':
            if locked_session.status != Session.LIVE:
                raise AttendanceServiceException(
                    FACULTY_NOT_STARTED,
                    "The faculty has not started this live class yet. Please wait for the faculty to start."
                )

        # Faculty check: Cannot restart if already completed
        if role == 'faculty':
            if pa.status == ParticipantAttendance.STATUS_COMPLETED:
                raise AttendanceServiceException(
                    SESSION_COMPLETED,
                    "You have already ended or left this session. It cannot be restarted."
                )

        # Concurrency check: Cannot join if already in meeting
        if pa.is_in_meeting:
            raise AttendanceServiceException(
                ALREADY_JOINED,
                "You have already joined this meeting from another portal login or device."
            )

        # Acquire lock
        pa.is_in_meeting = True
        pa.status = ParticipantAttendance.STATUS_JOINED
        if not pa.first_joined_at:
            pa.first_joined_at = timezone.now()
        pa.save(update_fields=['is_in_meeting', 'status', 'first_joined_at', 'updated_at'])

        if role == 'faculty' and locked_session.status == Session.SCHEDULED:
            locked_session.status = Session.LIVE
            if not locked_session.actual_start_at:
                locked_session.actual_start_at = timezone.now()
            locked_session.save(update_fields=['status', 'actual_start_at', 'updated_at'])

            meeting = getattr(locked_session, 'zoom_meeting', None)
            if meeting:
                meeting.status = ZoomMeeting.LIVE
                if not meeting.started_at:
                    meeting.started_at = timezone.now()
                meeting.save(update_fields=['status', 'started_at', 'updated_at'])

        # Record portal join event in append-only log (upgraded in-place when Zoom webhook arrives)
        SessionAttendanceEvent.objects.create(
            session=locked_session,
            user=user,
            role=role,
            event_type=SessionAttendanceEvent.EVENT_JOINED,
            zoom_event_time=timezone.now(),
            user_name=f"{user.name} ({user.email})",
            email=user.email,
            raw_payload={"source": "portal_click"},
            is_unidentified=False
        )

    return pa


def reopen_session(session, admin_user, reason):
    """
    Admin-only safe fallback: reopens a session that was terminated early.
    """
    if not reason or not reason.strip():
        raise AttendanceServiceException("REASON_REQUIRED", "A reason is mandatory when reopening a session.")

    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session.id)
        if locked_session.status != Session.COMPLETED and not locked_session.is_finalized:
            raise AttendanceServiceException("NOT_COMPLETED", "Only completed sessions can be reopened.")

        locked_session.status = Session.LIVE
        locked_session.is_finalized = False
        locked_session.reopened_by = admin_user
        locked_session.reopened_at = timezone.now()
        locked_session.reopen_reason = reason.strip()
        locked_session.save(update_fields=[
            'status',
            'is_finalized',
            'reopened_by',
            'reopened_at',
            'reopen_reason',
            'updated_at'
        ])

        meeting = getattr(locked_session, 'zoom_meeting', None)
        if meeting:
            meeting.status = ZoomMeeting.LIVE
            meeting.save(update_fields=['status', 'updated_at'])

        # Unlock faculty
        faculty_pa = ParticipantAttendance.objects.filter(session=locked_session, role='faculty').first()
        if faculty_pa:
            faculty_pa.is_in_meeting = False
            faculty_pa.status = ParticipantAttendance.STATUS_NOT_JOINED
            faculty_pa.save(update_fields=['is_in_meeting', 'status', 'updated_at'])

        AttendanceAuditLog.objects.create(
            session=locked_session,
            actor=admin_user,
            action="REOPEN_SESSION",
            reason=reason.strip(),
            metadata={"previous_status": Session.COMPLETED}
        )

    return locked_session


def reset_participant_lock(session, target_user, admin_user, reason):
    """
    Admin-only action to unstick a user flagged as 'Already Joined'.
    """
    if not reason or not reason.strip():
        raise AttendanceServiceException("REASON_REQUIRED", "A reason is mandatory to reset an attendance lock.")

    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session.id)
        pa = ParticipantAttendance.objects.filter(session=locked_session, user=target_user).first()
        if not pa:
            raise AttendanceServiceException("NOT_FOUND", "Participant attendance record not found.")

        pa.is_in_meeting = False
        if locked_session.status == Session.LIVE:
            pa.status = ParticipantAttendance.STATUS_LEFT
        else:
            pa.status = ParticipantAttendance.STATUS_COMPLETED
        pa.save(update_fields=['is_in_meeting', 'status', 'updated_at'])

        AttendanceAuditLog.objects.create(
            session=locked_session,
            actor=admin_user,
            action="RESET_LOCK",
            reason=reason.strip(),
            target_user=target_user
        )

    return pa

