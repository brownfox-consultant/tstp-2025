import os
import re
import glob
import time
import logging
from datetime import datetime, timedelta
from django.conf import settings
from django.core.files import File
from django.core.files.base import ContentFile
from django.utils import timezone

from liveclass.models import ZoomMeeting, SessionRecording, SessionAISummary
from liveclass.zoom.client import get_zoom_client
from liveclass.tasks import generate_ai_summary_task

logger = logging.getLogger(__name__)


def find_local_zoom_recording_folder(session):
    """
    Locates the most relevant Zoom recording directory in ~/Documents/Zoom
    matching the session by start time and course/subject topic.
    Handles active Zoom conversion, timestamp parsing from folder names,
    and prevents collision with recordings already attached to other sessions.
    """
    zoom_base = os.path.expanduser('~/Documents/Zoom')
    if not os.path.exists(zoom_base):
        zoom_base = os.path.join(os.environ.get('USERPROFILE', ''), 'Documents', 'Zoom')

    if not os.path.exists(zoom_base):
        return None

    now_ts = timezone.now().timestamp()

    # If Zoom is currently converting a recent recording (contains .zoom files), wait briefly
    for _ in range(5):
        recent_converting = False
        try:
            for d in os.listdir(zoom_base):
                full_d = os.path.join(zoom_base, d)
                if os.path.isdir(full_d) and (now_ts - os.path.getmtime(full_d)) < 180:
                    if glob.glob(os.path.join(full_d, "*.zoom")):
                        recent_converting = True
                        break
        except Exception:
            pass

        if not recent_converting:
            break
        time.sleep(1.5)

    subfolders = [
        os.path.join(zoom_base, d) for d in os.listdir(zoom_base)
        if os.path.isdir(os.path.join(zoom_base, d))
    ]
    if not subfolders:
        return None

    # Filter folders that have at least one .mp4 or .m4a
    valid_folders = []
    for sf in subfolders:
        mp4s = glob.glob(os.path.join(sf, "*.mp4"))
        m4as = glob.glob(os.path.join(sf, "*.m4a"))
        if mp4s or m4as:
            valid_folders.append(sf)

    if not valid_folders:
        return None

    # Sort newest first by last modified time
    valid_folders.sort(key=lambda x: os.path.getmtime(x), reverse=True)

    # Match by Course and Subject in folder name
    course_name = ""
    subject_name = ""
    if hasattr(session, 'course_subject') and session.course_subject:
        if getattr(session.course_subject, 'course', None):
            course_name = session.course_subject.course.name.lower()
        if getattr(session.course_subject, 'subject', None):
            subject_name = session.course_subject.subject.name.lower()

    meeting = getattr(session, 'zoom_meeting', None)
    effective_start = (meeting.started_at if meeting and meeting.started_at else None) or session.start_at
    session_start_ts = effective_start.timestamp() if effective_start else 0

    best_match = None
    best_score = -999

    for sf in valid_folders:
        fname = os.path.basename(sf)
        fname_lower = fname.lower()
        mtime = os.path.getmtime(sf)

        # Parse start timestamp from folder name (YYYY-MM-DD HH.MM.SS)
        folder_ts = mtime
        m = re.match(r'^(\d{4}-\d{2}-\d{2})\s+(\d{2})\.(\d{2})\.(\d{2})', fname)
        if m:
            try:
                dt_str = f"{m.group(1)} {m.group(2)}:{m.group(3)}:{m.group(4)}"
                dt_naive = datetime.strptime(dt_str, "%Y-%m-%d %H:%M:%S")
                dt_local = timezone.make_aware(dt_naive, timezone.get_current_timezone())
                folder_ts = dt_local.timestamp()
            except Exception:
                folder_ts = mtime

        time_diff = abs(folder_ts - session_start_ts) if session_start_ts else 999999

        score = 0
        if subject_name and subject_name in fname_lower:
            score += 50
        if course_name and course_name in fname_lower:
            score += 30
        if "session" in fname_lower:
            score += 10

        # Time proximity bonuses
        if time_diff < 900:        # within 15 minutes of start
            score += 60
        elif time_diff < 3600:     # within 1 hour
            score += 40
        elif time_diff < 14400:    # within 4 hours
            score += 20

        # Avoid re-using a folder already attached to another session
        already_used = SessionRecording.objects.filter(
            zoom_file_id__contains=fname
        ).exclude(session=session).exists()
        if already_used:
            score -= 200

        if score > best_score:
            best_score = score
            best_match = sf

    if best_match and best_score >= 10:
        return best_match

    # Fallback to newest folder if modified within the last 24 hours and not already used
    for sf in valid_folders:
        fname = os.path.basename(sf)
        already_used = SessionRecording.objects.filter(
            zoom_file_id__contains=fname
        ).exclude(session=session).exists()
        if not already_used and abs(now_ts - os.path.getmtime(sf)) < 86400:
            return sf

    return valid_folders[0] if valid_folders else None


