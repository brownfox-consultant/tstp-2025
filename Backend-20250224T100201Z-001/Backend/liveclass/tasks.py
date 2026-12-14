import logging
from datetime import timedelta
from celery import shared_task
from django.conf import settings
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from tutoring.models import Session
from tutoring.services import mark_session_completed
from liveclass.constants import COMPLETE_DEBOUNCE_MINUTES
from liveclass.models import ZoomMeeting, SessionRecording, SessionAISummary, AISummarySettings
from liveclass.zoom.client import get_zoom_client
from liveclass.zoom.host_pool import (
    acquire_host_allocation_lock,
    get_free_host,
    get_configured_host_emails,
    has_host_budget,
    record_host_api_call,
)

logger = logging.getLogger(__name__)


def _notify_host_calendar_conflict(session, meeting):
    """Notifies admins and faculty (in-app + email) when no Zoom host is free due to calendar conflict."""
    try:
        from notification_manager.models import UserNotification
        from user_manager.models import User
        from django.core.mail import send_mail

        recipients = list(User.objects.filter(role__name='admin', is_active=True))
        if session.faculty and session.faculty.is_active and session.faculty not in recipients:
            recipients.append(session.faculty)

        session_title = (getattr(session, 'title', '') or '').strip()
        course_sub = f"{session.course_subject.course.name} - {session.course_subject.subject.name}"
        session_label = f"{session_title} ({course_sub})" if session_title else course_sub
        local_dt = timezone.localtime(session.start_at).strftime("%d %b %Y, %I:%M %p") if session.start_at else ""
        subj = f"Zoom Host Calendar Conflict: {session_label}"
        desc = (
            f"Could not create Zoom meeting for {session_label} "
            f"scheduled on {local_dt}. All Zoom hosts have conflicting meetings. "
            f"The session remains scheduled; please Retry or Reassign host."
        )
        for u in recipients:
            UserNotification.objects.create(
                user_id=u.id,
                subject=subj[:255],
                description=desc,
                category="SESSION",
                reference_id=session.id,
            )
        if getattr(settings, 'SESSION_EMAILS_ENABLED', False):
            emails = [u.email for u in recipients if u.email]
            if emails:
                send_mail(
                    subject=f"[TSTP] {subj}",
                    message=desc,
                    from_email=getattr(settings, 'EMAIL_HOST_USER', 'noreply@thesmarttestprep.com'),
                    recipient_list=emails,
                    fail_silently=True,
                )
    except Exception as exc:
        logger.warning(f"Failed notifying HOST_CALENDAR_CONFLICT for session #{session.id}: {exc}")


