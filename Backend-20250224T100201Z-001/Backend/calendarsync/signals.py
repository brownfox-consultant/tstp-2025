import logging
from django.conf import settings
from django.dispatch import receiver

logger = logging.getLogger(__name__)


def is_calendarsync_enabled():
    return bool(getattr(settings, 'CALENDARSYNC_ENABLED', False))


def register_signal_handlers():
    """
    Called from CalendarSyncConfig.ready() to attach signal listeners to tutoring events.
    """
    try:
        from tutoring.signals import (
            session_scheduled,
            session_cancelled,
            session_rescheduled,
            participant_added,
            participant_removed,
            session_changed,
        )
    except ImportError:
        logger.warning("tutoring app signals not available for calendarsync.")
        return

    def _series_countdown(session, **kwargs):
        if kwargs.get('source') != 'series':
            return 0
        try:
            seq = session.series_link.sequence
            return max(0, (int(seq) - 1) * 2)
        except Exception:
            return 0

    @receiver(session_scheduled)
    def on_session_scheduled(sender, session, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_session_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_session_event_task.apply_async(args=[session.id], kwargs={'action': 'upsert'}, countdown=countdown)
            else:
                sync_session_event_task.delay(session.id, action='upsert')
        except Exception as e:
            logger.warning(f"Could not queue sync_session_event_task on session_scheduled: {e}")

    @receiver(session_cancelled)
    def on_session_cancelled(sender, session, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_session_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_session_event_task.apply_async(args=[session.id], kwargs={'action': 'delete'}, countdown=countdown)
            else:
                sync_session_event_task.delay(session.id, action='delete')
        except Exception as e:
            logger.warning(f"Could not queue sync_session_event_task on session_cancelled: {e}")

    @receiver(session_rescheduled)
    def on_session_rescheduled(sender, session, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_session_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_session_event_task.apply_async(args=[session.id], kwargs={'action': 'upsert'}, countdown=countdown)
            else:
                sync_session_event_task.delay(session.id, action='upsert')
        except Exception as e:
            logger.warning(f"Could not queue sync_session_event_task on session_rescheduled: {e}")

    @receiver(session_changed)
    def on_session_changed(sender, session, reason=None, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_session_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_session_event_task.apply_async(args=[session.id], kwargs={'action': 'upsert'}, countdown=countdown)
            else:
                sync_session_event_task.delay(session.id, action='upsert')
        except Exception as e:
            logger.warning(f"Could not queue sync_session_event_task on session_changed: {e}")

    @receiver(participant_added)
    def on_participant_added(sender, session, student, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_participant_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_participant_event_task.apply_async(args=[session.id, student.id], kwargs={'action': 'upsert'}, countdown=countdown)
            else:
                sync_participant_event_task.delay(session.id, student.id, action='upsert')
        except Exception as e:
            logger.warning(f"Could not queue sync_participant_event_task on participant_added: {e}")

    @receiver(participant_removed)
    def on_participant_removed(sender, session, student, **kwargs):
        if not is_calendarsync_enabled():
            return
        try:
            from .tasks import sync_participant_event_task
            countdown = _series_countdown(session, **kwargs)
            if countdown > 0:
                sync_participant_event_task.apply_async(args=[session.id, student.id], kwargs={'action': 'delete'}, countdown=countdown)
            else:
                sync_participant_event_task.delay(session.id, student.id, action='delete')
        except Exception as e:
            logger.warning(f"Could not queue sync_participant_event_task on participant_removed: {e}")