def transcribe_audio_with_gemini(audio_path):
    """
    Transcribes lecture audio into standard WebVTT format using Gemini speech-to-text.
    """
    if not audio_path or not os.path.exists(audio_path) or os.path.getsize(audio_path) < 1000:
        return ""

    try:
        from google import genai
        # pyrefly: ignore[missing-import]
        from google.genai import types

        api_key = getattr(settings, 'GEMINI_API_KEY', '')
        if not api_key:
            return ""

        client = genai.Client(api_key=api_key)
        with open(audio_path, 'rb') as af:
            audio_bytes = af.read()

        part = types.Part.from_bytes(data=audio_bytes, mime_type='audio/m4a')
        prompt = (
            "You are an expert speech-to-text transcription engine for educational tutoring classes. "
            "Listen to this complete lecture audio and produce a full speech-to-text transcription of the entire recording "
            "into standard WebVTT format (WEBVTT with timestamps). "
            "Transcribe all instructor explanations, formulas, student questions, discussions, and dialogue accurately from start to finish. "
            "If the audio is completely silent or no words were spoken, output: WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n[No audible speech detected]"
        )

        model_name = getattr(settings, 'GEMINI_MODEL', 'gemini-1.5-flash')
        response = client.models.generate_content(
            model=model_name,
            contents=[part, prompt]
        )
        raw_vtt = response.text or ""
        if "```vtt" in raw_vtt:
            raw_vtt = raw_vtt.split("```vtt")[1].split("```")[0].strip()
        elif "```" in raw_vtt:
            raw_vtt = raw_vtt.split("```")[1].split("```")[0].strip()
        return raw_vtt.strip()
    except Exception as e:
        logger.warning(f"Audio transcription via Gemini failed: {e}")
        return ""


