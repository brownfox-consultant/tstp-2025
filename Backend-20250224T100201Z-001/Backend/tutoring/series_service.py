import uuid
from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone

from course_manager.models import CourseEnrollment, CourseSubjects, FacultyCourseSubject
from user_manager.models import StudentMetadata, User
from .constants import (
    GROUP_DURATION_CHOICES,
    INVALID_RECURRENCE,
    NOT_IN_SERIES,
    ONE_TO_ONE_DURATION_CHOICES,
    RECURRING_ALLOW_STUDENT,
    RECURRING_MIN_OCCURRENCES,
    SCOPE_NOT_ALLOWED,
    SERIES_CONFLICTS,
    SERIES_TOO_FEW,
)
from .models import (
    CreditLedger,
    Session,
    SessionParticipant,
    SessionSeries,
    SessionSeriesOccurrence,
)
from .recurrence import generate_occurrences
from .services import (
    FACULTY_NOT_MAPPED,
    INSUFFICIENT_CREDITS,
    NOT_ONE_TO_ONE,
    TutoringServiceException,
    _dispatch_series_cancelled,
    _dispatch_series_created,
    _dispatch_series_updated,
    _dispatch_session_scheduled,
    add_participant,
    calculate_group_session_credits_for_1to1,
    calculate_one_to_one_credits,
    cancel_session,
    get_balance,
    remove_participant,
    reschedule_session,
    validate_occurrence_checks,
    _resolve_topic_subtopic,
)


def _get_actor_role_name(user):
    if getattr(user, 'is_superuser', False):
        return 'admin'
    role_obj = getattr(user, 'role', None)
    return role_obj.name.lower() if (role_obj and getattr(role_obj, 'name', None)) else ''


def _is_student_allowed():
    return bool(getattr(settings, 'RECURRING_ALLOW_STUDENT', RECURRING_ALLOW_STUDENT))


