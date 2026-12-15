import hashlib
import hmac
import json
import logging
import os
import time
from datetime import timedelta
from django.conf import settings
from django.core.files import File
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
import re
from django.db.models import Q
from django.http import HttpResponse, JsonResponse, StreamingHttpResponse, FileResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from tutoring.models import Session, SessionParticipant
from tutoring.services import mark_session_completed
from liveclass.constants import (
    START_BUFFER_MINUTES,
    HOST_GRACE_MINUTES,
    COMPLETE_DEBOUNCE_MINUTES,
    RECORDING_VISIBLE_TO_PARTICIPANTS,
    TOO_EARLY,
    SESSION_ENDED,
    MEETING_NOT_READY,
    FORBIDDEN,
    NOT_FOUND,
)
from liveclass.models import ZoomMeeting, SessionRecording, SessionAISummary, AISummarySettings
from liveclass.tasks import create_zoom_meeting_task, finalize_session_task, download_recording_file_task, generate_ai_summary_task
from liveclass.zoom.client import get_zoom_client

logger = logging.getLogger(__name__)


def is_admin(user):
    return getattr(user, 'is_superuser', False) or (getattr(user, 'role', None) and user.role.name == 'admin')


def is_faculty(user):
    return getattr(user, 'role', None) and user.role.name == 'faculty'


def is_student(user):
    return getattr(user, 'role', None) and user.role.name == 'student'


def is_parent(user):
    return getattr(user, 'role', None) and user.role.name == 'parent'


@csrf_exempt
def zoom_webhook_view(request):
    """
    POST /api/liveclass/zoom/webhook/
    Public, CSRF-exempt endpoint for Zoom Webhook event notifications and URL validation.
    """
    if request.method != 'POST':
        return HttpResponse(status=405)

    secret = getattr(settings, 'ZOOM_WEBHOOK_SECRET_TOKEN', '')
    raw_body = request.body

    try:
        data = json.loads(raw_body.decode('utf-8'))
    except Exception:
        return JsonResponse({"error": "Invalid JSON body"}, status=400)

    event = data.get('event')

    # 1. Zoom endpoint URL validation
    if event == 'endpoint.url_validation':
        plain_token = data.get('payload', {}).get('plainToken', '')
        if not plain_token:
            return JsonResponse({"error": "plainToken missing"}, status=400)

        # Hash with secret token
        hash_obj = hmac.new(secret.encode('utf-8'), plain_token.encode('utf-8'), hashlib.sha256)
        encrypted_token = hash_obj.hexdigest()

        return JsonResponse({
            "plainToken": plain_token,
            "encryptedToken": encrypted_token
        }, status=200)

    # 2. Verify x-zm-signature
    timestamp = request.headers.get('x-zm-request-timestamp')
    signature = request.headers.get('x-zm-signature')

    if not timestamp or not signature:
        logger.warning("Zoom webhook missing timestamp or signature headers.")
        return JsonResponse({"error": "Missing signature headers"}, status=401)

    # 5-minute timestamp tolerance
    try:
        req_ts = float(timestamp)
        if abs(time.time() - req_ts) > 300:
            logger.warning(f"Zoom webhook timestamp outside 5-minute window: {timestamp}")
            return JsonResponse({"error": "Stale timestamp"}, status=401)
    except ValueError:
        return JsonResponse({"error": "Invalid timestamp format"}, status=401)

    # Check signature
    message = f"v0:{timestamp}:{raw_body.decode('utf-8')}"
    expected_hash = hmac.new(secret.encode('utf-8'), message.encode('utf-8'), hashlib.sha256).hexdigest()
    expected_signature = f"v0={expected_hash}"

    if not hmac.compare_digest(expected_signature, signature):
        logger.warning("Zoom webhook signature verification failed.")
        return JsonResponse({"error": "Invalid signature"}, status=401)

    # 3. Process events idempotently
    payload_obj = data.get('payload', {}).get('object', {})
    zoom_meeting_id = str(payload_obj.get('id', ''))

    def _resolve_meeting():
        m = ZoomMeeting.objects.filter(zoom_meeting_id=zoom_meeting_id).first()
        if m:
            return m
        # Fallback for PMI-hosted meetings (where join_url contains the PMI while id stored is the occurrence id)
        if zoom_meeting_id:
            host_email = (payload_obj.get('host_email') or '').strip()
            qs = ZoomMeeting.objects.filter(join_url__icontains=f"/{zoom_meeting_id}")
            if host_email:
                qs = qs.filter(host_email__iexact=host_email)
            return qs.order_by('-started_at', '-id').first()
        return None

    meeting = _resolve_meeting()

    if event == 'meeting.started':
        if meeting:
            start_time = parse_datetime(payload_obj.get('start_time', '')) or timezone.now()
            meeting.status = ZoomMeeting.LIVE
            meeting.started_at = start_time
            meeting.save(update_fields=['status', 'started_at', 'updated_at'])
            logger.info(f"Zoom meeting {zoom_meeting_id} (Session #{meeting.session_id}) marked LIVE.")

    elif event == 'meeting.participant_joined':
        if meeting:
            participant_data = payload_obj.get('participant', {})
            event_id = data.get('event_ts') or f"{zoom_meeting_id}_{participant_data.get('user_id')}_{participant_data.get('join_time')}_JOINED"
            try:
                from liveclass.attendance_service import record_attendance_event, SessionAttendanceEvent
                record_attendance_event(
                    session=meeting.session,
                    event_type=SessionAttendanceEvent.EVENT_JOINED,
                    zoom_event_time=participant_data.get('join_time'),
                    zoom_participant_id=participant_data.get('id') or participant_data.get('user_id'),
                    user_name=participant_data.get('user_name', ''),
                    email=participant_data.get('email', ''),
                    raw_payload=payload_obj,
                    event_id=str(event_id),
                    payload_object=payload_obj
                )
                logger.info(f"Zoom meeting {zoom_meeting_id} participant joined: {participant_data.get('user_name')}")
            except Exception as exc:
                logger.error(f"Error handling participant_joined for meeting {zoom_meeting_id}: {exc}", exc_info=True)

    elif event == 'meeting.participant_left':
        if meeting:
            participant_data = payload_obj.get('participant', {})
            event_id = data.get('event_ts') or f"{zoom_meeting_id}_{participant_data.get('user_id')}_{participant_data.get('leave_time')}_LEFT"
            try:
                from liveclass.attendance_service import record_attendance_event, SessionAttendanceEvent
                record_attendance_event(
                    session=meeting.session,
                    event_type=SessionAttendanceEvent.EVENT_LEFT,
                    zoom_event_time=participant_data.get('leave_time'),
                    zoom_participant_id=participant_data.get('id') or participant_data.get('user_id'),
                    user_name=participant_data.get('user_name', ''),
                    email=participant_data.get('email', ''),
                    raw_payload=payload_obj,
                    event_id=str(event_id),
                    payload_object=payload_obj
                )
                logger.info(f"Zoom meeting {zoom_meeting_id} participant left: {participant_data.get('user_name')}")
            except Exception as exc:
                logger.error(f"Error handling participant_left for meeting {zoom_meeting_id}: {exc}", exc_info=True)

    elif event == 'meeting.ended':
        if meeting:
            end_time = parse_datetime(payload_obj.get('end_time', '')) or timezone.now()
            start_time = parse_datetime(payload_obj.get('start_time', ''))
            duration = payload_obj.get('duration')
            meeting.status = ZoomMeeting.ENDED
            meeting.ended_at = end_time
            update_fields = ['status', 'ended_at', 'updated_at']
            if start_time and not meeting.started_at:
                meeting.started_at = start_time
                update_fields.append('started_at')
            meeting.save(update_fields=update_fields)
            logger.info(f"Zoom meeting {zoom_meeting_id} marked ENDED. Finalizing session attendance and reconciliation.")

            # Record finalization directly via attendance service
            try:
                from liveclass.attendance_service import finalize_session_attendance
                finalize_session_attendance(meeting.session, reason="meeting_ended", actual_end=end_time)
            except Exception as e:
                logger.error(f"Error finalizing attendance on meeting.ended for session #{meeting.session_id}: {e}", exc_info=True)

    elif event in ['recording.completed', 'recording.transcript_completed']:
        # Handled in Part 2
        if meeting:
            from liveclass.tasks import process_recording_completed_event
            process_recording_completed_event(
                meeting.session_id,
                payload_obj,
                event,
                download_token=data.get('download_token')
            )

    return JsonResponse({"status": "received"}, status=200)