def sync_session_recordings_and_summary(session, force=True):
    """
    Finds the latest recording for the session (from Zoom Cloud or local Zoom folder),
    saves real playable video, generates speech-to-text transcript, and triggers AI Summary.
    """
    now = timezone.now()

    # 1. Check Zoom Cloud Recordings if available
    meeting = getattr(session, 'zoom_meeting', None)
    if meeting and meeting.zoom_meeting_id:
        try:
            client = get_zoom_client()
            data = client.list_recordings(meeting.zoom_meeting_id)
            recording_files = data.get('recording_files', [])
            if recording_files:
                from liveclass.tasks import process_recording_completed_event
                process_recording_completed_event(session.id, data, event='sync_recording')
        except Exception as e:
            logger.info(f"Zoom cloud recordings check for session #{session.id}: {e}")

    # 2. Check local Zoom recording folder if no real video is stored yet
    stored_valid_video = SessionRecording.objects.filter(
        session=session,
        file_type=SessionRecording.VIDEO,
        status=SessionRecording.STORED,
        size_bytes__gt=5000  # greater than 5KB (not a stub)
    ).exists()

    if not stored_valid_video:
        local_folder = find_local_zoom_recording_folder(session)
        if local_folder:
            logger.info(f"Found local Zoom recording folder for session #{session.id}: {local_folder}")
            mp4_files = glob.glob(os.path.join(local_folder, "*.mp4"))
            m4a_files = glob.glob(os.path.join(local_folder, "*.m4a"))
            vtt_files = glob.glob(os.path.join(local_folder, "*.vtt"))

            video_path = mp4_files[0] if mp4_files else None
            audio_path = m4a_files[0] if m4a_files else None
            local_vtt_path = vtt_files[0] if vtt_files else None

            folder_name = os.path.basename(local_folder)
            safe_tag = re.sub(r'[^a-zA-Z0-9_-]', '_', folder_name)[:35]
            video_file_id = f"lz_{session.id}_{safe_tag}_v"[:64]
            transcript_file_id = f"lz_{session.id}_{safe_tag}_t"[:64]

            # Save real video file
            if video_path and os.path.exists(video_path) and os.path.getsize(video_path) > 5000:
                rec_vid, _ = SessionRecording.objects.get_or_create(
                    session=session,
                    file_type=SessionRecording.VIDEO,
                    defaults={'zoom_file_id': video_file_id}
                )
                with open(video_path, 'rb') as vf:
                    rec_vid.file.save(f"session_{session.id}_video.mp4", File(vf), save=False)
                    rec_vid.size_bytes = os.path.getsize(video_path)
                    rec_vid.status = SessionRecording.STORED
                    rec_vid.zoom_file_id = video_file_id
                    rec_vid.recording_start = session.start_at or now
                    rec_vid.save()
                logger.info(f"Saved real video ({rec_vid.size_bytes} bytes) for session #{session.id}")

            # Transcribe audio or use local vtt
            transcript_content = ""
            if local_vtt_path and os.path.exists(local_vtt_path):
                with open(local_vtt_path, 'r', encoding='utf-8', errors='replace') as f:
                    transcript_content = f.read()

            if not transcript_content and audio_path:
                transcript_content = transcribe_audio_with_gemini(audio_path)

            if transcript_content:
                rec_vtt, _ = SessionRecording.objects.get_or_create(
                    session=session,
                    file_type=SessionRecording.TRANSCRIPT,
                    defaults={'zoom_file_id': transcript_file_id}
                )
                rec_vtt.file.save(f"session_{session.id}_speech_to_text.vtt", ContentFile(transcript_content.encode('utf-8')), save=False)
                rec_vtt.size_bytes = len(transcript_content.encode('utf-8'))
                rec_vtt.status = SessionRecording.STORED
                rec_vtt.zoom_file_id = transcript_file_id
                rec_vtt.recording_start = session.start_at or now
                rec_vtt.save()
                logger.info(f"Saved real speech-to-text transcription ({rec_vtt.size_bytes} bytes) for session #{session.id}")

    # 3. Generate AI summary from stored transcript
    has_transcript = SessionRecording.objects.filter(
        session=session,
        file_type=SessionRecording.TRANSCRIPT,
        status=SessionRecording.STORED
    ).exists()

    if has_transcript and getattr(settings, 'LIVECLASS_AI_SUMMARY_ENABLED', False):
        try:
            summary_obj, _ = SessionAISummary.objects.get_or_create(
                session=session,
                defaults={'status': SessionAISummary.PENDING}
            )
            summary_obj.status = SessionAISummary.PENDING
            summary_obj.last_error = ''
            summary_obj.save(update_fields=['status', 'last_error', 'updated_at'])

            try:
                generate_ai_summary_task.delay(session.id, force=True)
            except Exception:
                generate_ai_summary_task(session.id, force=True)
            return True
        except Exception as e:
            logger.warning(f"Could not generate AI summary for session #{session.id}: {e}")

    return False