@shared_task(bind=True, max_retries=3, default_retry_delay=10, acks_late=True)
def create_zoom_meeting_task(self, session_id, force_host_email=None):
    """
    Asynchronously creates a Zoom meeting for an ONLINE session.
    Enforces per-host 24h budget guard and host preflight calendar check.
    Never cancels the session or touches credits on failure.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    try:
        session = Session.objects.select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty',
        ).get(id=session_id)
    except Session.DoesNotExist:
        return

    if session.mode != Session.ONLINE or session.status != Session.SCHEDULED:
        return

    configured_hosts = get_configured_host_emails()
    if not force_host_email and not any(has_host_budget(h) for h in configured_hosts):
        logger.warning(f"Zoom daily call budget exhausted; postponing session #{session_id} to next sweep.")
        return "POSTPONED_BUDGET_EXHAUSTED"

    # Check or initialize ZoomMeeting record
    with transaction.atomic():
        acquire_host_allocation_lock()
        meeting, created = ZoomMeeting.objects.select_for_update().get_or_create(
            session=session,
            defaults={'status': ZoomMeeting.PENDING}
        )
        if meeting.status in [ZoomMeeting.READY, ZoomMeeting.LIVE, ZoomMeeting.ENDED, ZoomMeeting.CANCELLED]:
            return

        if force_host_email:
            free_host = force_host_email
        else:
            free_host = get_free_host(
                session.start_at,
                session.end_at,
                exclude_meeting_id=meeting.id,
                check_zoom_api=True,
                check_budget=True,
            )

        if not free_host:
            meeting.status = ZoomMeeting.FAILED
            meeting.last_error = "HOST_CALENDAR_CONFLICT: All Zoom hosts have conflicting meetings or no free host available."
            meeting.save(update_fields=['status', 'last_error', 'updated_at'])
            transaction.on_commit(lambda s=session, m=meeting: _notify_host_calendar_conflict(s, m))
            return "HOST_CALENDAR_CONFLICT"

        meeting.host_email = free_host
        meeting.attempts += 1
        meeting.save(update_fields=['host_email', 'attempts', 'updated_at'])

    try:
        client = get_zoom_client()
        topic = (session.title or "").strip() or f"{session.course_subject.course.name} - {session.course_subject.subject.name} session"
        duration_minutes = max(15, int((session.end_at - session.start_at).total_seconds() / 60))

        record_host_api_call(meeting.host_email)
        result = client.create_meeting(
            host_email=meeting.host_email,
            topic=topic,
            start_time_utc=session.start_at,
            duration_minutes=duration_minutes,
            timezone_str=str(settings.TIME_ZONE)
        )

        with transaction.atomic():
            m = ZoomMeeting.objects.select_for_update().get(id=meeting.id)
            if m.status == ZoomMeeting.CANCELLED:
                # Cancelled while creating
                client.delete_meeting(result['id'])
                return

            m.zoom_meeting_id = result['id']
            m.join_url = result['join_url']
            m.passcode = result.get('passcode', '')
            m.status = ZoomMeeting.READY
            m.last_error = ''
            m.save(update_fields=['zoom_meeting_id', 'join_url', 'passcode', 'status', 'last_error', 'updated_at'])

            def _notify_zoom_ready(s_id=session.id):
                try:
                    from tutoring.models import Session
                    from tutoring.signals import session_changed
                    sess = Session.objects.get(id=s_id)
                    session_changed.send(sender=Session, session=sess, reason='zoom_ready')
                except Exception:
                    pass

            transaction.on_commit(_notify_zoom_ready)

    except Exception as exc:
        logger.warning(f"Error creating Zoom meeting for session #{session_id}: {exc}")
        err_msg = str(exc)[:255]
        if self.request.retries >= self.max_retries:
            ZoomMeeting.objects.filter(session_id=session_id).update(
                status=ZoomMeeting.FAILED,
                last_error=err_msg
            )
        else:
            ZoomMeeting.objects.filter(session_id=session_id).update(
                last_error=err_msg
            )
            is_rate_limit = "429" in err_msg or getattr(exc, 'status_code', None) == 429
            backoff = min(300, 30 * (2 ** self.request.retries)) if is_rate_limit else min(60, 5 * (2 ** self.request.retries))
            raise self.retry(exc=exc, countdown=backoff)


@shared_task(bind=True, max_retries=2, acks_late=True)
def delete_zoom_meeting_task(self, session_id):
    """
    Asynchronously deletes a Zoom meeting when a session is cancelled.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    try:
        meeting = ZoomMeeting.objects.get(session_id=session_id)
    except ZoomMeeting.DoesNotExist:
        return

    if meeting.status == ZoomMeeting.CANCELLED:
        return

    if meeting.zoom_meeting_id:
        try:
            client = get_zoom_client()
            record_host_api_call(meeting.host_email)
            client.delete_meeting(meeting.zoom_meeting_id)
        except Exception as exc:
            logger.warning(f"Failed to delete Zoom meeting {meeting.zoom_meeting_id}: {exc}")

    meeting.status = ZoomMeeting.CANCELLED
    meeting.save(update_fields=['status', 'updated_at'])