class SessionLiveView(APIView):
    """
    GET /api/liveclass/sessions/{id}/live/
    Returns live class panel metadata (Zoom status, join/start eligibility, window timings).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.select_related(
                'course_subject__course',
                'course_subject__subject',
                'faculty'
            ).prefetch_related('participants__student').get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        # Role checks
        is_admin_user = is_admin(user)
        is_session_faculty = is_faculty(user) and session.faculty_id == user.id
        is_booked_participant = is_student(user) and session.participants.filter(student=user, status=SessionParticipant.BOOKED).exists()
        is_parent_user = False
        if is_parent(user):
            from user_manager.models import StudentMetadata
            child_ids = set(StudentMetadata.objects.filter(Q(father=user) | Q(mother=user)).values_list('student_id', flat=True))
            is_parent_user = session.participants.filter(student_id__in=child_ids).exists()

        if not (is_admin_user or is_session_faculty or is_booked_participant or is_parent_user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to view live class information for this session."
            }, status=status.HTTP_403_FORBIDDEN)

        is_online = (session.mode == Session.ONLINE)
        now = timezone.now()
        opens_at = session.start_at - timedelta(minutes=START_BUFFER_MINUTES)
        closes_at = session.end_at + timedelta(minutes=HOST_GRACE_MINUTES)
        in_window = (opens_at <= now <= closes_at)

        meeting = getattr(session, 'zoom_meeting', None)

        # 1. Offline Session Auto-Completion when scheduled end time is reached
        if not is_online and session.status == Session.SCHEDULED and now >= session.end_at:
            try:
                from tutoring.services import mark_session_completed
                mark_session_completed(session)
                session.refresh_from_db()
            except Exception as off_err:
                logger.error(f"Error auto-completing offline session #{session.id}: {off_err}")

        # 2. Online Session Auto-Completion: Check Zoom confirmation
        if is_online and session.status in [Session.SCHEDULED, Session.LIVE]:
            if (session.status == Session.LIVE or
                (meeting and meeting.status in [ZoomMeeting.LIVE, ZoomMeeting.ENDED]) or
                now >= session.start_at):
                try:
                    from tutoring.zoom_service import check_and_complete_online_session_from_zoom
                    completed, updated_session, _ = check_and_complete_online_session_from_zoom(session)
                    if completed and updated_session:
                        session = updated_session
                        meeting = getattr(session, 'zoom_meeting', None)
                except Exception as z_err:
                    logger.debug(f"Error checking Zoom meeting end for session #{session.id}: {z_err}")

        from liveclass.models import ParticipantAttendance

        # Get requesting user's attendance and faculty's attendance
        user_pa = ParticipantAttendance.objects.filter(session=session, user=user).first()
        faculty_pa = ParticipantAttendance.objects.filter(session=session, role='faculty').first()

        faculty_has_started = bool(
            session.status == Session.LIVE or
            (faculty_pa and faculty_pa.first_joined_at) or
            (meeting and (meeting.status == ZoomMeeting.LIVE or meeting.started_at))
        )
        faculty_has_left = bool(faculty_pa and faculty_pa.status == ParticipantAttendance.STATUS_COMPLETED)

        user_status = user_pa.status if user_pa else ParticipantAttendance.STATUS_NOT_JOINED
        is_user_in_meeting = bool(user_pa and user_pa.is_in_meeting)
        is_completed = bool(
            session.status in [Session.COMPLETED, Session.CANCELLED, Session.NO_SHOW] or
            (is_session_faculty and user_status == ParticipantAttendance.STATUS_COMPLETED) or
            (faculty_has_left and not is_admin_user)
        )

        can_start = (
            is_online and
            session.status in [Session.SCHEDULED, Session.LIVE] and
            (is_admin_user or is_session_faculty) and
            in_window and
            not faculty_has_left and
            not is_user_in_meeting and
            bool(meeting and meeting.status in [ZoomMeeting.READY, ZoomMeeting.LIVE])
        )

        can_join = (
            is_online and
            not is_completed and
            faculty_has_started and
            not faculty_has_left and
            (is_admin_user or is_booked_participant) and
            in_window and
            not is_user_in_meeting and
            user_status in [ParticipantAttendance.STATUS_NOT_JOINED, ParticipantAttendance.STATUS_LEFT] and
            bool(meeting and meeting.status in [ZoomMeeting.READY, ZoomMeeting.LIVE])
        )

        can_rejoin = (
            is_online and
            not is_completed and
            faculty_has_started and
            not faculty_has_left and
            (is_admin_user or is_booked_participant) and
            in_window and
            not is_user_in_meeting and
            user_status == ParticipantAttendance.STATUS_LEFT
        )

        can_retry = (
            is_online and
            is_admin_user and
            session.status in [Session.SCHEDULED, Session.LIVE] and
            (not meeting or meeting.status in [ZoomMeeting.FAILED, ZoomMeeting.PENDING])
        )

        is_started = False
        if is_online:
            is_started = bool(meeting and (meeting.status in [ZoomMeeting.LIVE, ZoomMeeting.ENDED] or meeting.started_at))
        else:
            is_started = (now >= session.start_at)

        can_complete = (
            (is_admin_user or is_session_faculty) and
            session.status in [Session.SCHEDULED, Session.LIVE] and
            now >= session.start_at
        )

        if is_online:
            can_end = (
                (is_admin_user or is_session_faculty) and
                session.status in [Session.SCHEDULED, Session.LIVE] and
                is_started
            )
        else:
            can_end = (
                (is_admin_user or is_session_faculty) and
                session.status in [Session.SCHEDULED, Session.LIVE] and
                now >= session.start_at and
                now <= session.end_at
            )

        # Participant attendance list for faculty and admin
        participants_attendance = []
        if is_admin_user or is_session_faculty:
            all_parts = session.participants.filter(status=SessionParticipant.BOOKED).select_related('student')
            part_map = {pa.user_id: pa for pa in ParticipantAttendance.objects.filter(session=session)}
            for p in all_parts:
                pa_rec = part_map.get(p.student_id)
                attended_min = pa_rec.total_attended_minutes if pa_rec else 0
                participants_attendance.append({
                    "user_id": p.student.id,
                    "student_id": p.student.id,
                    "name": p.student.name or p.student.email,
                    "email": p.student.email,
                    "role": "student",
                    "status": pa_rec.status if pa_rec else ParticipantAttendance.STATUS_NOT_JOINED,
                    "is_in_meeting": pa_rec.is_in_meeting if pa_rec else False,
                    "first_joined_at": pa_rec.first_joined_at.isoformat() if pa_rec and pa_rec.first_joined_at else None,
                    "last_left_at": pa_rec.last_left_at.isoformat() if pa_rec and pa_rec.last_left_at else None,
                    "attended_minutes": attended_min,
                    "total_attended_minutes": attended_min,
                })

        # Recordings list per permissions
        recordings_data = []
        if hasattr(session, 'recordings'):
            for rec in session.recordings.all():
                recordings_data.append({
                    "id": rec.id,
                    "file_type": rec.file_type,
                    "status": rec.status,
                    "size_bytes": rec.size_bytes,
                    "attempts": rec.attempts,
                    "last_error": rec.last_error if is_admin_user else '',
                    "has_file": bool(rec.file),
                    "created_at": rec.created_at.isoformat(),
                    "play_url": f"/api/liveclass/recordings/{rec.id}/play/" if rec.file_type == SessionRecording.VIDEO and rec.status == SessionRecording.STORED else None,
                    "stream_url": f"/api/liveclass/recordings/{rec.id}/stream/" if rec.file_type == SessionRecording.VIDEO and rec.status == SessionRecording.STORED else None,
                })

        # Summary data per visibility
        ai_summary_data = None
        if hasattr(session, 'ai_summary'):
            summary = session.ai_summary
            settings_obj = AISummarySettings.get_settings()
            visibility = settings_obj.visibility
            allowed = False
            if is_admin_user:
                allowed = True
            elif is_session_faculty and visibility in [AISummarySettings.ADMIN_FACULTY, AISummarySettings.ADMIN_FACULTY_LEARNERS]:
                allowed = True
            elif is_booked_participant and visibility == AISummarySettings.ADMIN_FACULTY_LEARNERS:
                allowed = True

            if allowed:
                ai_summary_data = {
                    "id": summary.id,
                    "status": summary.status,
                    "ai_title": summary.ai_title,
                    "summary_text": summary.summary_text,
                    "generated_at": summary.generated_at.isoformat() if summary.generated_at else None
                }

        return Response({
            "session_id": session.id,
            "mode": session.mode,
            "session_status": session.status,
            "is_online": is_online,
            "meeting_status": meeting.status if meeting else None,
            "zoom_meeting_id": meeting.zoom_meeting_id if meeting else None,
            "join_url": meeting.join_url if meeting and (is_admin_user or is_session_faculty or is_booked_participant) else None,
            "passcode": meeting.passcode if meeting and (is_admin_user or is_session_faculty or is_booked_participant) else None,
            "host_email": meeting.host_email if meeting and (is_admin_user or is_session_faculty) else None,
            "last_error": meeting.last_error if meeting else '',
            "can_start": can_start,
            "can_join": can_join,
            "can_retry": can_retry,
            "can_complete": can_complete,
            "can_end": can_end,
            "is_started": is_started,
            "faculty_has_started": faculty_has_started,
            "faculty_has_left": faculty_has_left,
            "user_attendance_status": user_status,
            "is_already_joined": is_user_in_meeting,
            "can_rejoin": can_rejoin,
            "is_completed": is_completed,
            "participants_attendance": participants_attendance,
            "start_at": session.start_at.isoformat(),
            "end_at": session.end_at.isoformat(),
            "opens_at": opens_at.isoformat(),
            "closes_at": closes_at.isoformat(),
            "recordings": recordings_data,
            "ai_summary": ai_summary_data,
        }, status=status.HTTP_200_OK)


class SessionStartView(APIView):
    """
    POST /api/liveclass/sessions/{id}/start/
    Returns fresh host start_url for admin or session faculty inside window.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin_user = is_admin(user)
        is_session_faculty = is_faculty(user) and session.faculty_id == user.id

        if not (is_admin_user or is_session_faculty):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only an administrator or the session's faculty can start this live class."
            }, status=status.HTTP_403_FORBIDDEN)

        if session.mode != Session.ONLINE:
            return Response({
                "error_code": "INVALID_MODE",
                "detail": "Only online sessions can be started via Zoom."
            }, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()
        opens_at = session.start_at - timedelta(minutes=START_BUFFER_MINUTES)
        closes_at = session.end_at + timedelta(minutes=HOST_GRACE_MINUTES)

        if now < opens_at:
            return Response({
                "error_code": TOO_EARLY,
                "detail": f"Class opens at {opens_at.strftime('%I:%M %p')}. It is too early to start.",
                "opens_at": opens_at.isoformat()
            }, status=status.HTTP_400_BAD_REQUEST)

        if now > closes_at or session.status in [Session.COMPLETED, Session.CANCELLED, Session.NO_SHOW]:
            return Response({
                "error_code": SESSION_ENDED,
                "detail": "This session has already ended or been completed/cancelled."
            }, status=status.HTTP_400_BAD_REQUEST)

        # Enforce atomic start/join lock
        from liveclass.attendance_service import acquire_join_lock, AttendanceServiceException
        try:
            acquire_join_lock(session, user, role='faculty')
        except AttendanceServiceException as att_err:
            return Response({
                "error_code": att_err.code,
                "detail": att_err.message
            }, status=status.HTTP_400_BAD_REQUEST)

        meeting = getattr(session, 'zoom_meeting', None)
        if not meeting or meeting.status == ZoomMeeting.PENDING:
            try:
                from liveclass.tasks import create_zoom_meeting_task
                create_zoom_meeting_task(session.id)
                meeting = ZoomMeeting.objects.filter(session=session).first()
            except Exception as exc:
                logger.warning(f"On-demand Zoom creation failed at Start for session #{session.id}: {exc}")

        if not meeting or meeting.status not in [ZoomMeeting.READY, ZoomMeeting.LIVE]:
            return Response({
                "error_code": MEETING_NOT_READY,
                "detail": f"Zoom meeting is not ready (Status: {meeting.status if meeting else 'NONE'})."
            }, status=status.HTTP_400_BAD_REQUEST)

        # Start preflight: check that the host has no other live meeting active on Zoom
        client = get_zoom_client()
        if getattr(settings, 'ZOOM_CLIENT_MODE', 'fake').lower() == 'real' and meeting.host_email:
            try:
                live_meetings = client.list_user_meetings(meeting.host_email, meeting_type="live", page_size=20) or []
                other_live = [m for m in live_meetings if str(m.get('id', '')) != str(meeting.zoom_meeting_id or '')]
                if other_live:
                    return Response({
                        "error_code": "HOST_BUSY",
                        "detail": f"Zoom host {meeting.host_email} currently has another live meeting in progress.",
                        "can_reassign": is_admin_user,
                    }, status=status.HTTP_409_CONFLICT)
            except Exception as preflight_err:
                logger.warning(f"Start preflight live-meeting check skipped for {meeting.host_email}: {preflight_err}")

        # Obtain fresh start_url
        try:
            meeting_details = client.get_meeting(meeting.zoom_meeting_id)
            start_url = meeting_details.get('start_url', '')
            if not start_url:
                raise ValueError("Zoom did not return a start_url.")

            # Append uname parameter
            import urllib.parse
            uname_tag = f"{user.name or user.email} [TSTP_F:{user.id}]"
            sep = "&" if "?" in start_url else "?"
            start_url = f"{start_url}{sep}uname={urllib.parse.quote(uname_tag)}"

            # Mark meeting as LIVE and started when host launches class
            if meeting.status == ZoomMeeting.READY:
                meeting.status = ZoomMeeting.LIVE
                if not meeting.started_at:
                    meeting.started_at = now
                meeting.save(update_fields=['status', 'started_at', 'updated_at'])

            return Response({"start_url": start_url}, status=status.HTTP_200_OK)
        except Exception as e:
            err_str = str(e)
            if "3001" in err_str or "404" in err_str:
                meeting.status = ZoomMeeting.FAILED
                meeting.last_error = "Meeting does not exist on Zoom. Please generate a new Zoom link."
                meeting.save(update_fields=['status', 'last_error', 'updated_at'])
            return Response({
                "error_code": "ZOOM_API_ERROR",
                "detail": f"Failed to retrieve fresh start URL: {err_str}"
            }, status=status.HTTP_502_BAD_GATEWAY)


class SessionJoinView(APIView):
    """
    GET /api/liveclass/sessions/{id}/join/
    Returns join_url and passcode for booked participants, faculty, or admin inside window.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin_user = is_admin(user)
        is_session_faculty = is_faculty(user) and session.faculty_id == user.id
        is_booked_participant = is_student(user) and session.participants.filter(student=user, status=SessionParticipant.BOOKED).exists()

        if not (is_admin_user or is_session_faculty or is_booked_participant):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to join this live class."
            }, status=status.HTTP_403_FORBIDDEN)

        if session.mode != Session.ONLINE:
            return Response({
                "error_code": "INVALID_MODE",
                "detail": "Only online sessions have a join link."
            }, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()
        opens_at = session.start_at - timedelta(minutes=START_BUFFER_MINUTES)
        closes_at = session.end_at + timedelta(minutes=HOST_GRACE_MINUTES)

        if now < opens_at:
            return Response({
                "error_code": TOO_EARLY,
                "detail": f"Session opens at {opens_at.strftime('%I:%M %p')}. Please wait until the start window opens.",
                "opens_at": opens_at.isoformat()
            }, status=status.HTTP_400_BAD_REQUEST)

        if now > closes_at or session.status in [Session.COMPLETED, Session.CANCELLED, Session.NO_SHOW]:
            return Response({
                "error_code": SESSION_ENDED,
                "detail": "This session has already ended."
            }, status=status.HTTP_400_BAD_REQUEST)

        # Enforce atomic start/join lock
        role_for_lock = 'faculty' if is_session_faculty else ('admin' if is_admin_user else 'student')
        from liveclass.attendance_service import acquire_join_lock, AttendanceServiceException
        try:
            acquire_join_lock(session, user, role=role_for_lock)
        except AttendanceServiceException as att_err:
            return Response({
                "error_code": att_err.code,
                "detail": att_err.message
            }, status=status.HTTP_400_BAD_REQUEST)

        meeting = getattr(session, 'zoom_meeting', None)
        if not meeting or meeting.status == ZoomMeeting.PENDING:
            try:
                from liveclass.tasks import create_zoom_meeting_task
                create_zoom_meeting_task(session.id)
                meeting = ZoomMeeting.objects.filter(session=session).first()
            except Exception as exc:
                logger.warning(f"On-demand Zoom creation failed at Join for session #{session.id}: {exc}")

        if not meeting or meeting.status not in [ZoomMeeting.READY, ZoomMeeting.LIVE]:
            return Response({
                "error_code": MEETING_NOT_READY,
                "detail": f"Zoom meeting link is currently preparing (Status: {meeting.status if meeting else 'NONE'})."
            }, status=status.HTTP_400_BAD_REQUEST)

        # Append uname tag to join_url
        import urllib.parse
        role_prefix = "TSTP_F" if is_session_faculty else ("TSTP_A" if is_admin_user else "TSTP_S")
        uname_tag = f"{user.name or user.email} [{role_prefix}:{user.id}]"
        join_url = meeting.join_url
        sep = "&" if "?" in join_url else "?"
        join_url_with_uname = f"{join_url}{sep}uname={urllib.parse.quote(uname_tag)}"

        return Response({
            "join_url": join_url_with_uname,
            "passcode": meeting.passcode
        }, status=status.HTTP_200_OK)

    def post(self, request, session_id):
        return self.get(request, session_id)


class ZoomMeetingRetryView(APIView):
    """
    POST /api/liveclass/sessions/{id}/zoom/retry/
    Admin only: Re-enqueues meeting creation for FAILED meetings.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can retry Zoom meeting creation."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        if session.mode != Session.ONLINE or session.status != Session.SCHEDULED:
            return Response({
                "error_code": "INVALID_SESSION",
                "detail": "Meeting creation retry only applies to scheduled online sessions."
            }, status=status.HTTP_400_BAD_REQUEST)

        meeting = ZoomMeeting.objects.filter(session=session).first()
        if meeting and meeting.status not in [ZoomMeeting.FAILED, ZoomMeeting.PENDING]:
            return Response({
                "error_code": "NOT_FAILED",
                "detail": f"Cannot retry meeting with status '{meeting.status}'."
            }, status=status.HTTP_400_BAD_REQUEST)

        if meeting:
            meeting.status = ZoomMeeting.PENDING
            meeting.last_error = ''
            meeting.save(update_fields=['status', 'last_error', 'updated_at'])

        create_zoom_meeting_task.delay(session.id)
        return Response({
            "message": "Zoom meeting creation re-enqueued successfully."
        }, status=status.HTTP_200_OK)


def user_can_access_recording(user, recording):
    if is_admin(user):
        return True
    session = recording.session
    if is_faculty(user) and session.faculty_id == user.id:
        return True
    if is_student(user):
        is_booked = session.participants.filter(student=user).exists()
        is_visible = getattr(settings, 'RECORDING_VISIBLE_TO_PARTICIPANTS', True)
        return is_booked and is_visible
    if is_parent(user):
        from user_manager.models import StudentMetadata
        child_ids = set(StudentMetadata.objects.filter(Q(father=user) | Q(mother=user)).values_list('student_id', flat=True))
        return session.participants.filter(student_id__in=child_ids).exists()
    return False


def stream_file_range(file_obj, start, length, chunk_size=65536):
    file_obj.seek(start)
    remaining = length
    try:
        while remaining > 0:
            read_size = min(chunk_size, remaining)
            chunk = file_obj.read(read_size)
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk
    finally:
        file_obj.close()


class RecordingPlayView(APIView):
    """
    GET /api/liveclass/recordings/{id}/play/
    Returns a short-lived signed URL (S3 mode) or streaming URL (local mode).
    Access: Admin, session faculty, or booked participants (if RECORDING_VISIBLE_TO_PARTICIPANTS).
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, recording_id):
        user = request.user
        try:
            recording = SessionRecording.objects.select_related('session').get(id=recording_id)
        except SessionRecording.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Recording not found."}, status=status.HTTP_404_NOT_FOUND)

        if recording.file_type != SessionRecording.VIDEO:
            return Response({"error_code": "INVALID_TYPE", "detail": "Only video recordings have playback."}, status=status.HTTP_400_BAD_REQUEST)

        if not user_can_access_recording(user, recording):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to play this recording."
            }, status=status.HTTP_403_FORBIDDEN)

        if recording.status != SessionRecording.STORED or not recording.file:
            return Response({
                "error_code": "NOT_READY",
                "detail": f"Recording is not ready for playback (Status: {recording.status})."
            }, status=status.HTTP_400_BAD_REQUEST)

        storage_type = getattr(settings, 'LIVECLASS_STORAGE', 'local').lower()
        if storage_type == 's3':
            try:
                storage = recording.file.storage
                play_url = storage.url(recording.file.name)
            except Exception:
                play_url = request.build_absolute_uri(f"/api/liveclass/recordings/{recording.id}/stream/")
            return Response({
                "recording_id": recording.id,
                "session_id": recording.session_id,
                "play_url": play_url,
                "storage": "s3",
                "expires_in": 3600
            }, status=status.HTTP_200_OK)
        else:
            stream_url = request.build_absolute_uri(f"/api/liveclass/recordings/{recording.id}/stream/")
            return Response({
                "recording_id": recording.id,
                "session_id": recording.session_id,
                "play_url": stream_url,
                "stream_url": stream_url,
                "storage": "local"
            }, status=status.HTTP_200_OK)


class RecordingStreamView(APIView):
    """
    GET /api/liveclass/recordings/{id}/stream/
    Authenticated HTTP Range request streaming view for local private filesystem storage.
    Enables HTML5 video scrub/seek.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, recording_id):
        user = request.user
        try:
            recording = SessionRecording.objects.select_related('session').get(id=recording_id)
        except SessionRecording.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Recording not found."}, status=status.HTTP_404_NOT_FOUND)

        if recording.file_type != SessionRecording.VIDEO:
            return Response({"error_code": "INVALID_TYPE", "detail": "Only video recordings can be streamed."}, status=status.HTTP_400_BAD_REQUEST)

        if not user_can_access_recording(user, recording):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to stream this recording."
            }, status=status.HTTP_403_FORBIDDEN)

        if recording.status != SessionRecording.STORED or not recording.file:
            return Response({
                "error_code": "NOT_READY",
                "detail": f"Recording is not ready (Status: {recording.status})."
            }, status=status.HTTP_404_NOT_FOUND)

        try:
            file_size = recording.file.size
        except Exception:
            return Response({"error_code": "FILE_ERROR", "detail": "Could not access recording file."}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        range_header = request.headers.get('range') or request.META.get('HTTP_RANGE', '')

        # 1. Full content request (no Range header)
        if not range_header:
            response = FileResponse(recording.file.open('rb'), content_type='video/mp4')
            response['Accept-Ranges'] = 'bytes'
            response['Content-Length'] = str(file_size)
            return response

        # 2. HTTP Range request parsing: bytes=start-end
        range_match = re.match(r'^bytes=(\d+)-(\d*)$', range_header.strip())
        if not range_match:
            resp = HttpResponse(status=416)
            resp['Content-Range'] = f"bytes */{file_size}"
            return resp

        start = int(range_match.group(1))
        end_str = range_match.group(2)
        end = int(end_str) if end_str else file_size - 1

        if start >= file_size or end >= file_size or start > end:
            resp = HttpResponse(status=416)
            resp['Content-Range'] = f"bytes */{file_size}"
            return resp

        length = end - start + 1
        response = StreamingHttpResponse(
            stream_file_range(recording.file.open('rb'), start, length),
            status=206,
            content_type='video/mp4'
        )
        response['Content-Range'] = f"bytes {start}-{end}/{file_size}"
        response['Content-Length'] = str(length)
        response['Accept-Ranges'] = 'bytes'
        response['Cache-Control'] = 'no-cache'
        return response


class RecordingTranscriptView(APIView):
    """
    GET /api/liveclass/recordings/{id}/transcript/
    Admin and Faculty only.
    Prompt 6 Rule: "Students never get the transcript."
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, recording_id):
        user = request.user
        try:
            recording = SessionRecording.objects.select_related('session').get(id=recording_id)
        except SessionRecording.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Recording not found."}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_access_recording(user, recording):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to view this speech-to-text transcript."
            }, status=status.HTTP_403_FORBIDDEN)

        # Locate transcript recording if requested recording was video
        if recording.file_type != SessionRecording.TRANSCRIPT:
            transcript_rec = SessionRecording.objects.filter(
                session=recording.session,
                file_type=SessionRecording.TRANSCRIPT
            ).first()
            if not transcript_rec:
                return Response({"error_code": NOT_FOUND, "detail": "No transcript available for this session."}, status=status.HTTP_404_NOT_FOUND)
            recording = transcript_rec

        if recording.status != SessionRecording.STORED or not recording.file:
            return Response({
                "error_code": "NOT_READY",
                "detail": f"Transcript is not ready yet (Status: {recording.status})."
            }, status=status.HTTP_400_BAD_REQUEST)

        try:
            with recording.file.open('r') as f:
                content = f.read()
            if isinstance(content, bytes):
                content = content.decode('utf-8', errors='replace')
        except Exception as e:
            return Response({"error_code": "READ_ERROR", "detail": f"Could not read transcript: {e}"}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        return Response({
            "recording_id": recording.id,
            "session_id": recording.session_id,
            "file_type": "TRANSCRIPT",
            "content": content
        }, status=status.HTTP_200_OK)


class RecordingRetryView(APIView):
    """
    POST /api/liveclass/recordings/{id}/retry/
    Admin only: Retries downloading a failed recording file.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, recording_id):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can retry recording downloads."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            recording = SessionRecording.objects.select_related('session').get(id=recording_id)
        except SessionRecording.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Recording not found."}, status=status.HTTP_404_NOT_FOUND)

        if recording.status == SessionRecording.STORED:
            return Response({
                "message": "Recording is already stored.",
                "recording_id": recording.id
            }, status=status.HTTP_200_OK)

        recording.status = SessionRecording.PENDING
        recording.last_error = ''
        recording.attempts = 0
        recording.save(update_fields=['status', 'last_error', 'attempts', 'updated_at'])

        download_recording_file_task.delay(recording.id)
        return Response({
            "message": "Recording download re-enqueued successfully.",
            "recording_id": recording.id
        }, status=status.HTTP_200_OK)


