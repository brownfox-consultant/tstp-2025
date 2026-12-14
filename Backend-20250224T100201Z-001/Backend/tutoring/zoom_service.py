import logging
from datetime import timedelta
from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime

from tutoring.models import Session, SessionParticipant, CreditLedger, SessionMinutesAdjustment

logger = logging.getLogger(__name__)


def reconcile_session_zoom_duration(
    session,
    actual_duration=None,
    actual_start=None,
    actual_end=None,
    force=False,
    actor=None
):
    """
    Authoritative Zoom Actual Session Duration Tracking and Adjustment.

    1. Applies strictly to ONLINE sessions with a Zoom meeting. Offline sessions are unaffected.
    2. Idempotency: Ensures each session's actual duration is reconciled only once unless force=True.
    3. Authority: Treats duration reported by Zoom as authoritative.
    4. Comparison: Compares scheduled duration against Zoom actual duration.
    5. Sync:
       - If actual > scheduled: adds minutes to faculty payout, deducts additional credits from student balance.
       - If actual < scheduled: reduces faculty payout, refunds corresponding credits to student balance.
       - If actual == scheduled: no credit or payout adjustment required; records authoritative Zoom timing.
    6. Audit & History: Logs SessionMinutesAdjustment tagged as SOURCE_ZOOM_AUTO.
    """
    session_id = session.id if hasattr(session, 'id') else int(session)

    try:
        session_obj = Session.objects.select_related(
            'faculty',
            'course_subject__course',
            'course_subject__subject'
        ).get(id=session_id)
    except Session.DoesNotExist:
        logger.error(f"[ZoomReconciliation] Session #{session_id} not found.")
        return None

    # Only online sessions use Zoom tracking
    if session_obj.mode != Session.ONLINE:
        logger.info(f"[ZoomReconciliation] Session #{session_obj.id} is OFFLINE. Skipping Zoom reconciliation.")
        return session_obj

    # Idempotency guard: prevent duplicate reconciliations
    if session_obj.zoom_reconciled and not force:
        logger.info(f"[ZoomReconciliation] Session #{session_obj.id} is already Zoom reconciled. Skipping duplicate event.")
        return session_obj

    meeting = getattr(session_obj, 'zoom_meeting', None)
    if not meeting:
        from liveclass.models import ZoomMeeting
        meeting = ZoomMeeting.objects.filter(session=session_obj).first()

    # Parse timestamps if provided as strings
    if actual_start and isinstance(actual_start, str):
        actual_start = parse_datetime(actual_start)
    if actual_end and isinstance(actual_end, str):
        actual_end = parse_datetime(actual_end)

    resolved_duration = None
    if actual_duration is not None:
        try:
            val = int(actual_duration)
            if val > 0:
                resolved_duration = val
        except (ValueError, TypeError):
            pass

    # Fallback to Zoom API past meeting lookup if duration is not provided
    if resolved_duration is None and meeting and meeting.zoom_meeting_id:
        try:
            from liveclass.zoom.client import get_zoom_client
            client = get_zoom_client()
            past_info = client.get_past_meeting(meeting.zoom_meeting_id)
            if past_info:
                dur = past_info.get('duration') or past_info.get('total_minutes')
                if dur and int(dur) > 0:
                    resolved_duration = int(dur)
                if not actual_start and past_info.get('start_time'):
                    actual_start = parse_datetime(past_info.get('start_time'))
                if not actual_end and past_info.get('end_time'):
                    actual_end = parse_datetime(past_info.get('end_time'))
        except Exception as exc:
            logger.warning(f"[ZoomReconciliation] Could not fetch past meeting API for Session #{session_obj.id}: {exc}")

    # Fallback to meeting lifecycle timestamps if available
    if resolved_duration is None:
        st = actual_start or (meeting.started_at if meeting else None)
        et = actual_end or (meeting.ended_at if meeting else None)
        if st and et and et > st:
            resolved_duration = max(1, int(round((et - st).total_seconds() / 60)))

    if resolved_duration is None:
        logger.warning(f"[ZoomReconciliation] Unable to determine actual Zoom duration for Session #{session_obj.id}.")
        return session_obj

    scheduled_minutes = session_obj.scheduled_minutes
    if scheduled_minutes <= 0:
        if session_obj.start_at and session_obj.end_at:
            scheduled_minutes = max(15, int((session_obj.end_at - session_obj.start_at).total_seconds() / 60))
        else:
            scheduled_minutes = 60

    actual_minutes = int(resolved_duration)
    delta_minutes = actual_minutes - scheduled_minutes

    with transaction.atomic():
        locked_session = Session.objects.select_for_update().get(id=session_obj.id)
        if locked_session.zoom_reconciled and not force:
            return locked_session

        locked_session.actual_duration_minutes = actual_minutes
        if actual_start:
            locked_session.actual_start_at = actual_start
        if actual_end:
            locked_session.actual_end_at = actual_end
        locked_session.completed_minutes = actual_minutes
        locked_session.zoom_reconciled = True
        locked_session.zoom_reconciled_at = timezone.now()
        if locked_session.status != Session.COMPLETED:
            locked_session.status = Session.COMPLETED
        locked_session.save(update_fields=[
            'status',
            'actual_duration_minutes',
            'actual_start_at',
            'actual_end_at',
            'completed_minutes',
            'zoom_reconciled',
            'zoom_reconciled_at',
            'updated_at'
        ])

        if meeting:
            meeting_updates = []
            if actual_start and not meeting.started_at:
                meeting.started_at = actual_start
                meeting_updates.append('started_at')
            if actual_end and not meeting.ended_at:
                meeting.ended_at = actual_end
                meeting_updates.append('ended_at')
            if meeting.status != 'ENDED':
                meeting.status = 'ENDED'
                meeting_updates.append('status')
            if meeting_updates:
                meeting.updated_at = timezone.now()
                meeting_updates.append('updated_at')
                meeting.save(update_fields=meeting_updates)

        if delta_minutes != 0:
            sign_str = f"+{delta_minutes}" if delta_minutes > 0 else f"{delta_minutes}"
            reason_text = f"Automatic Zoom duration adjustment (Scheduled: {scheduled_minutes}m, Actual Zoom: {actual_minutes}m, Difference: {sign_str}m)"

            # 1. Audit log
            SessionMinutesAdjustment.objects.create(
                session=locked_session,
                previous_minutes=scheduled_minutes,
                updated_minutes=actual_minutes,
                reason=reason_text,
                adjustment_source=SessionMinutesAdjustment.SOURCE_ZOOM_AUTO,
                scheduled_minutes=scheduled_minutes,
                actual_minutes=actual_minutes,
                delta_minutes=delta_minutes,
                adjusted_by=actor
            )

            # 2. Student credit ledger synchronization
            booked_participants = locked_session.participants.filter(
                status=SessionParticipant.BOOKED
            ).select_related('student')

            for participant in booked_participants:
                student_user = participant.student
                if locked_session.session_type == Session.ONE_TO_ONE:
                    credits_delta = abs(delta_minutes)
                else:
                    if scheduled_minutes > 0 and participant.credits_charged > 0:
                        credits_delta = int(round((float(abs(delta_minutes)) / float(scheduled_minutes)) * float(participant.credits_charged)))
                    else:
                        credits_delta = abs(delta_minutes)

                if credits_delta > 0:
                    from tutoring.services import format_session_credit_description
                    minutes_detail = f"Actual: {actual_minutes} min, Scheduled: {scheduled_minutes} min"
                    if delta_minutes > 0:
                        # Extra time conducted: deduct additional credits
                        CreditLedger.objects.create(
                            student=student_user,
                            amount=-credits_delta,
                            entry_type=CreditLedger.SESSION_CHARGE,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Zoom Duration Adjustment ({sign_str}m)",
                                minutes_detail=minutes_detail,
                            ),
                            session=locked_session,
                            created_by=actor
                        )
                    else:
                        # Session shorter than scheduled: refund credits
                        CreditLedger.objects.create(
                            student=student_user,
                            amount=credits_delta,
                            entry_type=CreditLedger.REFUND,
                            reason=format_session_credit_description(
                                locked_session,
                                action=f"Zoom Duration Refund ({sign_str}m)",
                                minutes_detail=minutes_detail,
                            ),
                            session=locked_session,
                            created_by=actor
                        )

            # 3. Faculty payout synchronization
            if locked_session.faculty and locked_session.start_at:
                month_str = locked_session.start_at.strftime('%Y-%m')
                try:
                    from payouts.services import (
                        get_or_create_monthly_payout,
                        calculate_and_sync_payout,
                        sync_payout_earning_transaction,
                        recalculate_faculty_running_balances,
                    )
                    from payouts.models import FacultyPayout, FacultyPayoutAdjustment

                    payout = FacultyPayout.objects.filter(faculty=locked_session.faculty, month=month_str).first()
                    if not payout and locked_session.status == Session.COMPLETED:
                        payout = get_or_create_monthly_payout(locked_session.faculty, month_str)

                    if payout and payout.status != FacultyPayout.APPROVED:
                        prev_payout_amount = payout.amount
                        payout.manual_amount_override = None
                        calculate_and_sync_payout(payout)
                        sync_payout_earning_transaction(payout)
                        recalculate_faculty_running_balances(locked_session.faculty)

                        FacultyPayoutAdjustment.objects.create(
                            payout=payout,
                            session=locked_session,
                            adjustment_type=FacultyPayoutAdjustment.ADJUSTMENT_SESSION_MINUTES,
                            previous_minutes=scheduled_minutes,
                            updated_minutes=actual_minutes,
                            previous_amount=prev_payout_amount,
                            updated_amount=payout.amount,
                            reason=reason_text,
                            adjusted_by=actor
                        )
                except Exception as payout_err:
                    logger.error(f"[ZoomReconciliation] Error synchronizing faculty payout for session #{locked_session.id}: {payout_err}", exc_info=True)

    logger.info(f"[ZoomReconciliation] Successfully reconciled Session #{locked_session.id}: scheduled={scheduled_minutes}m, actual={actual_minutes}m, delta={delta_minutes}m.")
    return locked_session