@shared_task(acks_late=True)
def handle_session_rescheduled_task(session_id, old_mode=None):
    """
    Handles Zoom meeting update/recreation when a session is rescheduled.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    try:
        session = Session.objects.get(id=session_id)
    except Session.DoesNotExist:
        return

    # Delete existing Zoom meeting if present
    try:
        meeting = ZoomMeeting.objects.get(session=session)
        if meeting.zoom_meeting_id:
            try:
                client = get_zoom_client()
                client.delete_meeting(meeting.zoom_meeting_id)
            except Exception as exc:
                logger.warning(f"Failed to delete Zoom meeting on reschedule: {exc}")
        meeting.delete()
    except ZoomMeeting.DoesNotExist:
        pass

    if session.mode == Session.ONLINE and session.status == Session.SCHEDULED:
        create_zoom_meeting_task.delay(session.id)


@shared_task(acks_late=True)
def finalize_session_task(session_id, actual_duration=None, start_time_str=None, end_time_str=None):
    """
    Called after debounce period following meeting.ended.
    Marks session completed if no newer meeting.started occurred.
    Authoritatively reconciles actual Zoom session duration against scheduled duration.
    """
    try:
        session = Session.objects.get(id=session_id)
    except Session.DoesNotExist:
        return

    try:
        meeting = ZoomMeeting.objects.get(session_id=session_id)
    except ZoomMeeting.DoesNotExist:
        return

    # If meeting was restarted (status LIVE), host dropped and rejoined; do not finalize
    if meeting.status == ZoomMeeting.LIVE:
        logger.info(f"Session #{session_id} is currently LIVE. Finalize aborted.")
        return

    if session.status == Session.SCHEDULED:
        try:
            from liveclass.recording_sync import sync_session_recordings_and_summary
            sync_session_recordings_and_summary(session, force=True)
        except Exception as e:
            logger.warning(f"Could not sync recordings for finalized session #{session_id}: {e}")

    # Reconcile Zoom actual duration and synchronize student credits + faculty payouts
    if session.mode == Session.ONLINE:
        try:
            from liveclass.attendance_service import finalize_session_attendance
            end_dt = parse_datetime(end_time_str) if end_time_str else None
            finalize_session_attendance(session, reason="zoom_finalize_task", actual_end=end_dt)
        except Exception as exc:
            logger.error(f"[finalize_session_task] Error finalizing attendance for session #{session_id}: {exc}", exc_info=True)


@shared_task(acks_late=True)
def check_live_sessions_timeout_task():
    """
    Finds sessions past end_at + grace (default 10 min):
    - If faculty never started: marks NO_SHOW / NEEDS_REVIEW.
    - If faculty started: finalizes session.
    """
    grace_minutes = getattr(settings, 'SESSION_TIMEOUT_GRACE_MINUTES', 10)
    cutoff = timezone.now() - timedelta(minutes=grace_minutes)

    stale_sessions = Session.objects.filter(
        mode=Session.ONLINE,
        status__in=[Session.SCHEDULED, Session.LIVE],
        end_at__lt=cutoff
    )

    from liveclass.attendance_service import finalize_session_attendance
    for s in stale_sessions:
        try:
            finalize_session_attendance(s, reason="timeout_past_grace")
        except Exception as exc:
            logger.error(f"[check_live_sessions_timeout_task] Error on session #{s.id}: {exc}")


def process_recording_completed_event(session_id, payload_obj, event='recording.completed', download_token=None):
    """
    Called when recording.completed or recording.transcript_completed occurs.
    Parses recording files, creates SessionRecording rows, and enqueues downloads.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    files = payload_obj.get('recording_files', [])
    if not files and 'recording_file' in payload_obj:
        files = [payload_obj['recording_file']]
    if not files and 'id' in payload_obj and 'file_type' in payload_obj:
        files = [payload_obj]

    for f in files:
        raw_type = (f.get('file_type') or f.get('file_extension') or '').upper()
        if raw_type == 'MP4':
            file_type = SessionRecording.VIDEO
        elif raw_type in ['TRANSCRIPT', 'AUDIO_TRANSCRIPT', 'CC', 'VTT']:
            file_type = SessionRecording.TRANSCRIPT
        else:
            continue

        zoom_file_id = str(f.get('id', ''))
        if not zoom_file_id:
            continue

        download_url = f.get('download_url', '')
        recording_start_str = f.get('recording_start')
        recording_start = parse_datetime(recording_start_str) if recording_start_str else None
        size_bytes = f.get('file_size')

        with transaction.atomic():
            rec, created = SessionRecording.objects.select_for_update().get_or_create(
                session_id=session_id,
                zoom_file_id=zoom_file_id,
                defaults={
                    'file_type': file_type,
                    'recording_start': recording_start,
                    'size_bytes': size_bytes,
                    'status': SessionRecording.PENDING,
                }
            )
            if rec.status == SessionRecording.STORED:
                continue

            updated_fields = []
            if size_bytes and not rec.size_bytes:
                rec.size_bytes = size_bytes
                updated_fields.append('size_bytes')
            if recording_start and not rec.recording_start:
                rec.recording_start = recording_start
                updated_fields.append('recording_start')
            if updated_fields:
                rec.save(update_fields=updated_fields)

        try:
            task_args = [rec.id, download_url, download_token] if download_token else [rec.id, download_url]
            download_recording_file_task.apply_async(args=task_args)
        except Exception as e:
            logger.warning(f"Could not enqueue download_recording_file_task for #{rec.id}: {e}")