class AISummarySettingsView(APIView):
    """
    GET /api/liveclass/settings/ai/
    PUT /api/liveclass/settings/ai/
    Admin only: inspect and update singleton AISummarySettings.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can view AI summary settings."
            }, status=status.HTTP_403_FORBIDDEN)

        settings_obj = AISummarySettings.get_settings()
        return Response({
            "summary_prompt": settings_obj.summary_prompt,
            "visibility": settings_obj.visibility,
            "auto_title": settings_obj.auto_title,
            "updated_by_email": settings_obj.updated_by.email if settings_obj.updated_by else None,
            "updated_at": settings_obj.updated_at.isoformat() if settings_obj.updated_at else None
        }, status=status.HTTP_200_OK)

    def put(self, request):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can update AI summary settings."
            }, status=status.HTTP_403_FORBIDDEN)

        settings_obj = AISummarySettings.get_settings()

        if 'summary_prompt' in request.data:
            prompt = str(request.data['summary_prompt']).strip()
            if not prompt:
                return Response({
                    "error_code": "VALIDATION_ERROR",
                    "detail": "Summary prompt cannot be empty."
                }, status=status.HTTP_400_BAD_REQUEST)
            settings_obj.summary_prompt = prompt

        if 'visibility' in request.data:
            vis = request.data['visibility']
            allowed = [c[0] for c in AISummarySettings.VISIBILITY_CHOICES]
            if vis not in allowed:
                return Response({
                    "error_code": "VALIDATION_ERROR",
                    "detail": f"Invalid visibility option '{vis}'. Allowed: {allowed}"
                }, status=status.HTTP_400_BAD_REQUEST)
            settings_obj.visibility = vis

        if 'auto_title' in request.data:
            settings_obj.auto_title = bool(request.data['auto_title'])

        settings_obj.updated_by = request.user
        settings_obj.save()

        return Response({
            "message": "AI summary settings updated successfully.",
            "summary_prompt": settings_obj.summary_prompt,
            "visibility": settings_obj.visibility,
            "auto_title": settings_obj.auto_title,
            "updated_by_email": settings_obj.updated_by.email if settings_obj.updated_by else None,
            "updated_at": settings_obj.updated_at.isoformat() if settings_obj.updated_at else None
        }, status=status.HTTP_200_OK)


class SessionSummaryView(APIView):
    """
    GET /api/liveclass/sessions/{id}/summary/
    Returns AI summary for session scoped to visibility settings:
    - Admin: always allowed
    - Faculty: allowed if visibility is ADMIN_FACULTY or ADMIN_FACULTY_LEARNERS
    - Participant: allowed if visibility is ADMIN_FACULTY_LEARNERS
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin_user = is_admin(user)
        is_faculty_user = is_faculty(user) and session.faculty_id == user.id
        is_participant = is_student(user) and SessionParticipant.objects.filter(
            session=session,
            student=user,
            status=SessionParticipant.BOOKED
        ).exists()

        settings_obj = AISummarySettings.get_settings()
        visibility = settings_obj.visibility

        allowed = False
        if is_admin_user:
            allowed = True
        elif is_faculty_user and visibility in [AISummarySettings.ADMIN_FACULTY, AISummarySettings.ADMIN_FACULTY_LEARNERS]:
            allowed = True
        elif is_participant and visibility == AISummarySettings.ADMIN_FACULTY_LEARNERS:
            allowed = True

        if not allowed:
            return Response({
                "error_code": FORBIDDEN,
                "detail": "You do not have permission to view the AI summary for this session."
            }, status=status.HTTP_403_FORBIDDEN)

        summary = getattr(session, 'ai_summary', None)
        if not summary:
            return Response({
                "session_id": session.id,
                "status": SessionAISummary.PENDING,
                "summary_text": "",
                "ai_title": "",
                "generated_at": None,
            }, status=status.HTTP_200_OK)

        return Response({
            "id": summary.id,
            "session_id": session.id,
            "status": summary.status,
            "summary_text": summary.summary_text,
            "ai_title": summary.ai_title,
            "model_name": summary.model_name if is_admin_user else "",
            "last_error": summary.last_error if is_admin_user else "",
            "generated_at": summary.generated_at.isoformat() if summary.generated_at else None,
            "created_at": summary.created_at.isoformat(),
        }, status=status.HTTP_200_OK)