def check_and_complete_online_session_from_zoom(session, force=False):
    """
    Online Sessions:
    Fetches actual meeting end time from Zoom API and automatically updates
    the session status to Completed once Zoom confirms the meeting has ended.

    Returns:
    (bool completed, Session session, dict or None zoom_info)
    """
    session_id = session.id if hasattr(session, 'id') else int(session)
    try:
        session_obj = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty'
        ).prefetch_related('participants__student').get(id=session_id)
    except Session.DoesNotExist:
        return False, None, None

    if session_obj.mode != Session.ONLINE:
        return False, session_obj, None

    if session_obj.status == Session.COMPLETED:
        return True, session_obj, None

    if session_obj.status not in [Session.SCHEDULED, Session.LIVE]:
        return False, session_obj, None

    meeting = getattr(session_obj, 'zoom_meeting', None)
    if not meeting:
        from liveclass.models import ZoomMeeting
        meeting = ZoomMeeting.objects.filter(session=session_obj).first()

    if not meeting or not meeting.zoom_meeting_id:
        return False, session_obj, None

    meeting_has_ended = False
    past_info = None
    actual_start = None
    actual_end = None
    actual_duration = None

    try:
        from liveclass.zoom.client import get_zoom_client
        client = get_zoom_client()
        past_info = client.get_past_meeting(meeting.zoom_meeting_id)
        if past_info and isinstance(past_info, dict):
            meeting_has_ended = True
            dur = past_info.get('duration') or past_info.get('total_minutes')
            if dur and int(dur) > 0:
                actual_duration = int(dur)
            if past_info.get('start_time'):
                actual_start = parse_datetime(past_info.get('start_time'))
            if past_info.get('end_time'):
                actual_end = parse_datetime(past_info.get('end_time'))
    except Exception as e:
        logger.debug(f"[ZoomCheck] Past meeting check for #{session_obj.id}: {e}")

    if not meeting_has_ended:
        try:
            from liveclass.zoom.client import get_zoom_client
            client = get_zoom_client()
            live_info = client.get_meeting(meeting.zoom_meeting_id)
            if live_info and isinstance(live_info, dict):
                zoom_status = str(live_info.get('status') or '').lower()
                if zoom_status == 'ended':
                    meeting_has_ended = True
        except Exception as e:
            logger.debug(f"[ZoomCheck] Live meeting check for #{session_obj.id}: {e}")

    if not meeting_has_ended and meeting.status == 'ENDED':
        meeting_has_ended = True
        actual_end = meeting.ended_at
        actual_start = meeting.started_at

    if not meeting_has_ended:
        return False, session_obj, None

    now = timezone.now()
    if not actual_end:
        if actual_start and actual_duration:
            actual_end = actual_start + timedelta(minutes=int(actual_duration))
        else:
            actual_end = meeting.ended_at or now

    # Update meeting model
    meeting_updates = ['status', 'updated_at']
    meeting.status = 'ENDED'
    if actual_end and not meeting.ended_at:
        meeting.ended_at = actual_end
        meeting_updates.append('ended_at')
    if actual_start and not meeting.started_at:
        meeting.started_at = actual_start
        meeting_updates.append('started_at')
    meeting.updated_at = now
    meeting.save(update_fields=meeting_updates)

    # Finalize attendance and mark session completed
    from liveclass.attendance_service import finalize_session_attendance
    try:
        finalized_session = finalize_session_attendance(
            session_obj,
            reason="zoom_confirmed_ended",
            actual_end=actual_end
        )
    except Exception as att_err:
        logger.error(f"[ZoomCheck] Error finalizing attendance for session #{session_obj.id}: {att_err}", exc_info=True)
        finalized_session = session_obj

    # Reconcile Zoom duration for credits & faculty payout
    try:
        reconciled_session = reconcile_session_zoom_duration(
            finalized_session,
            actual_duration=actual_duration,
            actual_start=actual_start,
            actual_end=actual_end,
            force=force
        )
    except Exception as rec_err:
        logger.error(f"[ZoomCheck] Error reconciling Zoom duration for session #{session_obj.id}: {rec_err}", exc_info=True)
        reconciled_session = finalized_session

    return True, reconciled_session, past_info