@shared_task(bind=True, max_retries=3, default_retry_delay=30, acks_late=True)
def download_recording_file_task(self, recording_id, download_url=None, download_token=None):
    """
    Downloads Zoom recording file chunk by chunk to private storage.
    Enforces RECORDING_MAX_BYTES and never loads the entire file into memory.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    import os
    import tempfile
    from django.core.files import File
    from liveclass.constants import RECORDING_MAX_BYTES
    from liveclass.models import SessionRecording

    try:
        recording = SessionRecording.objects.select_related('session').get(id=recording_id)
    except SessionRecording.DoesNotExist:
        return

    if recording.status == SessionRecording.STORED:
        return

    recording.status = SessionRecording.DOWNLOADING
    recording.attempts += 1
    recording.save(update_fields=['status', 'attempts', 'updated_at'])

    temp_path = None
    try:
        client = get_zoom_client()
        if not download_url:
            meeting = getattr(recording.session, 'zoom_meeting', None)
            if meeting and meeting.zoom_meeting_id:
                recs = client.list_recordings(meeting.zoom_meeting_id)
                for rf in recs.get('recording_files', []):
                    if str(rf.get('id', '')) == recording.zoom_file_id:
                        download_url = rf.get('download_url')
                        break

        if not download_url:
            download_url = f"http://localhost:8000/dev_fixtures/sample.{'mp4' if recording.file_type == SessionRecording.VIDEO else 'vtt'}"

        try:
            resp = client.download_recording_stream(download_url, access_token=download_token)
        except Exception as dl_err:
            # If webhook_download URL failed with 401 (expired/missing download_token), try fresh API URL
            if "401" in str(dl_err):
                meeting = getattr(recording.session, 'zoom_meeting', None)
                if meeting and meeting.zoom_meeting_id:
                    recs = client.list_recordings(meeting.zoom_meeting_id)
                    fresh_url = None
                    for rf in recs.get('recording_files', []):
                        if str(rf.get('id', '')) == recording.zoom_file_id:
                            fresh_url = rf.get('download_url')
                            break
                    if fresh_url:
                        resp = client.download_recording_stream(fresh_url)
                    else:
                        raise dl_err
                else:
                    raise dl_err
            else:
                raise dl_err

        content_length = resp.headers.get('content-length')
        if content_length and int(content_length) > RECORDING_MAX_BYTES:
            raise ValueError(f"Recording exceeds maximum allowed size ({RECORDING_MAX_BYTES} bytes)")

        with tempfile.NamedTemporaryFile(delete=False) as temp_file:
            temp_path = temp_file.name
            total_bytes = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if chunk:
                    total_bytes += len(chunk)
                    if total_bytes > RECORDING_MAX_BYTES:
                        raise ValueError(f"Recording exceeds maximum allowed size ({RECORDING_MAX_BYTES} bytes)")
                    temp_file.write(chunk)

        ext = 'mp4' if recording.file_type == SessionRecording.VIDEO else 'vtt'
        filename = f"{recording.zoom_file_id}.{ext}"
        with open(temp_path, 'rb') as fp:
            django_file = File(fp)
            recording.file.save(filename, django_file, save=False)

        recording.size_bytes = os.path.getsize(temp_path)
        recording.status = SessionRecording.STORED
        recording.last_error = ''
        recording.save(update_fields=['file', 'size_bytes', 'status', 'last_error', 'updated_at'])

        if getattr(settings, 'DELETE_ZOOM_CLOUD_RECORDING', False):
            try:
                meeting = getattr(recording.session, 'zoom_meeting', None)
                if meeting and meeting.zoom_meeting_id:
                    client.delete_recording(meeting.zoom_meeting_id, recording.zoom_file_id)
            except Exception as e:
                logger.warning(f"Failed to delete Zoom cloud recording {recording.zoom_file_id}: {e}")

        # Hook for AI summary generation in Part 3
        if recording.file_type == SessionRecording.TRANSCRIPT and getattr(settings, 'LIVECLASS_AI_SUMMARY_ENABLED', False):
            try:
                from liveclass.tasks import generate_ai_summary_task
                generate_ai_summary_task.delay(recording.session_id)
            except Exception:
                pass

    except Exception as exc:
        logger.warning(f"Download recording failed for #{recording_id}: {exc}")
        recording.last_error = str(exc)[:255]
        is_permanent = isinstance(exc, ValueError) or self.request.retries >= self.max_retries
        if is_permanent:
            recording.status = SessionRecording.FAILED
            recording.save(update_fields=['status', 'last_error', 'updated_at'])
        else:
            recording.save(update_fields=['last_error', 'updated_at'])
            raise self.retry(exc=exc, countdown=min(120, 15 * (2 ** self.request.retries)))
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


@shared_task(acks_late=True)
def reconcile_missing_recordings_task():
    """
    Periodic beat task running every 10 minutes.
    1. Finds completed/ended online sessions without recordings and polls Zoom API.
    2. Re-enqueues downloads stuck in PENDING or DOWNLOADING for > 30 minutes.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return

    now = timezone.now()
    client = get_zoom_client()

    cutoff = now - timedelta(minutes=15)
    recent_window = now - timedelta(days=7)
    sessions = Session.objects.filter(
        mode=Session.ONLINE,
        end_at__lt=cutoff,
        end_at__gte=recent_window
    ).exclude(status=Session.CANCELLED).prefetch_related('recordings')

    for s in sessions:
        has_recordings = s.recordings.exists()
        if not has_recordings:
            meeting = getattr(s, 'zoom_meeting', None)
            if meeting and meeting.zoom_meeting_id:
                try:
                    data = client.list_recordings(meeting.zoom_meeting_id)
                    recording_files = data.get('recording_files', [])
                    if recording_files:
                        process_recording_completed_event(s.id, data, event='reconcile')
                except Exception as e:
                    logger.warning(f"Reconcile: Failed to list recordings for session #{s.id}: {e}")

    stuck_cutoff = now - timedelta(minutes=30)
    stuck_recordings = SessionRecording.objects.filter(
        status__in=[SessionRecording.PENDING, SessionRecording.DOWNLOADING],
        updated_at__lt=stuck_cutoff,
        attempts__lt=3
    )
    for rec in stuck_recordings:
        rec.status = SessionRecording.PENDING
        rec.save(update_fields=['status', 'updated_at'])
        try:
            download_recording_file_task.apply_async(args=[rec.id])
        except Exception as e:
            logger.warning(f"Could not enqueue download_recording_file_task for stuck #{rec.id}: {e}")


