import logging
import sys
import time
from datetime import timedelta
from django.conf import settings
from django.core.cache import cache
from django.db import connection, transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from tutoring.services import TutoringServiceException
from liveclass.constants import HOST_GRACE_MINUTES, ZOOM_HOSTS_BUSY
from liveclass.models import ZoomMeeting

logger = logging.getLogger(__name__)

# Fast in-memory cache for Zoom Cloud host meetings:
# { host_email: {"meetings": [...], "expires_at": float_timestamp} }
_memory_zoom_meetings_cache = {}
_memory_budget_timestamps = {}


def clear_zoom_meetings_cache():
    """Clears the in-memory Zoom meetings cache."""
    _memory_zoom_meetings_cache.clear()


def _budget_cache_key(host_email):
    return f"zoom_budget:{(host_email or '').strip().lower()}"


def get_host_budget_usage(host_email):
    """Returns number of create/update/delete Zoom API calls for host_email in the rolling 24h window."""
    key = _budget_cache_key(host_email)
    now_ts = time.time()
    cutoff = now_ts - 86400
    raw = cache.get(key)
    if raw is None:
        raw = _memory_budget_timestamps.get(key, [])
    timestamps = [ts for ts in raw if ts >= cutoff]
    return len(timestamps)


def has_host_budget(host_email):
    """Returns True if host_email has remaining daily Zoom API call budget."""
    budget = int(getattr(settings, 'ZOOM_DAILY_CALL_BUDGET', 80))
    return get_host_budget_usage(host_email) < budget


def record_host_api_call(host_email):
    """Records one create/update/delete Zoom API call for host_email in the rolling 24h window."""
    if not host_email:
        return
    key = _budget_cache_key(host_email)
    now_ts = time.time()
    cutoff = now_ts - 86400
    raw = cache.get(key)
    if raw is None:
        raw = _memory_budget_timestamps.get(key, [])
    timestamps = [ts for ts in raw if ts >= cutoff]
    timestamps.append(now_ts)
    _memory_budget_timestamps[key] = timestamps
    cache.set(key, timestamps, timeout=86400)


def clear_host_budget_cache(host_email=None):
    """Clears rolling 24h budget cache for one or all configured hosts (used in tests)."""
    if host_email:
        key = _budget_cache_key(host_email)
        _memory_budget_timestamps.pop(key, None)
        cache.delete(key)
    else:
        _memory_budget_timestamps.clear()
        for h in get_configured_host_emails():
            cache.delete(_budget_cache_key(h))


def get_configured_host_emails():
    raw = getattr(settings, 'ZOOM_HOST_EMAILS', '')
    if isinstance(raw, list):
        return [e.strip() for e in raw if e.strip()]
    if isinstance(raw, str):
        emails = [e.strip() for e in raw.split(',') if e.strip()]
        if emails:
            return emails
    # Fallback default for fake/dev mode
    return ['zoom-host-1@thesmarttestprep.com']


def acquire_host_allocation_lock():
    """
    Acquires an advisory lock for Zoom host allocation within the current transaction
    on PostgreSQL. Automatically released at the end of the transaction.
    Gracefully no-ops on SQLite in unit tests.
    """
    if connection.vendor == 'postgresql':
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(hashtext('zoom_host_pool_allocation_lock'));")


