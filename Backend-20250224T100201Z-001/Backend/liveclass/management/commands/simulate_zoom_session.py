import os
from django.conf import settings
from django.core.files import File
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone
from tutoring.models import Session
from liveclass.models import ZoomMeeting, SessionRecording
from liveclass.tasks import finalize_session_task


class Command(BaseCommand):
    help = "Simulates Zoom webhook lifecycle (started, ended, recording, transcript) for a session in dev mode."

    def add_arguments(self, parser):
        parser.add_argument('session_id', type=int, help='ID of the session to simulate')
        parser.add_argument('--video', type=str, default=None, help='Custom path to video .mp4 file')
        parser.add_argument('--transcript', type=str, default=None, help='Custom path to transcript .vtt file')
        parser.add_argument('--skip-transcript', action='store_true', help='Skip transcript completion simulation')

    def handle(self, *args, **options):
        app_env = getattr(settings, 'APP_ENV', 'development').lower()
        if app_env == 'production':
            raise CommandError("simulate_zoom_session is strictly prohibited in production!")

        session_id = options['session_id']
        try:
            session = Session.objects.get(id=session_id)
        except Session.DoesNotExist:
            raise CommandError(f"Session #{session_id} does not exist.")

        meeting, _ = ZoomMeeting.objects.get_or_create(
            session=session,
            defaults={
                'zoom_meeting_id': f"sim_{session_id}",
                'host_email': 'sim-host@thesmarttestprep.com',
                'join_url': f"http://localhost:3000/liveclass/fake-zoom/?meeting_id={session_id}",
                'status': ZoomMeeting.READY
            }
        )

        now = timezone.now()

        # 1. Simulate meeting.started
        self.stdout.write(f"1. Simulating meeting.started for Session #{session_id}...")
        meeting.status = ZoomMeeting.LIVE
        meeting.started_at = now
        meeting.save(update_fields=['status', 'started_at', 'updated_at'])

        # 2. Simulate meeting.ended
        self.stdout.write(f"2. Simulating meeting.ended for Session #{session_id}...")
        meeting.status = ZoomMeeting.ENDED
        meeting.ended_at = now
        meeting.save(update_fields=['status', 'ended_at', 'updated_at'])

        # Finalize session
        finalize_session_task(session_id)
        self.stdout.write(self.style.SUCCESS(f"Session #{session_id} marked COMPLETED."))

        # 3. Simulate video recording.completed
        fixtures_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(__file__))), 'dev_fixtures')
        video_path = options['video'] or os.path.join(fixtures_dir, 'sample.mp4')
        if os.path.exists(video_path):
            self.stdout.write("3. Simulating recording.completed (Video)...")
            file_id = f"sim_video_{session_id}"
            rec_video, _ = SessionRecording.objects.get_or_create(
                session=session,
                zoom_file_id=file_id,
                defaults={'file_type': SessionRecording.VIDEO}
            )
            with open(video_path, 'rb') as f:
                rec_video.file.save(f"{file_id}.mp4", File(f), save=False)
                rec_video.size_bytes = os.path.getsize(video_path)
                rec_video.status = SessionRecording.STORED
                rec_video.recording_start = now
                rec_video.save()
            self.stdout.write(self.style.SUCCESS(f"Stored video recording #{rec_video.id}"))

        # 4. Simulate transcript completed
        if not options['skip_transcript']:
            vtt_path = options['transcript'] or os.path.join(fixtures_dir, 'sample.vtt')
            if os.path.exists(vtt_path):
                self.stdout.write("4. Simulating recording.transcript_completed (Transcript)...")
                file_id = f"sim_transcript_{session_id}"
                rec_vtt, _ = SessionRecording.objects.get_or_create(
                    session=session,
                    zoom_file_id=file_id,
                    defaults={'file_type': SessionRecording.TRANSCRIPT}
                )
                with open(vtt_path, 'rb') as f:
                    rec_vtt.file.save(f"{file_id}.vtt", File(f), save=False)
                    rec_vtt.size_bytes = os.path.getsize(vtt_path)
                    rec_vtt.status = SessionRecording.STORED
                    rec_vtt.recording_start = now
                    rec_vtt.save()
                self.stdout.write(self.style.SUCCESS(f"Stored transcript #{rec_vtt.id}"))

                # 5. Generate AI session summary from transcript
                if getattr(settings, 'LIVECLASS_AI_SUMMARY_ENABLED', False):
                    self.stdout.write("5. Generating AI session summary...")
                    try:
                        from liveclass.tasks import generate_ai_summary_task
                        generate_ai_summary_task(session_id, force=True)
                        self.stdout.write(self.style.SUCCESS(f"Generated AI summary for Session #{session_id}"))
                    except Exception as e:
                        self.stdout.write(self.style.WARNING(f"Could not generate AI summary: {e}"))

        self.stdout.write(self.style.SUCCESS(f"Simulate Zoom session #{session_id} completed successfully."))