def _resolve_and_validate_series_context(actor, data, lock_users=False):
    """
    Validates actor permissions, course_subject, faculty, student(s), enrollments,
    and per-occurrence credit charges. When `lock_users=True` (inside transaction.atomic),
    locks faculty and all student User rows in ascending ID order.
    """
    role_name = _get_actor_role_name(actor)
    session_type = data.get('session_type')
    if session_type not in (Session.ONE_TO_ONE, Session.GROUP):
        raise TutoringServiceException(INVALID_RECURRENCE, "session_type must be ONE_TO_ONE or GROUP.")

    mode = data.get('mode')
    if mode not in (Session.ONLINE, Session.OFFLINE):
        raise TutoringServiceException("INVALID_MODE", "Mode must be ONLINE or OFFLINE.")

    duration_minutes = int(data.get('duration_minutes') or 60)
    allowed_durs = ONE_TO_ONE_DURATION_CHOICES if session_type == Session.ONE_TO_ONE else GROUP_DURATION_CHOICES
    if duration_minutes not in allowed_durs:
        raise TutoringServiceException("INVALID_DURATION", f"Duration must be one of {allowed_durs} minutes.")

    override_availability = bool(data.get('override_availability', False))

    # Role permission matrix
    if role_name == 'admin':
        pass
    elif role_name == 'faculty':
        if override_availability:
            raise TutoringServiceException("FORBIDDEN", "Faculty cannot override availability.")
        req_fac_id = data.get('faculty_id')
        if req_fac_id and int(req_fac_id) != actor.id:
            raise TutoringServiceException("FORBIDDEN", "Faculty can only schedule recurring sessions for themselves.")
    elif role_name == 'student':
        if not _is_student_allowed():
            raise TutoringServiceException("FORBIDDEN", "Students are not permitted to create recurring series.")
        if session_type != Session.ONE_TO_ONE:
            raise TutoringServiceException("FORBIDDEN", "Students can only schedule 1 on 1 recurring series.")
        if override_availability:
            raise TutoringServiceException("FORBIDDEN", "Students cannot override availability.")
    else:
        raise TutoringServiceException("FORBIDDEN", "You do not have permission to manage recurring sessions.")

    course_subject_id = data.get('course_subject_id')
    try:
        cs = CourseSubjects.objects.select_related('course', 'subject').get(id=course_subject_id)
    except CourseSubjects.DoesNotExist:
        raise TutoringServiceException("INVALID_COURSE_SUBJECT", "Course-subject does not exist.")

    faculty_id = int(data.get('faculty_id')) if data.get('faculty_id') else (actor.id if role_name == 'faculty' else None)
    if not faculty_id:
        raise TutoringServiceException("INVALID_FACULTY", "faculty_id is required.")

    # Resolve target student IDs
    if session_type == Session.ONE_TO_ONE:
        raw_sid = data.get('student_id')
        if role_name == 'student':
            if raw_sid and int(raw_sid) != actor.id:
                raise TutoringServiceException("FORBIDDEN", "Students can only schedule for themselves.")
            student_ids = [actor.id]
        else:
            if not raw_sid:
                raise TutoringServiceException("INVALID_STUDENT", "student_id is required for 1 on 1 series.")
            student_ids = [int(raw_sid)]
    else:
        raw_sids = data.get('student_ids') or []
        student_ids = sorted({int(sid) for sid in raw_sids})

    lock_ids = sorted({faculty_id, *student_ids})
    if lock_users:
        users_map = {u.id: u for u in User.objects.select_for_update().filter(id__in=lock_ids)}
    else:
        users_map = {u.id: u for u in User.objects.filter(id__in=lock_ids)}

    faculty = users_map.get(faculty_id)
    if not faculty or not faculty.is_active or _get_actor_role_name(faculty) != 'faculty':
        raise TutoringServiceException(FACULTY_NOT_MAPPED, "Faculty is not active or does not have faculty role.")

    if not FacultyCourseSubject.objects.filter(faculty=faculty, course_subject=cs, faculty__is_active=True).exists():
        raise TutoringServiceException(FACULTY_NOT_MAPPED, "Selected faculty is not assigned to teach this course-subject.")

    student_users = []
    student_charges = {}  # student_id -> credits per occurrence

    for sid in student_ids:
        stu = users_map.get(sid)
        if not stu or not stu.is_active or _get_actor_role_name(stu) != 'student':
            raise TutoringServiceException("INVALID_STUDENT", f"Student #{sid} is invalid or inactive.")

        enrollment = CourseEnrollment.objects.filter(student=stu, course=cs.course).first()
        if session_type == Session.ONE_TO_ONE:
            if not enrollment or not enrollment.is_one_to_one:
                raise TutoringServiceException(
                    NOT_ONE_TO_ONE,
                    "Student is not enrolled with 1 on 1 tutoring privileges for this course."
                )
            student_charges[sid] = calculate_one_to_one_credits(duration_minutes)
        else:
            if not enrollment or (not enrollment.is_group and not enrollment.is_one_to_one):
                raise TutoringServiceException(
                    "NOT_ENROLLED",
                    f"Student {stu.name or stu.email} is not enrolled in {cs.course.name}."
                )
            if enrollment.is_one_to_one and not enrollment.is_group:
                student_charges[sid] = calculate_group_session_credits_for_1to1(duration_minutes)
            else:
                student_charges[sid] = 0

        student_users.append(stu)

    return {
        'role_name': role_name,
        'course_subject': cs,
        'faculty': faculty,
        'student_users': student_users,
        'student_charges': student_charges,
        'session_type': session_type,
        'mode': mode,
        'location': (data.get('location') or '').strip(),
        'duration_minutes': duration_minutes,
        'override_availability': override_availability,
    }


def _evaluate_series_occurrences(ctx, raw_occurrences):
    now = timezone.now()
    evaluated = []
    for occ in raw_occurrences:
        violations = validate_occurrence_checks(
            session_type=ctx['session_type'],
            mode=ctx['mode'],
            faculty=ctx['faculty'],
            course_subject=ctx['course_subject'],
            student_users=ctx['student_users'],
            start_at=occ['start_at'],
            end_at=occ['end_at'],
            duration_minutes=ctx['duration_minutes'],
            override_availability=ctx['override_availability'],
            include_group_details=False,
            now=now,
        )
        codes = list(dict.fromkeys(v['code'] for v in violations))
        messages = [v['message'] for v in violations]
        evaluated.append({
            'sequence': occ['sequence'],
            'date': occ['date'],
            'start_at': occ['start_at'],
            'end_at': occ['end_at'],
            'adjusted_from_day': occ.get('adjusted_from_day'),
            'status': 'CONFLICT' if violations else 'OK',
            'violations': codes,
            'messages': messages,
        })
    return evaluated


