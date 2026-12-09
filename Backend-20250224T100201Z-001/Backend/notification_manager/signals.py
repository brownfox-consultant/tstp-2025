import uuid
import logging
from django.dispatch import receiver
from django.conf import settings
from tutoring.signals import (
    session_scheduled,
    session_cancelled,
    session_rescheduled,
    participant_added,
    participant_removed,
    session_request_created,
    session_request_decided,
    series_created,
    series_updated,
    series_cancelled,
)
from .session_email_tasks import dispatch_session_event_task, dispatch_series_event_task

logger = logging.getLogger(__name__)


@receiver(session_scheduled)
def handle_session_scheduled(sender, session, actor=None, event_id=None, source=None, **kwargs):
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False) or source == 'series':
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        sess_type = getattr(session, 'session_type', 'ONE_TO_ONE')
        event_type = "SESSION_GROUP_SCHEDULED" if sess_type == "GROUP" else "SESSION_BOOKED_ONE_TO_ONE"

        dispatch_session_event_task.delay(
            event_type=event_type,
            event_id=e_id,
            actor_id=actor_id,
            session_id=session.id,
            source=source or ("GROUP_CREATION" if sess_type == "GROUP" else "BOOK_ONE_TO_ONE"),
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for scheduled event: {e}")


@receiver(session_cancelled)
def handle_session_cancelled(sender, session, actor=None, event_id=None, source=None, reason=None, **kwargs):
    if source == 'series':
        return
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="SESSION_CANCELLED",
            event_id=e_id,
            actor_id=actor_id,
            session_id=session.id,
            source=source or "CANCEL_SESSION",
            reason=reason,
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for cancelled event: {e}")


@receiver(session_request_created)
def handle_session_request_created(sender, request, actor=None, event_id=None, **kwargs):
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="SESSION_REQUEST_RAISED",
            event_id=e_id,
            actor_id=actor_id,
            request_id=request.id,
            source="REQUEST_RAISED",
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for request created event: {e}")


@receiver(session_request_decided)
def handle_session_request_decided(sender, request, actor=None, decision=None, event_id=None, **kwargs):
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="SESSION_REQUEST_DECIDED",
            event_id=e_id,
            actor_id=actor_id,
            request_id=request.id,
            decision=decision or getattr(request, 'status', 'DECIDED'),
            source="REQUEST_DECIDED",
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for request decided event: {e}")


@receiver(session_rescheduled)
def handle_session_rescheduled(sender, session, actor=None, event_id=None, source=None, changes=None, **kwargs):
    if source == 'series':
        return
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="SESSION_UPDATED",
            event_id=e_id,
            actor_id=actor_id,
            session_id=session.id,
            source=source or "RESCHEDULE",
            changes=changes,
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for rescheduled event: {e}")


@receiver(participant_added)
def handle_participant_added(sender, session, student, actor=None, event_id=None, source=None, **kwargs):
    if source == 'series':
        return
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        # Suppress if part of group creation or request approval
        if source in ("GROUP_CREATION", "SESSION_REQUEST_APPROVAL"):
            return
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="GROUP_PARTICIPANT_ADDED",
            event_id=e_id,
            actor_id=actor_id,
            session_id=session.id,
            student_id=student.id,
            source=source,
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for participant added event: {e}")


@receiver(participant_removed)
def handle_participant_removed(sender, session, student, actor=None, event_id=None, source=None, **kwargs):
    if source == 'series':
        return
    if not getattr(settings, 'SESSION_EMAILS_ENABLED', False):
        return
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_session_event_task.delay(
            event_type="GROUP_PARTICIPANT_REMOVED",
            event_id=e_id,
            actor_id=actor_id,
            session_id=session.id,
            student_id=student.id,
            source=source,
        )
    except Exception as e:
        logger.warning(f"Could not queue session email for participant removed event: {e}")


@receiver(series_created)
def handle_series_created(sender, series, actor=None, event_id=None, **kwargs):
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_series_event_task.delay(
            event_type="SERIES_SCHEDULED",
            event_id=e_id,
            series_id=series.id,
            actor_id=actor_id,
        )
    except Exception as e:
        logger.warning(f"Could not queue series notification for series_created: {e}")


@receiver(series_updated)
def handle_series_updated(sender, series, actor=None, event_id=None, changes=None, affected_session_ids=None, **kwargs):
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_series_event_task.delay(
            event_type="SERIES_UPDATED",
            event_id=e_id,
            series_id=series.id,
            actor_id=actor_id,
            changes=changes,
            affected_session_ids=affected_session_ids,
        )
    except Exception as e:
        logger.warning(f"Could not queue series notification for series_updated: {e}")


@receiver(series_cancelled)
def handle_series_cancelled(sender, series, actor=None, event_id=None, reason=None, affected_session_ids=None, total_refunded=None, **kwargs):
    try:
        e_id = event_id or uuid.uuid4().hex
        actor_id = getattr(actor, 'id', None)
        dispatch_series_event_task.delay(
            event_type="SERIES_CANCELLED",
            event_id=e_id,
            series_id=series.id,
            actor_id=actor_id,
            reason=reason,
            affected_session_ids=affected_session_ids,
            total_refunded=total_refunded,
        )
    except Exception as e:
        logger.warning(f"Could not queue series notification for series_cancelled: {e}")