@shared_task(bind=True, max_retries=3, default_retry_delay=30, acks_late=True)
def generate_ai_summary_task(self, session_id, force=False):
    """
    Generates an AI session summary from the session transcript.
    - Gated by LIVECLASS_AI_SUMMARY_ENABLED.
    - Privacy Guard: In production, skips if AI_PROVIDER_PRIVACY_APPROVED is False.
    - Validates transcript exists and has >= AI_MIN_TRANSCRIPT_WORDS.
    - Uses configured AI Summary Provider (Gemini / Fake).
    - Stores structured markdown summary and auto-title in SessionAISummary.
    """
    if not getattr(settings, 'LIVECLASS_AI_SUMMARY_ENABLED', False):
        return

    try:
        session = Session.objects.get(id=session_id)
    except Session.DoesNotExist:
        return

    summary, created = SessionAISummary.objects.get_or_create(
        session=session,
        defaults={'status': SessionAISummary.PENDING}
    )

    if summary.status == SessionAISummary.READY and not force:
        return

    # 1. Privacy Guard Check
    app_env = getattr(settings, 'APP_ENV', 'development').lower()
    privacy_approved = getattr(settings, 'AI_PROVIDER_PRIVACY_APPROVED', False)
    if app_env == 'production' and not privacy_approved:
        summary.status = SessionAISummary.SKIPPED
        summary.last_error = 'PRIVACY_BLOCK'
        summary.save(update_fields=['status', 'last_error', 'updated_at'])
        return

    # 2. Check Transcript Recording (prefer STORED transcript, latest first)
    transcript_rec = (
        SessionRecording.objects.filter(
            session=session,
            file_type=SessionRecording.TRANSCRIPT,
            status=SessionRecording.STORED
        ).order_by('-id').first()
        or SessionRecording.objects.filter(
            session=session,
            file_type=SessionRecording.TRANSCRIPT
        ).order_by('-id').first()
    )

    if not transcript_rec or transcript_rec.status != SessionRecording.STORED or not transcript_rec.file:
        if transcript_rec and transcript_rec.status in [SessionRecording.PENDING, SessionRecording.DOWNLOADING] and self.request.retries < self.max_retries:
            raise self.retry(countdown=30)

        summary.status = SessionAISummary.NO_TRANSCRIPT
        summary.last_error = 'No transcript available for session'
        summary.save(update_fields=['status', 'last_error', 'updated_at'])
        return

    # 3. Read and Clean Transcript
    try:
        with transcript_rec.file.open('r') as f:
            raw_content = f.read()
        if isinstance(raw_content, bytes):
            raw_content = raw_content.decode('utf-8', errors='replace')
    except Exception as e:
        summary.status = SessionAISummary.FAILED
        summary.last_error = f"Failed to read transcript: {str(e)[:200]}"
        summary.save(update_fields=['status', 'last_error', 'updated_at'])
        return

    from liveclass.ai.parser import clean_vtt_transcript, count_transcript_words
    cleaned_transcript = clean_vtt_transcript(raw_content)
    word_count = count_transcript_words(cleaned_transcript)
    min_words = getattr(settings, 'AI_MIN_TRANSCRIPT_WORDS', 100)

    if word_count < min_words:
        summary.status = SessionAISummary.NO_TRANSCRIPT
        summary.last_error = f"Transcript has {word_count} words (minimum {min_words})"
        summary.save(update_fields=['status', 'last_error', 'updated_at'])
        return

    # 4. Generate Summary
    from liveclass.ai.provider import get_summary_provider
    ai_settings = AISummarySettings.get_settings()
    provider = get_summary_provider()

    summary.status = SessionAISummary.GENERATING
    summary.attempts += 1
    summary.save(update_fields=['status', 'attempts', 'updated_at'])

    try:
        summary_text, ai_title = provider.summarize(
            system_prompt="",
            admin_prompt=ai_settings.summary_prompt,
            transcript_text=cleaned_transcript,
            auto_title=ai_settings.auto_title
        )

        summary.summary_text = summary_text
        summary.ai_title = ai_title
        summary.prompt_used = ai_settings.summary_prompt
        summary.model_name = getattr(provider, 'model_name', 'gemini')
        summary.generated_at = timezone.now()
        summary.status = SessionAISummary.READY
        summary.last_error = ''
        summary.save(update_fields=[
            'summary_text', 'ai_title', 'prompt_used', 'model_name',
            'generated_at', 'status', 'last_error', 'updated_at'
        ])

    except Exception as exc:
        logger.warning(f"AI summary generation failed for session #{session_id}: {exc}")
        summary.last_error = str(exc)[:255]
        if self.request.retries >= self.max_retries:
            summary.status = SessionAISummary.FAILED
            summary.save(update_fields=['status', 'last_error', 'updated_at'])
        else:
            summary.save(update_fields=['last_error', 'updated_at'])
            raise self.retry(exc=exc, countdown=min(120, 20 * (2 ** self.request.retries)))


