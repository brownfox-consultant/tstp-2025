import logging
import random
from datetime import timedelta
from django.apps import apps
from django.conf import settings
from django.utils import timezone
from celery import shared_task

from .constants import (
    CONN_CONNECTED,
    CONN_NEEDS_RECONNECT,
    CONN_DISCONNECTED,
    EVENT_PENDING,
    EVENT_SYNCED,
    EVENT_FAILED,
    EVENT_USER_DELETED,
    EVENT_REMOVED,
    DEFAULT_BACKFILL_DAYS,
)
from .client import (
    get_google_calendar_client,
    GoogleCalendarAuthError,
    GoogleCalendarNotFoundError,
    GoogleCalendarRateLimitError,
    GoogleCalendarAPIError,
)
from .payload import build_calendar_event_payload, compute_content_hash
from .encryption import decrypt_token

logger = logging.getLogger(__name__)


def is_calendarsync_enabled():
    return bool(getattr(settings, 'CALENDARSYNC_ENABLED', False))


def get_zoom_join_url_for_session(session):
    """
    Decoupled lookup of Zoom meeting join URL from liveclass app without hard import.
    """
    if not apps.is_installed('liveclass'):
        return None
    try:
        ZoomMeeting = apps.get_model('liveclass', 'ZoomMeeting')
        meeting = ZoomMeeting.objects.filter(session=session, status='READY').first()
        return meeting.join_url if meeting else None
    except Exception:
        return None


def get_relevant_connections_for_session(session):
    """
    Returns list of dicts:
    [{ 'connection': conn, 'role': 'faculty'|'student'|'parent', 'user': user, 'child_user': ... }]
    Only includes active CONNECTED users with sync_enabled=True.
    """
    from .models import GoogleCalendarConnection

    relevant = []
    # 1. Faculty
    if session.faculty_id:
        conn = GoogleCalendarConnection.objects.filter(
            user_id=session.faculty_id,
            status=CONN_CONNECTED,
            sync_enabled=True
        ).first()
        if conn:
            relevant.append({
                'connection': conn,
                'role': 'faculty',
                'user': session.faculty,
                'child_user': None,
            })

    # 2. Booked Student Participants
    booked_participants = session.participants.filter(status='BOOKED').select_related('student')
    for p in booked_participants:
        conn = GoogleCalendarConnection.objects.filter(
            user_id=p.student_id,
            status=CONN_CONNECTED,
            sync_enabled=True
        ).first()
        if conn:
            relevant.append({
                'connection': conn,
                'role': 'student',
                'user': p.student,
                'child_user': None,
            })

        # 3. Optional: Parents of booked students
        if getattr(settings, 'CALENDARSYNC_ALLOW_PARENT', False):
            try:
                StudentMetadata = apps.get_model('user_manager', 'StudentMetadata')
                meta = StudentMetadata.objects.filter(student=p.student).select_related('father', 'mother').first()
                if meta:
                    parents = [u for u in (meta.father, meta.mother) if u]
                    for parent in parents:
                        p_conn = GoogleCalendarConnection.objects.filter(
                            user_id=parent.id,
                            status=CONN_CONNECTED,
                            sync_enabled=True
                        ).first()
                        if p_conn:
                            relevant.append({
                                'connection': p_conn,
                                'role': 'parent',
                                'user': parent,
                                'child_user': p.student,
                            })
            except Exception:
                pass

    # 4. Admin / Creator
    if getattr(session, 'created_by_id', None) and session.created_by_id != session.faculty_id:
        conn = GoogleCalendarConnection.objects.filter(
            user_id=session.created_by_id,
            status=CONN_CONNECTED,
            sync_enabled=True
        ).first()
        if conn:
            relevant.append({
                'connection': conn,
                'role': 'admin',
                'user': session.created_by,
                'child_user': None,
            })

    return relevant


@shared_task(bind=True, max_retries=5, acks_late=True)
def sync_session_event_task(self, session_id, action='upsert', recipient_user_id=None):
    """
    Synchronizes a session to Google Calendar for all relevant connected users.
    action: 'upsert' | 'delete'
    """
    if not is_calendarsync_enabled():
        return

    from tutoring.models import Session
    from .models import GoogleCalendarEvent

    try:
        session = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty'
        ).prefetch_related('participants__student').get(id=session_id)
    except Session.DoesNotExist:
        # If session no longer exists in DB, delete any associated GoogleCalendarEvent rows
        for ev in GoogleCalendarEvent.objects.filter(session_id=session_id):
            delete_single_google_event(ev)
        return

    # If session is cancelled or past or action is delete:
    if action == 'delete' or session.status == Session.CANCELLED:
        events = GoogleCalendarEvent.objects.filter(session=session)
        if recipient_user_id:
            events = events.filter(connection__user_id=recipient_user_id)
        for ev in events:
            delete_single_google_event(ev)
        return

    # Only future SCHEDULED sessions are synced
    if session.status != Session.SCHEDULED or session.end_at <= timezone.now():
        return

    # Zoom link commented out from Google Calendar event (do not remove code)
    # zoom_link = get_zoom_join_url_for_session(session)
    zoom_link = None
    relevant_list = get_relevant_connections_for_session(session)

    if recipient_user_id:
        relevant_list = [r for r in relevant_list if r['connection'].user_id == recipient_user_id]

    for item in relevant_list:
        conn = item['connection']
        role = item['role']
        user = item['user']
        child_user = item['child_user']

        upsert_single_google_event(
            session=session,
            connection=conn,
            role=role,
            user=user,
            child_user=child_user,
            zoom_link=zoom_link
        )