def check_host_busy_on_zoom_cloud(host_email, window_start, window_end, exclude_meeting_id=None, request_cache=None):
    """
    Level 2 Check: Queries Zoom Cloud API directly to detect any external or
    ad-hoc meetings on the host's calendar overlapping [window_start, window_end].
    Uses fast in-memory caching (30s for success, 60s on API error) to ensure slot
    availability checks stay instantaneous without hitting Zoom or Redis repeatedly.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return False, None

    mode = getattr(settings, 'ZOOM_CLIENT_MODE', 'fake').lower()
    if mode != 'real':
        return False, None

    use_global_cache = ('pytest' not in sys.modules) and (not getattr(settings, 'TESTING', False))
    meetings = None

    if request_cache is not None and host_email in request_cache:
        meetings = request_cache[host_email]
    elif use_global_cache:
        cached = _memory_zoom_meetings_cache.get(host_email)
        if cached and cached.get('expires_at', 0) > time.time():
            meetings = cached.get('meetings')

    if meetings is None:
        try:
            from liveclass.zoom.client import get_zoom_client
            client = get_zoom_client()
            meetings = client.list_user_meetings(host_email, meeting_type="upcoming", page_size=100)
            if use_global_cache:
                _memory_zoom_meetings_cache[host_email] = {
                    'meetings': meetings,
                    'expires_at': time.time() + 30
                }
        except Exception as exc:
            logger.warning(f"[ZoomHostPool] Level-2 Zoom Cloud check skipped for {host_email}: {exc}")
            meetings = []
            # Cache fallback [] for 60s so loops (like slot availability) don't stall retrying failed requests
            if use_global_cache:
                _memory_zoom_meetings_cache[host_email] = {
                    'meetings': [],
                    'expires_at': time.time() + 60
                }

        if request_cache is not None:
            request_cache[host_email] = meetings

    ws = window_start if timezone.is_aware(window_start) else timezone.make_aware(window_start, timezone.utc)
    we = window_end if timezone.is_aware(window_end) else timezone.make_aware(window_end, timezone.utc)

    for m in (meetings or []):
        mid = str(m.get('id', ''))
        if exclude_meeting_id and str(exclude_meeting_id) == mid:
            continue

        raw_start = m.get('start_time')
        if not raw_start:
            continue

        m_start = parse_datetime(raw_start)
        if not m_start:
            continue
        if timezone.is_naive(m_start):
            m_start = timezone.make_aware(m_start, timezone.utc)

        duration_mins = int(m.get('duration') or 60)
        m_end = m_start + timedelta(minutes=duration_mins)

        # Overlap condition: meeting starts before window ends AND ends after window starts
        if m_start < we and m_end > ws:
            logger.info(
                f"[ZoomHostPool] Level-2 Conflict Detected: Host {host_email} has Zoom meeting #{mid} "
                f"('{m.get('topic')}') at {m_start} overlapping [{ws} - {we}]."
            )
            return True, m

    return False, None


def get_free_host(start_at, end_at, exclude_meeting_id=None, check_zoom_api=True, request_cache=None, check_budget=False):
    """
    Finds an available Zoom host email for the scheduled time window using a 2-Level check:
    Level 1: Checks TSTP database for ZoomMeetings in PENDING, READY, or LIVE
             overlapping [start_at - HOST_GRACE, end_at + HOST_GRACE].
    Level 2: Checks live Zoom Cloud API for any external/calendar meetings on
             the candidate host's calendar overlapping the same window.
    """
    host_emails = get_configured_host_emails()
    if not host_emails:
        return None

    window_start = start_at - timedelta(minutes=HOST_GRACE_MINUTES)
    window_end = end_at + timedelta(minutes=HOST_GRACE_MINUTES)

    # Level 1: TSTP Database Check
    busy_qs = ZoomMeeting.objects.filter(
        status__in=[ZoomMeeting.PENDING, ZoomMeeting.READY, ZoomMeeting.LIVE],
        session__start_at__lt=window_end,
        session__end_at__gt=window_start
    )
    if exclude_meeting_id:
        busy_qs = busy_qs.exclude(id=exclude_meeting_id)

    busy_host_emails = set(busy_qs.values_list('host_email', flat=True))

    candidate_hosts = [h for h in host_emails if h not in busy_host_emails]
    if check_budget:
        candidate_hosts = [h for h in candidate_hosts if has_host_budget(h)]
    if not candidate_hosts:
        return None

    # Count ONLINE SCHEDULED/LIVE sessions without a ZoomMeeting row yet (e.g. future series occurrences)
    from tutoring.models import Session
    unassigned_qs = Session.objects.filter(
        mode=Session.ONLINE,
        status__in=[Session.SCHEDULED, Session.LIVE],
        start_at__lt=window_end,
        end_at__gt=window_start,
        zoom_meeting__isnull=True,
    )
    if exclude_meeting_id:
        excl_session_id = ZoomMeeting.objects.filter(id=exclude_meeting_id).values_list('session_id', flat=True).first()
        if excl_session_id:
            unassigned_qs = unassigned_qs.exclude(id=excl_session_id)
    unassigned_online_count = unassigned_qs.count()

    if len(candidate_hosts) <= unassigned_online_count:
        return None

    # Level 2: Zoom Cloud API Check
    available_hosts = []
    for host in candidate_hosts:
        if check_zoom_api:
            is_busy_on_zoom, conflict = check_host_busy_on_zoom_cloud(
                host_email=host,
                window_start=window_start,
                window_end=window_end,
                exclude_meeting_id=exclude_meeting_id,
                request_cache=request_cache
            )
            if is_busy_on_zoom:
                continue

        available_hosts.append(host)
        if len(available_hosts) > unassigned_online_count:
            return available_hosts[0]

    # All candidate hosts were occupied on Zoom Cloud or reserved by unassigned sessions
    return None


def validate_zoom_host_capacity(**kwargs):
    """
    Pre-booking validator registered with tutoring app.
    When LIVECLASS_ZOOM_ENABLED and ZOOM_ENFORCE_HOST_CAPACITY,
    validates that a Zoom host is free for an ONLINE session.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    if not getattr(settings, 'ZOOM_ENFORCE_HOST_CAPACITY', True):
        return

    mode = kwargs.get('mode')
    if mode != 'ONLINE':
        return

    start_at = kwargs.get('start_at')
    end_at = kwargs.get('end_at')
    if not start_at or not end_at:
        return

    acquire_host_allocation_lock()
    host = get_free_host(start_at, end_at, exclude_meeting_id=kwargs.get('exclude_meeting_id'))
    if not host:
        raise TutoringServiceException(
            ZOOM_HOSTS_BUSY,
            "All live class hosts are currently busy for this time slot. Please pick another time or choose Offline mode."
        )
