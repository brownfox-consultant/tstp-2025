import logging
from django.conf import settings
from django.dispatch import receiver
from tutoring.signals import session_scheduled, session_cancelled, session_rescheduled
from tutoring.models import Session
from liveclass.tasks import create_zoom_meeting_task, delete_zoom_meeting_task, handle_session_rescheduled_task

logger = logging.getLogger(__name__)


from datetime import timedelta
from django.utils import timezone
from tutoring.constants import ZOOM_PRECREATE_DAYS

@receiver(session_scheduled)
def handle_session_scheduled(sender, session, **kwargs):
    """
    Triggered via transaction.on_commit after a session is booked/scheduled.
    Enqueues Zoom meeting creation for ONLINE sessions when feature enabled.
    For recurring series occurrences, only pre-create Zoom meetings within ZOOM_PRECREATE_DAYS.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    if session.mode == Session.ONLINE and session.status == Session.SCHEDULED:
        if kwargs.get('source') == 'series':
            precreate_days = getattr(settings, 'ZOOM_PRECREATE_DAYS', ZOOM_PRECREATE_DAYS)
            horizon = timezone.now() + timedelta(days=precreate_days)
            if session.start_at > horizon:
                return
        create_zoom_meeting_task.delay(session.id)


@receiver(session_cancelled)
def handle_session_cancelled(sender, session, **kwargs):
    """
    Triggered via transaction.on_commit after a session is cancelled.
    Enqueues Zoom meeting deletion when feature enabled.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    delete_zoom_meeting_task.delay(session.id)


@receiver(session_rescheduled)
def handle_session_rescheduled(sender, session, old_start_at=None, old_mode=None, **kwargs):
    """
    Triggered via transaction.on_commit after a session is rescheduled.
    Updates or recreates Zoom meeting for ONLINE sessions.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    handle_session_rescheduled_task.delay(session.id, old_mode=old_mode)