def upsert_single_google_event(session, connection, role, user, child_user=None, zoom_link=None):
    from .models import GoogleCalendarEvent

    event_record, _ = GoogleCalendarEvent.objects.get_or_create(
        connection=connection,
        session=session,
        defaults={'status': EVENT_PENDING}
    )

    # Check if user deleted the event in their Google calendar previously
    if event_record.status == EVENT_USER_DELETED:
        # Do not recreate user-deleted event
        return

    payload = build_calendar_event_payload(
        session=session,
        recipient_role=role,
        recipient_user=user,
        zoom_link=zoom_link,
        child_user=child_user
    )
    new_hash = compute_content_hash(payload)

    # Idempotency check: if synced and hash unchanged, skip outbound call
    if event_record.status == EVENT_SYNCED and event_record.content_hash == new_hash and event_record.google_event_id:
        return

    client = get_google_calendar_client(connection)
    calendar_id = connection.calendar_id or 'primary'

    try:
        if not event_record.google_event_id:
            # Check for existing orphan event by private extended property before inserting
            existing_remote = client.find_event_by_session_id(calendar_id, session.id)
            if existing_remote:
                event_record.google_event_id = existing_remote.get('id', '')

        if event_record.google_event_id:
            res = client.update_event(calendar_id, event_record.google_event_id, payload)
        else:
            res = client.insert_event(calendar_id, payload)
            event_record.google_event_id = res.get('id', '')

        event_record.status = EVENT_SYNCED
        event_record.content_hash = new_hash
        event_record.last_error = ''
        event_record.last_synced_at = timezone.now()
        event_record.save(update_fields=['google_event_id', 'status', 'content_hash', 'last_error', 'last_synced_at', 'updated_at'])

        # Update connection last sync time
        connection.last_synced_at = timezone.now()
        connection.last_error = ''
        connection.save(update_fields=['last_synced_at', 'last_error', 'updated_at'])

    except GoogleCalendarAuthError as exc:
        logger.warning(f"Google Calendar auth error for connection {connection.id}: {exc}")
        connection.status = CONN_NEEDS_RECONNECT
        connection.last_error = str(exc)[:255]
        connection.save(update_fields=['status', 'last_error', 'updated_at'])

        event_record.status = EVENT_FAILED
        event_record.last_error = str(exc)[:255]
        event_record.save(update_fields=['status', 'last_error', 'updated_at'])

    except GoogleCalendarNotFoundError as exc:
        logger.info(f"Google event was deleted by user or not found: {exc}")
        event_record.status = EVENT_USER_DELETED
        event_record.last_error = str(exc)[:255]
        event_record.save(update_fields=['status', 'last_error', 'updated_at'])

    except GoogleCalendarRateLimitError as exc:
        logger.warning(f"Google Calendar rate limit: {exc}")
        event_record.attempts += 1
        event_record.last_error = str(exc)[:255]
        event_record.save(update_fields=['attempts', 'last_error', 'updated_at'])
        # Backoff and retry
        backoff = min(300, 5 * (2 ** event_record.attempts) + random.uniform(1, 5))
        sync_session_event_task.apply_async(args=[session.id, 'upsert', connection.user_id], countdown=int(backoff))

    except GoogleCalendarAPIError as exc:
        logger.warning(f"Google Calendar API error: {exc}")
        event_record.attempts += 1
        event_record.last_error = str(exc)[:255]
        event_record.save(update_fields=['attempts', 'last_error', 'updated_at'])
        if event_record.attempts < 5:
            backoff = min(300, 5 * (2 ** event_record.attempts) + random.uniform(1, 5))
            sync_session_event_task.apply_async(args=[session.id, 'upsert', connection.user_id], countdown=int(backoff))
        else:
            event_record.status = EVENT_FAILED
            event_record.save(update_fields=['status', 'updated_at'])


def delete_single_google_event(event_record):
    if not event_record or event_record.status == EVENT_REMOVED:
        return

    client = get_google_calendar_client(event_record.connection)
    calendar_id = event_record.connection.calendar_id or 'primary'

    if event_record.google_event_id:
        try:
            client.delete_event(calendar_id, event_record.google_event_id)
            event_record.status = EVENT_REMOVED
            event_record.last_error = ''
            event_record.last_synced_at = timezone.now()
            event_record.save(update_fields=['status', 'last_error', 'last_synced_at', 'updated_at'])
        except GoogleCalendarNotFoundError:
            event_record.status = EVENT_REMOVED
            event_record.save(update_fields=['status', 'updated_at'])
        except GoogleCalendarAuthError as exc:
            event_record.connection.status = CONN_NEEDS_RECONNECT
            event_record.connection.last_error = str(exc)[:255]
            event_record.connection.save(update_fields=['status', 'last_error', 'updated_at'])
        except Exception as exc:
            event_record.last_error = str(exc)[:255]
            event_record.save(update_fields=['last_error', 'updated_at'])
    else:
        event_record.status = EVENT_REMOVED
        event_record.save(update_fields=['status', 'updated_at'])