def preview_series(actor, data):
    """
    Read-only preview of a recurring series. Performs zero database writes.
    """
    ctx = _resolve_and_validate_series_context(actor, data, lock_users=False)
    conflict_policy = (data.get('conflict_policy') or 'FAIL').upper()
    if conflict_policy not in ('FAIL', 'SKIP'):
        raise TutoringServiceException(INVALID_RECURRENCE, "conflict_policy must be FAIL or SKIP.")

    raw_occurrences = generate_occurrences(
        frequency=data.get('frequency'),
        start_date=data.get('start_date'),
        start_time=data.get('start_time'),
        end_type=data.get('end_type'),
        duration_minutes=ctx['duration_minutes'],
        weekdays=data.get('weekdays'),
        month_day=data.get('month_day'),
        month_days=data.get('month_days'),
        month_day_mode=data.get('month_day_mode', 'SPECIFIC_DATES'),
        monthly_day_policy=data.get('monthly_day_policy', 'LAST_DAY'),
        month_week_ordinal=data.get('month_week_ordinal'),
        end_date=data.get('end_date'),
        occurrences_requested=data.get('occurrences_requested'),
        interval=data.get('interval', 1),
    )

    evaluated = _evaluate_series_occurrences(ctx, raw_occurrences)
    ok_count = sum(1 for e in evaluated if e['status'] == 'OK')
    conflict_count = len(evaluated) - ok_count
    billable_count = ok_count if conflict_policy == 'SKIP' else len(evaluated)

    credit_summary = []
    total_credits_per_occurrence = sum(ctx['student_charges'].values())
    total_credits = total_credits_per_occurrence * billable_count

    for stu in ctx['student_users']:
        per_occ = ctx['student_charges'].get(stu.id, 0)
        required = per_occ * billable_count
        balance = get_balance(stu)
        credit_summary.append({
            'student_id': stu.id,
            'name': stu.name or stu.email,
            'required': required,
            'balance': balance,
            'ok': balance >= required,
        })

    return {
        'occurrences': [
            {
                'sequence': e['sequence'],
                'date': e['date'].isoformat(),
                'start_at': e['start_at'].isoformat(),
                'end_at': e['end_at'].isoformat(),
                'adjusted_from_day': e.get('adjusted_from_day'),
                'status': e['status'],
                'violations': e['violations'],
                'messages': e['messages'],
            }
            for e in evaluated
        ],
        'counts': {
            'total': len(evaluated),
            'ok': ok_count,
            'conflict': conflict_count,
        },
        'total_credits_per_occurrence': total_credits_per_occurrence,
        'total_credits': total_credits,
        'credit_summary': credit_summary,
    }