@shared_task(acks_late=True)
def auto_complete_sessions_task():
    """
    Periodic task running every 60 seconds (via Celery Beat):
    1. Offline Sessions: Automatically changes session status to Completed
       when the scheduled end time (end_at) is reached.
    2. Online Sessions: Queries Zoom API for actual meeting status and end time,
       and automatically updates the session status to Completed once Zoom confirms
       the meeting has ended.
    """
    now = timezone.now()
    results = {
        "offline_completed": [],
        "online_completed": [],
        "errors": []
    }

    # 1. Process Offline Sessions
    try:
        from tutoring.services import auto_complete_expired_offline_sessions
        completed_offline = auto_complete_expired_offline_sessions()
        results["offline_completed"] = completed_offline
    except Exception as e:
        logger.error(f"Error in auto_complete_sessions_task (offline): {e}")
        results["errors"].append(f"offline: {str(e)}")

    # 2. Process Online Sessions (SCHEDULED or LIVE, started or Zoom meeting created)
    try:
        from tutoring.zoom_service import check_and_complete_online_session_from_zoom
        online_candidates = Session.objects.filter(
            mode=Session.ONLINE,
            status__in=[Session.SCHEDULED, Session.LIVE],
            start_at__lte=now
        ).select_related(
            'course_subject__course',
            'course_subject__subject',
            'faculty'
        ).prefetch_related('participants__student')

        for sess in online_candidates:
            try:
                completed, updated_sess, zoom_info = check_and_complete_online_session_from_zoom(sess)
                if completed:
                    results["online_completed"].append(sess.id)
            except Exception as sess_err:
                logger.debug(f"Error checking Zoom completion for session #{sess.id}: {sess_err}")
    except Exception as e:
        logger.error(f"Error in auto_complete_sessions_task (online): {e}")
        results["errors"].append(f"online: {str(e)}")

    logger.info(f"auto_complete_sessions_task completed: {results}")
    return results