@shared_task(acks_late=True)
def sync_participant_event_task(session_id, student_id, action='upsert'):
    """
    Handles event sync when a single participant is added or removed.
    """
    if not is_calendarsync_enabled():
        return

    # Sync or delete for the student
    sync_session_event_task.delay(session_id, action=action, recipient_user_id=student_id)

    # For group sessions, the faculty title includes the participant count, so refresh faculty event
    sync_session_event_task.delay(session_id, action='upsert')


@shared_task(acks_late=True)
def backfill_user_calendar_task(connection_id):
    """
    On connect, backfills all future SCHEDULED sessions for this user within backfill days.
    """
    if not is_calendarsync_enabled():
        return

    from tutoring.models import Session
    from .models import GoogleCalendarConnection

    try:
        conn = GoogleCalendarConnection.objects.get(id=connection_id)
    except GoogleCalendarConnection.DoesNotExist:
        return

    if conn.status != CONN_CONNECTED or not conn.sync_enabled:
        return

    now = timezone.now()
    days = int(getattr(settings, 'CALENDARSYNC_BACKFILL_DAYS', DEFAULT_BACKFILL_DAYS))
    cutoff = now + timedelta(days=days)

    # Sessions where user is faculty or booked participant
    sessions = Session.objects.filter(
        status=Session.SCHEDULED,
        start_at__gte=now,
        start_at__lte=cutoff
    ).filter(
        models_q_for_user(conn.user)
    ).distinct()

    for sess in sessions:
        sync_session_event_task.delay(sess.id, action='upsert', recipient_user_id=conn.user_id)


def models_q_for_user(user):
    from django.db.models import Q
    from tutoring.models import SessionParticipant
    is_admin = getattr(user, 'is_superuser', False) or (getattr(user, 'role', None) and user.role.name == 'admin')
    if is_admin:
        return Q(created_by=user) | Q(faculty=user) | Q(participants__student=user, participants__status=SessionParticipant.BOOKED)
    return Q(faculty=user) | Q(participants__student=user, participants__status=SessionParticipant.BOOKED)


@shared_task(acks_late=True)
def disconnect_cleanup_task(connection_id, revoke_token_str=None):
    """
    On disconnect, revokes Google token, deletes future TSTP events from Google, and clears events.
    """
    from .models import GoogleCalendarConnection, GoogleCalendarEvent

    try:
        conn = GoogleCalendarConnection.objects.get(id=connection_id)
    except GoogleCalendarConnection.DoesNotExist:
        return

    now = timezone.now()
    future_events = GoogleCalendarEvent.objects.filter(
        connection=conn,
        session__start_at__gte=now,
        status__in=[EVENT_SYNCED, EVENT_PENDING]
    ).select_related('session')

    client = get_google_calendar_client(conn)
    calendar_id = conn.calendar_id or 'primary'

    for ev in future_events:
        if ev.google_event_id:
            try:
                client.delete_event(calendar_id, ev.google_event_id)
                ev.status = EVENT_REMOVED
                ev.save(update_fields=['status', 'updated_at'])
            except Exception:
                pass

    # Revoke token if available
    raw_token = revoke_token_str or decrypt_token(conn.refresh_token_encrypted)
    if raw_token:
        try:
            client.revoke_token(raw_token)
        except Exception:
            pass

    conn.refresh_token_encrypted = ''
    conn.status = CONN_DISCONNECTED
    conn.sync_enabled = False
    conn.save(update_fields=['refresh_token_encrypted', 'status', 'sync_enabled', 'updated_at'])


@shared_task(acks_late=True)
def reconcile_calendar_drift_task():
    """
    Nightly Celery beat task to reconcile drift and retry failed events.
    """
    if not is_calendarsync_enabled():
        return

    from tutoring.models import Session
    from .models import GoogleCalendarEvent

    now = timezone.now()

    # 1. Retry PENDING or FAILED future events with attempts < 5
    retry_events = GoogleCalendarEvent.objects.filter(
        status__in=[EVENT_PENDING, EVENT_FAILED],
        attempts__lt=5,
        session__status=Session.SCHEDULED,
        session__start_at__gte=now,
        connection__status=CONN_CONNECTED,
        connection__sync_enabled=True
    ).select_related('session', 'connection')

    for ev in retry_events:
        sync_session_event_task.delay(ev.session_id, action='upsert', recipient_user_id=ev.connection.user_id)

    # 2. Fix drift: cancelled sessions that still have SYNCED events
    drift_events = GoogleCalendarEvent.objects.filter(
        status=EVENT_SYNCED,
        session__status=Session.CANCELLED
    ).select_related('session', 'connection')

    for ev in drift_events:
        delete_single_google_event(ev)
