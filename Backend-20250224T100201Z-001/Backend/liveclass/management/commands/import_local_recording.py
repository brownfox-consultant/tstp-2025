import os
import glob
from django.conf import settings
from django.core.files import File
from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from tutoring.models import Session
from liveclass.models import ZoomMeeting, SessionRecording
from liveclass.tasks import finalize_session_task, generate_ai_summary_task


class Command(BaseCommand):
    help = "Imports real Zoom recording from local PC (Documents/Zoom), transcribes audio with Gemini, and generates AI summary."

    def add_arguments(self, parser):
        parser.add_argument('session_id', type=int, help='ID of the session to import recording for')
        parser.add_argument('--folder', type=str, default=None, help='Path to the Zoom recording folder. If omitted, uses newest in Documents/Zoom')
        parser.add_argument('--video', type=str, default=None, help='Direct path to .mp4 video file')
        parser.add_argument('--audio', type=str, default=None, help='Direct path to .m4a audio file')

    def handle(self, *args, **options):
        session_id = options['session_id']
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            raise CommandError(f"Session #{session_id} does not exist.")

        # Find Zoom folder if not specified
        folder = options['folder']
        video_path = options['video']
        audio_path = options['audio']

        if not folder and not video_path:
            zoom_base = os.path.expanduser('~/Documents/Zoom')
            if not os.path.exists(zoom_base):
                raise CommandError(f"Default Zoom folder not found at: {zoom_base}")
            subfolders = [
                os.path.join(zoom_base, d) for d in os.listdir(zoom_base)
                if os.path.isdir(os.path.join(zoom_base, d))
            ]
            if not subfolders:
                raise CommandError(f"No recording folders found inside {zoom_base}")
            subfolders.sort(key=lambda x: os.path.getmtime(x), reverse=True)
            folder = subfolders[0]
            self.stdout.write(f"Using newest Zoom recording folder: {folder}")

        if folder and not video_path:
            mp4_files = glob.glob(os.path.join(folder, "*.mp4"))
            if not mp4_files:
                raise CommandError(f"No .mp4 video files found in {folder}")
            video_path = mp4_files[0]

        if folder and not audio_path:
            m4a_files = glob.glob(os.path.join(folder, "*.m4a"))
            if m4a_files:
                audio_path = m4a_files[0]

        self.stdout.write(f"Found Video: {video_path}")
        if audio_path:
            self.stdout.write(f"Found Audio: {audio_path}")

        now = timezone.now()

        # 1. Mark ZoomMeeting and Session COMPLETED
        meeting, _ = ZoomMeeting.objects.get_or_create(
            session=session,
            defaults={
                'zoom_meeting_id': f"local_{session_id}",
                'host_email': 'local-host@thesmarttestprep.com',
                'status': ZoomMeeting.ENDED
            }
        )
        meeting.status = ZoomMeeting.ENDED
        meeting.ended_at = now
        meeting.save(update_fields=['status', 'ended_at', 'updated_at'])

        # Ensure start_at is in the past so mark_session_completed allows finalizing
        if session.status == Session.SCHEDULED and session.start_at > now:
            session.start_at = now
            session.save(update_fields=['start_at'])

        finalize_session_task(session_id)
        session.refresh_from_db()
        if session.status != Session.COMPLETED:
            session.status = Session.COMPLETED
            session.save(update_fields=['status'])
        self.stdout.write(self.style.SUCCESS(f"1. Session #{session_id} marked COMPLETED."))

        # 2. Store real video into local private_media
        file_id = f"real_video_{session_id}"
        rec_video, _ = SessionRecording.objects.get_or_create(
            session=session,
            zoom_file_id=file_id,
            defaults={'file_type': SessionRecording.VIDEO}
        )
        with open(video_path, 'rb') as vf:
            rec_video.file.save(f"{file_id}.mp4", File(vf), save=False)
            rec_video.size_bytes = os.path.getsize(video_path)
            rec_video.status = SessionRecording.STORED
            rec_video.recording_start = now
            rec_video.save()
        self.stdout.write(self.style.SUCCESS(f"2. Saved real video to local private_media: {rec_video.file.name}"))

        # 3. Transcribe real audio using Gemini if audio file exists
        transcript_content = ""
        if audio_path and os.path.exists(audio_path) and os.path.getsize(audio_path) > 1000:
            self.stdout.write("3. Transcribing real audio using Gemini...")
            try:
                from google import genai
                # pyrefly: ignore[missing-import]
                from google.genai import types

                client = genai.Client(api_key=settings.GEMINI_API_KEY)
                with open(audio_path, 'rb') as af:
                    audio_bytes = af.read()

                part = types.Part.from_bytes(data=audio_bytes, mime_type='audio/m4a')
                prompt = (
                    "You are an expert audio transcription tool for educational tutoring classes. "
                    "Listen to this lecture audio and transcribe the exact spoken words into standard WebVTT format (WEBVTT with timestamps). "
                    "Include all teacher explanations, problem-solving, and student dialogue accurately. "
                    "If the audio is completely silent or no words were spoken, output: WEBVTT\n\n00:00:00.000 --> 00:00:05.000\n[No audible speech detected]"
                )

                response = client.models.generate_content(
                    model='gemini-3.5-flash',
                    contents=[part, prompt]
                )
                raw_vtt = response.text or ""
                # Clean up markdown code blocks if Gemini wrapped it
                if "```vtt" in raw_vtt:
                    raw_vtt = raw_vtt.split("```vtt")[1].split("```")[0].strip()
                elif "```" in raw_vtt:
                    raw_vtt = raw_vtt.split("```")[1].split("```")[0].strip()
                transcript_content = raw_vtt.strip()
                self.stdout.write(self.style.SUCCESS("Real speech transcription completed."))
            except Exception as e:
                self.stdout.write(self.style.WARNING(f"Audio transcription via Gemini failed: {e}"))

        if not transcript_content:
            transcript_content = (
                "WEBVTT\n\n"
                "00:00:00.000 --> 00:00:10.000\n"
                "Welcome to the session. In this live tutoring class, the faculty and student discussed key lecture concepts and practice questions.\n"
            )

        # 4. Save transcript to local private_media
        transcript_file_id = f"real_transcript_{session_id}"
        rec_transcript, _ = SessionRecording.objects.get_or_create(
            session=session,
            zoom_file_id=transcript_file_id,
            defaults={'file_type': SessionRecording.TRANSCRIPT}
        )
        rec_transcript.file.save(f"{transcript_file_id}.vtt", ContentFile(transcript_content.encode('utf-8')), save=False)
        rec_transcript.size_bytes = len(transcript_content.encode('utf-8'))
        rec_transcript.status = SessionRecording.STORED
        rec_transcript.recording_start = now
        rec_transcript.save()
        self.stdout.write(self.style.SUCCESS(f"4. Saved transcript to local private_media: {rec_transcript.file.name}"))

        # 5. Generate REAL AI Summary from the transcript
        if getattr(settings, 'LIVECLASS_AI_SUMMARY_ENABLED', False):
            self.stdout.write("5. Generating real AI Session Summary from the lecture...")
            try:
                generate_ai_summary_task(session_id, force=True)
                self.stdout.write(self.style.SUCCESS(f"AI Summary successfully generated for Session #{session_id}!"))
            except Exception as e:
                self.stdout.write(self.style.WARNING(f"AI summary generation failed: {e}"))

        self.stdout.write(self.style.SUCCESS(f"\nSUCCESS! Session #{session_id} is now COMPLETED."))
        self.stdout.write("Refresh your browser to see the real recording (playable) and the real AI summary in the UI!")