@shared_task(acks_late=True)
def precreate_upcoming_zoom_meetings_task():
    """
    Hourly Celery Beat sweep task: pre-creates Zoom meetings for ONLINE SCHEDULED sessions
    within the ZOOM_PRECREATE_DAYS window that do not yet have a ZoomMeeting row.
    Idempotent, nearest sessions first, and respects per-host 24h call budget.
    """
    if not getattr(settings, 'LIVECLASS_ZOOM_ENABLED', False):
        return {"queued": 0, "postponed": False, "session_ids": []}

    from tutoring.constants import ZOOM_PRECREATE_DAYS
    precreate_days = getattr(settings, 'ZOOM_PRECREATE_DAYS', ZOOM_PRECREATE_DAYS)
    now = timezone.now()
    horizon = now + timedelta(days=precreate_days)

    pending_sessions = Session.objects.filter(
        mode=Session.ONLINE,
        status=Session.SCHEDULED,
        start_at__gte=now,
        start_at__lte=horizon,
        zoom_meeting__isnull=True,
    ).order_by('start_at').values_list('id', flat=True)

    configured_hosts = get_configured_host_emails()
    queued_ids = []
    postponed = False
    for idx, session_id in enumerate(pending_sessions):
        if not any(has_host_budget(h) for h in configured_hosts):
            postponed = True
            break
        create_zoom_meeting_task.apply_async(args=[session_id], countdown=idx * 2)
        queued_ids.append(session_id)

    logger.info(f"precreate_upcoming_zoom_meetings_task queued {len(queued_ids)} session(s), postponed={postponed}.")
    return {"queued": len(queued_ids), "postponed": postponed, "session_ids": queued_ids}