def create_series(actor, data):
    """
    Atomically creates a SessionSeries and all valid Session / SessionParticipant / CreditLedger
    and SessionSeriesOccurrence rows inside a single transaction.atomic() block.
    """
    conflict_policy = (data.get('conflict_policy') or 'SKIP').upper()
    if conflict_policy not in ('FAIL', 'SKIP'):
        raise TutoringServiceException(INVALID_RECURRENCE, "conflict_policy must be FAIL or SKIP.")

    raw_occurrences = generate_occurrences(
        frequency=data.get('frequency'),
        start_date=data.get('start_date'),
        start_time=data.get('start_time'),
        end_type=data.get('end_type'),
        duration_minutes=int(data.get('duration_minutes') or 60),
        weekdays=data.get('weekdays'),
        month_day=data.get('month_day'),
        month_days=data.get('month_days'),
        month_day_mode=data.get('month_day_mode', 'SPECIFIC_DATES'),
        monthly_day_policy=data.get('monthly_day_policy', 'LAST_DAY'),
        month_week_ordinal=data.get('month_week_ordinal'),
        end_date=data.get('end_date'),
        occurrences_requested=data.get('occurrences_requested'),
        interval=data.get('interval', 1),
    )

    with transaction.atomic():
        ctx = _resolve_and_validate_series_context(actor, data, lock_users=True)
        evaluated = _evaluate_series_occurrences(ctx, raw_occurrences)

        conflicts = [e for e in evaluated if e['status'] == 'CONFLICT']
        if conflict_policy == 'FAIL' and conflicts:
            raise TutoringServiceException(
                SERIES_CONFLICTS,
                f"{len(conflicts)} occurrence(s) have scheduling conflicts.",
                extra_data={
                    'conflicts': [
                        {
                            'sequence': c['sequence'],
                            'date': c['date'].isoformat(),
                            'start_at': c['start_at'].isoformat(),
                            'violations': c['violations'],
                            'messages': c['messages'],
                        }
                        for c in conflicts
                    ]
                }
            )

        valid_occurrences = [e for e in evaluated if e['status'] == 'OK']
        skipped_dates = [e['date'] for e in conflicts]

        if len(valid_occurrences) < RECURRING_MIN_OCCURRENCES:
            raise TutoringServiceException(
                SERIES_TOO_FEW,
                f"At least {RECURRING_MIN_OCCURRENCES} conflict-free occurrences are required (got {len(valid_occurrences)}).",
                extra_data={'ok_count': len(valid_occurrences), 'skipped_count': len(skipped_dates)}
            )

        # Validate per-occurrence credit balances up front so a failure rolls back 100% cleanly
        for stu in ctx['student_users']:
            per_occ = ctx['student_charges'].get(stu.id, 0)
            if per_occ <= 0:
                continue
            bal = get_balance(stu)
            total_req = per_occ * len(valid_occurrences)
            if bal < total_req:
                # Identify the first failing occurrence index
                first_failing_seq = valid_occurrences[min(bal // per_occ, len(valid_occurrences) - 1)]['sequence']
                raise TutoringServiceException(
                    INSUFFICIENT_CREDITS,
                    f"Student {stu.name or stu.email} has insufficient credits for occurrence #{first_failing_seq}. Required total: {total_req}, available: {bal}.",
                    extra_data={
                        'student_id': stu.id,
                        'sequence': first_failing_seq,
                        'required': total_req,
                        'available': bal,
                    }
                )

        cs = ctx['course_subject']
        faculty = ctx['faculty']
        series_title = (data.get('title') or '').strip()
        topic_obj, subtopic_obj = _resolve_topic_subtopic(
            cs,
            topic_id=data.get('topic_id'),
            subtopic_id=data.get('subtopic_id'),
        )

        month_day_mode = data.get('month_day_mode', SessionSeries.MONTH_DAY_SPECIFIC_DATES)
        month_days = sorted({
            int(day) for day in (
                data.get('month_days')
                or ([data['month_day']] if data.get('month_day') is not None else [])
            )
        })
        if data['frequency'] == SessionSeries.MONTHLY and data.get('month_week_ordinal') is None:
            legacy_month_day = 31 if month_day_mode == SessionSeries.MONTH_DAY_LAST_DAY else (
                int(data.get('month_day') or month_days[0])
            )
            stored_month_days = [] if month_day_mode == SessionSeries.MONTH_DAY_LAST_DAY else month_days
        else:
            legacy_month_day = None
            stored_month_days = []

        series = SessionSeries.objects.create(
            created_by=actor,
            faculty=faculty,
            course_subject=cs,
            title=series_title,
            topic=topic_obj,
            subtopic=subtopic_obj,
            session_type=ctx['session_type'],
            mode=ctx['mode'],
            location=ctx['location'],
            duration_minutes=ctx['duration_minutes'],
            frequency=data['frequency'],
            interval=max(1, int(data.get('interval') or 1)),
            weekdays=sorted({int(w) for w in (data.get('weekdays') or [])}) if (data['frequency'] == SessionSeries.WEEKLY or data.get('month_week_ordinal') is not None) else [],
            month_day=legacy_month_day,
            month_days=stored_month_days,
            month_day_mode=month_day_mode,
            monthly_day_policy=data.get('monthly_day_policy', SessionSeries.MONTHLY_DAY_POLICY_LAST_DAY),
            month_week_ordinal=int(data['month_week_ordinal']) if (data['frequency'] == SessionSeries.MONTHLY and data.get('month_week_ordinal') is not None) else None,
            start_date=data['start_date'],
            start_time=data['start_time'],
            end_type=data['end_type'],
            end_date=data.get('end_date') if data['end_type'] == SessionSeries.END_DATE else None,
            occurrences_requested=int(data['occurrences_requested']) if data['end_type'] == SessionSeries.COUNT else None,
            skipped_dates=skipped_dates,
            status=SessionSeries.ACTIVE,
        )

        created_session_ids = []
        session_label = "1 on 1 Session" if ctx['session_type'] == Session.ONE_TO_ONE else "Group Session"

        for seq_idx, occ in enumerate(valid_occurrences, start=1):
            session = Session.objects.create(
                course_subject=cs,
                title=series_title,
                topic=topic_obj,
                subtopic=subtopic_obj,
                faculty=faculty,
                session_type=ctx['session_type'],
                mode=ctx['mode'],
                location=ctx['location'],
                start_at=occ['start_at'],
                end_at=occ['end_at'],
                status=Session.SCHEDULED,
                created_by=actor,
            )
            SessionSeriesOccurrence.objects.create(
                series=series,
                session=session,
                sequence=seq_idx,
                original_start_at=occ['start_at'],
            )

            for stu in ctx['student_users']:
                charge_amt = ctx['student_charges'].get(stu.id, 0)
                SessionParticipant.objects.create(
                    session=session,
                    student=stu,
                    status=SessionParticipant.BOOKED,
                    credits_charged=charge_amt,
                )
                if charge_amt > 0:
                    from .services import format_session_credit_description
                    CreditLedger.objects.create(
                        student=stu,
                        amount=-charge_amt,
                        entry_type=CreditLedger.SESSION_CHARGE,
                        reason=format_session_credit_description(
                            session,
                            minutes=ctx['duration_minutes'],
                            series_seq=seq_idx,
                            series_total=len(valid_occurrences),
                        ),
                        session=session,
                        created_by=actor,
                    )

            created_session_ids.append(session.id)

        def _post_commit(s_ids=created_session_ids, act=actor, ser_id=series.id):
            for sid in s_ids:
                _dispatch_session_scheduled(
                    sid,
                    actor=act,
                    event_id=uuid.uuid4().hex,
                    source='series',
                    series_id=ser_id,
                )
            _dispatch_series_created(ser_id, actor=act, event_id=uuid.uuid4().hex)

        transaction.on_commit(_post_commit)
        return series


def _can_user_view_series(user, series):
    role_name = _get_actor_role_name(user)
    if role_name == 'admin':
        return True
    if role_name == 'faculty':
        return series.faculty_id == user.id
    if role_name == 'student':
        return SessionParticipant.objects.filter(
            session__series_link__series=series,
            student=user
        ).exists()
    if role_name == 'parent':
        child_ids = list(StudentMetadata.objects.filter(
            Q(father=user) | Q(mother=user)
        ).values_list('student_id', flat=True))
        return SessionParticipant.objects.filter(
            session__series_link__series=series,
            student_id__in=child_ids
        ).exists()
    return False


def lookup_series_for_sessions(user, session_ids):
    """
    Returns {str(session_id): {'series_id': int, 'sequence': int, 'total': int}}
    for sessions the caller is permitted to view (single query, no N+1).
    """
    if not session_ids:
        return {}

    role_name = _get_actor_role_name(user)
    qs = SessionSeriesOccurrence.objects.filter(session_id__in=session_ids).select_related('series').annotate(
        total_occurrences=Count('series__occurrences')
    )

    if role_name == 'admin':
        pass
    elif role_name == 'faculty':
        qs = qs.filter(session__faculty=user)
    elif role_name == 'student':
        qs = qs.filter(session__participants__student=user)
    elif role_name == 'parent':
        child_ids = list(StudentMetadata.objects.filter(
            Q(father=user) | Q(mother=user)
        ).values_list('student_id', flat=True))
        qs = qs.filter(session__participants__student_id__in=child_ids)
    else:
        return {}

    qs = qs.distinct()
    occ_list = list(qs)
    series_ids = {occ.series_id for occ in occ_list}
    sched_seqs = {}
    if series_ids:
        for sid, seq in SessionSeriesOccurrence.objects.filter(
            series_id__in=series_ids,
            session__status=Session.SCHEDULED,
        ).values_list('series_id', 'sequence'):
            sched_seqs.setdefault(sid, []).append(seq)

    from notification_manager.session_email_rules import format_series_pattern

    result = {}
    for occ in occ_list:
        rem = sum(1 for s_seq in sched_seqs.get(occ.series_id, ()) if s_seq >= occ.sequence)
        ser = occ.series
        result[str(occ.session_id)] = {
            'series_id': occ.series_id,
            'sequence': occ.sequence,
            'total': occ.total_occurrences,
            'remaining_scheduled': rem,
            'frequency': ser.frequency,
            'start_date': ser.start_date.isoformat() if ser.start_date else None,
            'end_date': ser.end_date.isoformat() if ser.end_date else None,
            'duration_minutes': ser.duration_minutes,
            'pattern_label': format_series_pattern(ser),
        }
    return result


def _normalize_scope(scope, default='THIS'):
    s = (scope or default).upper()
    if s in ('THIS', 'THIS_ONLY'):
        return 'THIS'
    if s == 'THIS_AND_FUTURE':
        return 'THIS_AND_FUTURE'
    raise TutoringServiceException(SCOPE_NOT_ALLOWED, f"Invalid scope '{scope}'. Must be THIS or THIS_AND_FUTURE.")


def _get_target_occurrences(session, scope):
    occ = SessionSeriesOccurrence.objects.select_related('series').filter(session=session).first()
    if not occ:
        raise TutoringServiceException(NOT_IN_SERIES, "This session is not part of a recurring series.")
    future_occs = list(
        SessionSeriesOccurrence.objects.filter(
            series=occ.series,
            sequence__gte=occ.sequence,
            session__status=Session.SCHEDULED,
        ).select_related('session').order_by('sequence')
    )
    return occ, future_occs


def cancel_series_scope(actor, session, scope='THIS', reason=""):
    norm_scope = _normalize_scope(scope)
    if norm_scope == 'THIS':
        cancelled_sess, _ = cancel_session(actor, session, reason=reason)
        return {'session': cancelled_sess, 'affected_count': 1, 'series_cancelled': False}

    with transaction.atomic():
        occ, target_occs = _get_target_occurrences(session, norm_scope)
        series = SessionSeries.objects.select_for_update().get(id=occ.series_id)

        if not target_occs:
            return {'session': session, 'affected_count': 0, 'series_cancelled': series.status == SessionSeries.CANCELLED}

        last_cancelled = None
        for t_occ in target_occs:
            last_cancelled, _ = cancel_session(
                actor,
                t_occ.session,
                reason=reason,
                source='series',
                series_id=series.id,
            )

        remaining = SessionSeriesOccurrence.objects.filter(
            series=series,
            session__status=Session.SCHEDULED,
        ).exists()
        series_marked_cancelled = False
        if not remaining and series.status != SessionSeries.CANCELLED:
            series.status = SessionSeries.CANCELLED
            series.cancelled_at = timezone.now()
            series.cancelled_by = actor
            series.save(update_fields=['status', 'cancelled_at', 'cancelled_by', 'updated_at'])
            series_marked_cancelled = True

        affected_count = len(target_occs)
        transaction.on_commit(
            lambda ser_id=series.id, act=actor, sc=norm_scope, cnt=affected_count, rsn=reason, eid=uuid.uuid4().hex:
                _dispatch_series_cancelled(ser_id, actor=act, scope=sc, affected_count=cnt, reason=rsn, event_id=eid)
        )
        return {'session': last_cancelled, 'affected_count': affected_count, 'series_cancelled': series_marked_cancelled}


def add_participant_series_scope(actor, session, student, scope='THIS', credits=None):
    norm_scope = _normalize_scope(scope)
    if norm_scope == 'THIS':
        return {'participant': add_participant(actor, session, student, credits=credits), 'affected_count': 1}

    stu_id = student.id if hasattr(student, 'id') else int(student)
    with transaction.atomic():
        occ, target_occs = _get_target_occurrences(session, norm_scope)
        series = occ.series
        last_part = None
        added_count = 0
        for t_occ in target_occs:
            already = SessionParticipant.objects.filter(
                session=t_occ.session, student_id=stu_id, status=SessionParticipant.BOOKED
            ).exists()
            if already:
                continue
            last_part = add_participant(
                actor, t_occ.session, stu_id, credits=None, source='series', series_id=series.id
            )
            added_count += 1

        if added_count > 0:
            transaction.on_commit(
                lambda ser_id=series.id, act=actor, sc=norm_scope, cnt=added_count, st_id=stu_id, eid=uuid.uuid4().hex:
                    _dispatch_series_updated(
                        ser_id, actor=act, scope=sc,
                        changes={'participant_added': stu_id},
                        affected_count=cnt, affected_student_id=st_id, event_id=eid
                    )
            )
        return {'participant': last_part, 'affected_count': added_count}


def remove_participant_series_scope(actor, session, student, scope='THIS'):
    norm_scope = _normalize_scope(scope)
    if norm_scope == 'THIS':
        return {'participant': remove_participant(actor, session, student), 'affected_count': 1}

    stu_id = student.id if hasattr(student, 'id') else int(student)
    with transaction.atomic():
        occ, target_occs = _get_target_occurrences(session, norm_scope)
        series = occ.series
        last_part = None
        removed_count = 0
        for t_occ in target_occs:
            is_booked = SessionParticipant.objects.filter(
                session=t_occ.session, student_id=stu_id, status=SessionParticipant.BOOKED
            ).exists()
            if not is_booked:
                continue
            last_part = remove_participant(
                actor, t_occ.session, stu_id, source='series', series_id=series.id
            )
            removed_count += 1

        if removed_count > 0:
            transaction.on_commit(
                lambda ser_id=series.id, act=actor, sc=norm_scope, cnt=removed_count, st_id=stu_id, eid=uuid.uuid4().hex:
                    _dispatch_series_updated(
                        ser_id, actor=act, scope=sc,
                        changes={'participant_removed': stu_id},
                        affected_count=cnt, affected_student_id=st_id, event_id=eid
                    )
            )
        return {'participant': last_part, 'affected_count': removed_count}


def reschedule_series_scope(
    actor,
    session_id,
    start_at,
    scope='THIS',
    mode=None,
    location=None,
    duration_minutes=None,
    override_availability=False,
    faculty_id=None,
    credit_adjustment_mode="apply",
    custom_credit_adjustments=None,
    title=None,
    topic_id=None,
    subtopic_id=None,
    update_topic_fields=False,
):
    norm_scope = _normalize_scope(scope)
    if norm_scope == 'THIS':
        return {
            'session': reschedule_session(
                actor=actor,
                session_id=session_id,
                start_at=start_at,
                mode=mode,
                location=location,
                duration_minutes=duration_minutes,
                override_availability=override_availability,
                faculty_id=faculty_id,
                credit_adjustment_mode=credit_adjustment_mode,
                custom_credit_adjustments=custom_credit_adjustments,
                title=title,
                topic_id=topic_id,
                subtopic_id=subtopic_id,
                update_topic_fields=update_topic_fields,
            ),
            'affected_count': 1,
        }

    sess_id = session_id.id if hasattr(session_id, 'id') else int(session_id)
    try:
        anchor_session = Session.objects.get(id=sess_id)
    except Session.DoesNotExist:
        raise TutoringServiceException("NOT_FOUND", "Session does not exist.")

    if timezone.is_naive(start_at):
        start_at = timezone.make_aware(start_at, timezone.get_current_timezone())

    time_delta = start_at - anchor_session.start_at

    with transaction.atomic():
        occ, target_occs = _get_target_occurrences(anchor_session, norm_scope)
        series = occ.series

        last_updated = None
        for t_occ in target_occs:
            new_occ_start = t_occ.session.start_at + time_delta
            last_updated = reschedule_session(
                actor=actor,
                session_id=t_occ.session_id,
                start_at=new_occ_start,
                mode=mode,
                location=location,
                duration_minutes=duration_minutes,
                override_availability=override_availability,
                faculty_id=faculty_id,
                credit_adjustment_mode=credit_adjustment_mode,
                custom_credit_adjustments=custom_credit_adjustments,
                source='series',
                series_id=series.id,
                title=title,
                topic_id=topic_id,
                subtopic_id=subtopic_id,
                update_topic_fields=update_topic_fields,
            )

        affected_count = len(target_occs)
        if affected_count > 0:
            changes = {}
            if time_delta.total_seconds() != 0:
                changes['time_shifted'] = True
            if mode and mode != series.mode:
                changes['mode'] = mode
            if location is not None:
                changes['location'] = location
            if duration_minutes is not None:
                changes['duration_minutes'] = duration_minutes

            transaction.on_commit(
                lambda ser_id=series.id, act=actor, sc=norm_scope, cnt=affected_count, ch=changes, eid=uuid.uuid4().hex:
                    _dispatch_series_updated(ser_id, actor=act, scope=sc, changes=ch, affected_count=cnt, event_id=eid)
            )
        return {'session': last_updated or anchor_session, 'affected_count': affected_count}