class SessionSummaryRegenerateView(APIView):
    """
    POST /api/liveclass/sessions/{id}/summary/regenerate/
    Admin only: Triggers regeneration of AI summary.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can regenerate session summaries."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        summary = getattr(session, 'ai_summary', None)
        if summary:
            summary.status = SessionAISummary.PENDING
            summary.last_error = ''
            summary.save(update_fields=['status', 'last_error', 'updated_at'])

        from liveclass.recording_sync import sync_session_recordings_and_summary
        sync_session_recordings_and_summary(session, force=True)

        return Response({
            "message": "AI summary generation re-enqueued successfully.",
            "session_id": session.id
        }, status=status.HTTP_200_OK)


class SessionEndView(APIView):
    """
    POST /api/liveclass/sessions/{session_id}/end/
    Ends an active or scheduled session (admin or assigned faculty only).
    1. Ends Zoom meeting via Zoom API if online.
    2. Polls Zoom API for recordings if online.
    3. Dev/fake mode fallback: if no transcript is stored yet, automatically imports
       the dev fixture transcript so AI Summary runs without manual commands.
    4. Triggers AI Summary generation from transcript.
    5. Marks session as COMPLETED and updates credit ledger.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        user = request.user
        try:
            session = Session.objects.select_related(
                'course_subject__course',
                'course_subject__subject',
                'faculty'
            ).get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        is_admin_user = is_admin(user)
        is_session_faculty = is_faculty(user) and session.faculty_id == user.id

        if not (is_admin_user or is_session_faculty):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only an administrator or the session's assigned faculty can end this session."
            }, status=status.HTTP_403_FORBIDDEN)

        if session.status == Session.COMPLETED:
            return Response({
                "session_id": session.id,
                "status": session.status,
                "message": "Session is already completed."
            }, status=status.HTTP_200_OK)

        if session.status == Session.CANCELLED:
            return Response({
                "error_code": "SESSION_CANCELLED",
                "detail": "Cannot end a cancelled session."
            }, status=status.HTTP_400_BAD_REQUEST)

        now = timezone.now()

        # Enforce condition: session must have been started
        is_started = False
        if session.mode == Session.ONLINE:
            meeting = getattr(session, 'zoom_meeting', None)
            if meeting and (meeting.status in [ZoomMeeting.LIVE, ZoomMeeting.ENDED] or meeting.started_at):
                is_started = True
            if not is_started:
                return Response({
                    "error_code": "SESSION_NOT_STARTED",
                    "detail": "Cannot end this session because the Zoom meeting has not been started yet."
                }, status=status.HTTP_400_BAD_REQUEST)
        else:
            # Offline in-person session: manual completion option for Admin or assigned Faculty
            # Must have reached scheduled start time
            if now < session.start_at:
                return Response({
                    "error_code": "SESSION_NOT_STARTED",
                    "detail": "Cannot end offline session before its scheduled start time."
                }, status=status.HTTP_400_BAD_REQUEST)
            is_started = True

        ai_triggered = False

        # If ONLINE, handle Zoom meeting and recordings
        if session.mode == Session.ONLINE:
            meeting = getattr(session, 'zoom_meeting', None)
            if meeting:
                # End Zoom meeting if ready or live
                if meeting.status in [ZoomMeeting.LIVE, ZoomMeeting.READY]:
                    try:
                        client = get_zoom_client()
                        if hasattr(client, 'end_meeting') and meeting.zoom_meeting_id:
                            client.end_meeting(meeting.zoom_meeting_id)
                    except Exception as e:
                        logger.warning(f"Could not end Zoom meeting via API for session #{session_id}: {e}")

                    meeting.status = ZoomMeeting.ENDED
                    meeting.ended_at = now
                    meeting.save(update_fields=['status', 'ended_at', 'updated_at'])

            # Automatically discover and synchronize the latest recordings (from Cloud or local Zoom folder by session start time/topic)
            # Transcribes audio with Gemini and triggers AI summary
            from liveclass.recording_sync import sync_session_recordings_and_summary
            ai_triggered = sync_session_recordings_and_summary(session, force=True)

        # Mark Session as COMPLETED
        try:
            completed_session = mark_session_completed(session, actor=user, allow_early=True)
            if completed_session.mode == Session.ONLINE:
                try:
                    from liveclass.attendance_service import finalize_session_attendance
                    finalize_session_attendance(completed_session, actor=user, reason="manual_end", actual_end=now)
                except Exception as att_err:
                    logger.error(f"Error finalizing attendance on SessionEndView for session #{session_id}: {att_err}", exc_info=True)
                try:
                    from tutoring.zoom_service import reconcile_session_zoom_duration
                    reconcile_session_zoom_duration(completed_session, actual_end=now, actor=user)
                except Exception as rec_err:
                    logger.error(f"Error reconciling Zoom session #{session_id} duration on end: {rec_err}", exc_info=True)
            elif completed_session.mode == Session.OFFLINE:
                scheduled_minutes = completed_session.scheduled_minutes
                if scheduled_minutes and now < completed_session.end_at:
                    if now > completed_session.start_at:
                        elapsed_seconds = (now - completed_session.start_at).total_seconds()
                        elapsed_minutes = max(1, int(round(elapsed_seconds / 60.0)))
                    else:
                        elapsed_minutes = 1

                    if elapsed_minutes < scheduled_minutes:
                        unused_minutes = scheduled_minutes - elapsed_minutes
                        completed_session.actual_end_at = now
                        completed_session.actual_start_at = completed_session.start_at
                        completed_session.save(update_fields=['actual_end_at', 'actual_start_at', 'updated_at'])

                        try:
                            from payouts.services import adjust_session_completed_minutes
                            adjust_session_completed_minutes(
                                session=completed_session,
                                new_minutes=elapsed_minutes,
                                reason=f"Early offline session completion ({unused_minutes}m unused refunded)",
                                admin_user=user,
                                adjust_student_credits=True
                            )
                            completed_session.refresh_from_db()
                        except Exception as adj_err:
                            logger.error(f"Error adjusting completed minutes for early offline session #{session_id}: {adj_err}", exc_info=True)
        except Exception as e:
            from tutoring.views import service_error_response
            return service_error_response(e)

        return Response({
            "session_id": completed_session.id,
            "status": completed_session.status,
            "message": "Session ended and marked as completed successfully." + (" AI Summary generation started." if ai_triggered else ""),
            "ai_summary_triggered": ai_triggered
        }, status=status.HTTP_200_OK)


class SessionAttendanceReopenView(APIView):
    """
    POST /api/liveclass/sessions/{session_id}/attendance/reopen/
    Admin only safe fallback: reopens a prematurely closed session with audit trail.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can reopen a session."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        reason = request.data.get("reason", "").strip()
        if not reason:
            return Response({
                "error_code": "REASON_REQUIRED",
                "detail": "A reason is mandatory when reopening a session."
            }, status=status.HTTP_400_BAD_REQUEST)

        from liveclass.attendance_service import reopen_session, AttendanceServiceException
        try:
            reopened = reopen_session(session, request.user, reason)
            session_label = (getattr(reopened, 'title', '') or '').strip() or "Session"
            return Response({
                "message": f"{session_label} ({timezone.localtime(reopened.start_at).strftime('%d %b %Y, %I:%M %p') if reopened.start_at else ''}) has been reopened successfully.",
                "session_id": reopened.id,
                "status": reopened.status
            }, status=status.HTTP_200_OK)
        except AttendanceServiceException as e:
            return Response({"error_code": e.code, "detail": e.message}, status=status.HTTP_400_BAD_REQUEST)


class SessionAttendanceResetLockView(APIView):
    """
    POST /api/liveclass/sessions/{session_id}/attendance/reset-lock/
    Admin only: unlocks a user stuck in 'Already Joined'.
    """
    permission_classes = [IsAuthenticated]

    def post(self, request, session_id):
        if not is_admin(request.user):
            return Response({
                "error_code": FORBIDDEN,
                "detail": "Only administrators can reset attendance locks."
            }, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        user_id = request.data.get("user_id")
        reason = request.data.get("reason", "").strip()
        if not user_id or not reason:
            return Response({
                "error_code": "INVALID_PARAMS",
                "detail": "user_id and reason are required."
            }, status=status.HTTP_400_BAD_REQUEST)

        from user_manager.models import User
        target_user = User.objects.filter(id=user_id).first()
        if not target_user:
            return Response({"error_code": NOT_FOUND, "detail": "Target user not found."}, status=status.HTTP_404_NOT_FOUND)

        from liveclass.attendance_service import reset_participant_lock, AttendanceServiceException
        try:
            pa = reset_participant_lock(session, target_user, request.user, reason)
            return Response({
                "message": f"Lock reset successfully for {target_user.email}.",
                "user_id": target_user.id,
                "is_in_meeting": pa.is_in_meeting,
                "status": pa.status
            }, status=status.HTTP_200_OK)
        except AttendanceServiceException as e:
            return Response({"error_code": e.code, "detail": e.message}, status=status.HTTP_400_BAD_REQUEST)


class SessionAttendanceLogView(APIView):
    """
    GET /api/liveclass/sessions/{session_id}/attendance/log/
    Admin and Faculty view: returns the full event log, derived attendance, and flags.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request, session_id):
        is_admin_user = is_admin(request.user)
        is_session_faculty = is_faculty(request.user) and Session.objects.filter(id=session_id, faculty=request.user).exists()

        if not (is_admin_user or is_session_faculty):
            return Response({"error_code": FORBIDDEN, "detail": "Permission denied."}, status=status.HTTP_403_FORBIDDEN)

        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            return Response({"error_code": NOT_FOUND, "detail": "Session not found."}, status=status.HTTP_404_NOT_FOUND)

        from liveclass.models import SessionAttendanceEvent, ParticipantAttendance, AttendanceAuditLog
        events = list(SessionAttendanceEvent.objects.filter(session=session).order_by('zoom_event_time', 'id'))
        attendances = ParticipantAttendance.objects.filter(session=session).select_related('user')
        audit_logs = AttendanceAuditLog.objects.filter(session=session).select_related('actor', 'target_user').order_by('-created_at')

        # Collapse consecutive duplicate JOINED entries (e.g. legacy portal click + Zoom webhook) for clean display
        filtered_events = []
        active_joined_users = set()
        for e in events:
            uid_key = e.user_id or (e.zoom_participant_id or e.email or e.user_name)
            if e.event_type == SessionAttendanceEvent.EVENT_JOINED:
                if uid_key and uid_key in active_joined_users:
                    if e.zoom_participant_id:
                        # Replace older portal placeholder for this user with authoritative Zoom JOINED event
                        for idx in range(len(filtered_events) - 1, -1, -1):
                            prev_evt = filtered_events[idx]
                            prev_key = prev_evt.user_id or (
                                prev_evt.zoom_participant_id or prev_evt.email or prev_evt.user_name
                            )
                            if prev_key == uid_key and prev_evt.event_type == SessionAttendanceEvent.EVENT_JOINED:
                                is_prev_portal = (
                                    not prev_evt.zoom_participant_id
                                    and (
                                        prev_evt.raw_payload is None
                                        or (
                                            isinstance(prev_evt.raw_payload, dict)
                                            and prev_evt.raw_payload.get("source") == "portal_click"
                                        )
                                    )
                                )
                                if is_prev_portal:
                                    filtered_events[idx] = e
                                break
                    continue
                if uid_key:
                    active_joined_users.add(uid_key)
                filtered_events.append(e)
            elif e.event_type in (SessionAttendanceEvent.EVENT_LEFT, SessionAttendanceEvent.EVENT_ENDED):
                if e.event_type == SessionAttendanceEvent.EVENT_ENDED:
                    active_joined_users.clear()
                elif uid_key:
                    active_joined_users.discard(uid_key)
                filtered_events.append(e)
            else:
                filtered_events.append(e)

        events_data = [{
            "id": e.id,
            "role": e.role,
            "user_id": e.user_id,
            "user_name": e.user.name if e.user else e.user_name,
            "email": e.user.email if e.user else e.email,
            "event_type": e.event_type,
            "zoom_event_time": e.zoom_event_time.isoformat() if e.zoom_event_time else None,
            "zoom_participant_id": e.zoom_participant_id,
            "is_unidentified": e.is_unidentified,
            "unidentified_reason": e.unidentified_reason,
        } for e in filtered_events]

        attendances_data = [{
            "user_id": a.user_id,
            "name": a.user.name or a.user.email,
            "email": a.user.email,
            "role": a.role,
            "status": a.status,
            "is_in_meeting": a.is_in_meeting,
            "first_joined_at": a.first_joined_at.isoformat() if a.first_joined_at else None,
            "last_left_at": a.last_left_at.isoformat() if a.last_left_at else None,
            "total_attended_minutes": a.total_attended_minutes,
            "intervals": a.intervals,
        } for a in attendances]

        audit_data = [{
            "id": log.id,
            "actor": log.actor.name or log.actor.email,
            "action": log.action,
            "reason": log.reason,
            "target_user": log.target_user.email if log.target_user else None,
            "created_at": log.created_at.isoformat(),
        } for log in audit_logs]

        return Response({
            "session_id": session.id,
            "session_status": session.status,
            "is_finalized": session.is_finalized,
            "final_minutes": session.final_minutes or session.completed_minutes,
            "events": events_data,
            "logs": events_data,
            "attendances": attendances_data,
            "audit_logs": audit_data,
        }, status=status.HTTP_200_OK)


class StudentRecordingsListView(APIView):
    """
    GET /api/liveclass/student/recordings/?course_id=&course_subject_id=&topic_id=&search=
    Returns all recorded sessions (video, speech-to-text, and AI summary) for the logged-in student
    so they can browse all session tutorials in one place, bifurcated by Course & Subject.
    """
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not (is_admin(user) or is_faculty(user) or is_student(user) or is_parent(user)):
            return Response(
                {"error_code": FORBIDDEN, "detail": "You do not have permission to access session recordings."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if is_admin(user):
            base_qs = Session.objects.all()
        elif is_faculty(user):
            base_qs = Session.objects.filter(faculty=user)
        elif is_student(user):
            base_qs = Session.objects.filter(
                participants__student=user,
                participants__status=SessionParticipant.BOOKED,
            )
        else:
            from user_manager.models import StudentMetadata
            child_ids = list(
                StudentMetadata.objects.filter(Q(father=user) | Q(mother=user)).values_list('student_id', flat=True)
            )
            base_qs = Session.objects.filter(
                participants__student_id__in=child_ids,
                participants__status=SessionParticipant.BOOKED,
            )

        base_qs = (
            base_qs.filter(Q(recordings__isnull=False) | Q(ai_summary__isnull=False))
            .select_related(
                'course_subject__course',
                'course_subject__subject',
                'topic',
                'subtopic',
                'faculty',
                'ai_summary',
            )
            .prefetch_related('recordings', 'participants__student')
            .distinct()
            .order_by('-start_at')
        )

        # Build Course -> Subject tree from all recorded sessions before narrowing filters
        course_map = {}
        all_sessions_for_tree = list(base_qs)
        for s in all_sessions_for_tree:
            cs = s.course_subject
            if not cs or not cs.course_id:
                continue
            cid = cs.course_id
            if cid not in course_map:
                course_map[cid] = {
                    "course_id": cid,
                    "course_name": cs.course.name,
                    "subjects": {},
                }
            if cs.id not in course_map[cid]["subjects"]:
                course_map[cid]["subjects"][cs.id] = {
                    "course_subject_id": cs.id,
                    "subject_name": cs.subject.name if cs.subject else "",
                }

        courses_tree = [
            {
                "course_id": c["course_id"],
                "course_name": c["course_name"],
                "subjects": sorted(c["subjects"].values(), key=lambda x: x["subject_name"]),
            }
            for c in sorted(course_map.values(), key=lambda x: x["course_name"])
        ]

        topics_map = {}
        for s in all_sessions_for_tree:
            if not s.topic_id:
                continue
            cs = s.course_subject
            if s.topic_id not in topics_map:
                topics_map[s.topic_id] = {
                    "id": s.topic_id,
                    "name": s.topic.name,
                    "course_subject_id": s.course_subject_id,
                    "course_id": cs.course_id if cs else None,
                    "course_name": cs.course.name if cs and cs.course else "",
                    "subject_name": cs.subject.name if cs and cs.subject else "",
                    "subtopics": [],
                    "_seen_subtopics": set(),
                }
            if s.subtopic_id and s.subtopic_id not in topics_map[s.topic_id]["_seen_subtopics"]:
                topics_map[s.topic_id]["_seen_subtopics"].add(s.subtopic_id)
                topics_map[s.topic_id]["subtopics"].append({
                    "id": s.subtopic_id,
                    "name": s.subtopic.name if s.subtopic else "",
                })

        topics_tree = [
            {
                **{key: value for key, value in topic.items() if key != "_seen_subtopics"},
                "subtopics": sorted(topic["subtopics"], key=lambda subtopic: subtopic["name"]),
            }
            for topic in sorted(topics_map.values(), key=lambda item: item["name"])
        ]

        course_id = request.query_params.get('course_id')
        course_subject_id = request.query_params.get('course_subject_id')
        topic_id = request.query_params.get('topic_id')
        subtopic_id = request.query_params.get('subtopic_id')
        start_date = (request.query_params.get('start_date') or '').strip()
        end_date = (request.query_params.get('end_date') or '').strip()
        search_q = (request.query_params.get('search') or '').strip()

        filtered_qs = base_qs
        if course_id and str(course_id).isdigit():
            filtered_qs = filtered_qs.filter(course_subject__course_id=int(course_id))
        if course_subject_id and str(course_subject_id).isdigit():
            filtered_qs = filtered_qs.filter(course_subject_id=int(course_subject_id))
        if topic_id and str(topic_id).isdigit():
            filtered_qs = filtered_qs.filter(topic_id=int(topic_id))
        if subtopic_id and str(subtopic_id).isdigit():
            filtered_qs = filtered_qs.filter(subtopic_id=int(subtopic_id))
        if start_date:
            filtered_qs = filtered_qs.filter(start_at__date__gte=start_date)
        if end_date:
            filtered_qs = filtered_qs.filter(start_at__date__lte=end_date)
        if search_q:
            filtered_qs = filtered_qs.filter(
                Q(title__icontains=search_q)
                | Q(topic__name__icontains=search_q)
                | Q(subtopic__name__icontains=search_q)
                | Q(faculty__name__icontains=search_q)
                | Q(participants__student__name__icontains=search_q)
                | Q(course_subject__course__name__icontains=search_q)
                | Q(course_subject__subject__name__icontains=search_q)
                | Q(ai_summary__summary_text__icontains=search_q)
            )

        settings_obj = AISummarySettings.get_settings()
        if is_admin(user):
            learner_can_view_summary = True
            recordings_visible = True
        elif is_faculty(user):
            learner_can_view_summary = settings_obj.visibility in [
                AISummarySettings.ADMIN_FACULTY,
                AISummarySettings.ADMIN_FACULTY_LEARNERS,
            ]
            recordings_visible = True
        else:
            learner_can_view_summary = settings_obj.visibility == AISummarySettings.ADMIN_FACULTY_LEARNERS
            recordings_visible = getattr(settings, 'RECORDING_VISIBLE_TO_PARTICIPANTS', True)

        from django.core.paginator import Paginator
        try:
            page_num = max(1, int(request.query_params.get('page', 1)))
        except (TypeError, ValueError):
            page_num = 1
        try:
            page_size = min(48, max(1, int(request.query_params.get('page_size', 12))))
        except (TypeError, ValueError):
            page_size = 12

        paginator = Paginator(filtered_qs, page_size)
        page_obj = paginator.get_page(page_num)

        results = []
        for s in page_obj.object_list:
            cs = s.course_subject
            recs = list(s.recordings.all())
            video_rec = next((r for r in recs if r.file_type == SessionRecording.VIDEO), None)
            transcript_rec = next((r for r in recs if r.file_type == SessionRecording.TRANSCRIPT), None)

            summary_obj = getattr(s, 'ai_summary', None)
            summary_payload = None
            if summary_obj:
                can_show = learner_can_view_summary and summary_obj.status == SessionAISummary.READY
                summary_payload = {
                    "status": summary_obj.status,
                    "summary_text": summary_obj.summary_text if can_show else "",
                    "ai_title": summary_obj.ai_title if can_show else "",
                }

            dur_mins = 0
            if s.end_at and s.start_at:
                dur_mins = max(0, int((s.end_at - s.start_at).total_seconds() // 60))

            booked_students = sorted(
                [
                    {
                        "id": p.student_id,
                        "name": (p.student.name if p.student else "") or (p.student.email if p.student else ""),
                    }
                    for p in s.participants.all()
                    if p.status == SessionParticipant.BOOKED and p.student
                ],
                key=lambda x: (x["name"] or "").lower(),
            )

            results.append({
                "session_id": s.id,
                "title": s.title or (f"{cs.course.name} - {cs.subject.name}" if cs else "Tutoring Session"),
                "session_type": s.session_type,
                "start_at": s.start_at.isoformat() if s.start_at else None,
                "end_at": s.end_at.isoformat() if s.end_at else None,
                "duration_minutes": dur_mins,
                "course_id": cs.course_id if cs else None,
                "course_name": cs.course.name if cs and cs.course else "",
                "course_subject_id": cs.id if cs else None,
                "subject_name": cs.subject.name if cs and cs.subject else "",
                "topic_id": s.topic_id,
                "topic_name": s.topic.name if s.topic else "",
                "subtopic_id": s.subtopic_id,
                "subtopic_name": s.subtopic.name if s.subtopic else "",
                "faculty_name": (s.faculty.name if s.faculty else "") or (s.faculty.email if s.faculty else ""),
                "participants": booked_students,
                "participant_count": len(booked_students),
                "mp4_recording": (
                    {
                        "id": video_rec.id,
                        "status": video_rec.status,
                        "size_bytes": video_rec.size_bytes,
                    }
                    if (video_rec and recordings_visible)
                    else None
                ),
                "transcript_recording": (
                    {
                        "id": transcript_rec.id,
                        "status": transcript_rec.status,
                    }
                    if (transcript_rec and recordings_visible)
                    else None
                ),
                "ai_summary": summary_payload,
            })

        return Response(
            {
                "courses": courses_tree,
                "topics": topics_tree,
                "count": paginator.count,
                "page": page_obj.number,
                "page_size": page_size,
                "results": results,
            },
            status=status.HTTP_200_OK,
        )


