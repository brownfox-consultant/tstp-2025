from django.core.management.base import BaseCommand
from django.utils import timezone
from tutoring.models import Session
from liveclass.tasks import create_zoom_meeting_task


class Command(BaseCommand):
    help = "Creates Zoom meetings for future ONLINE SCHEDULED sessions that currently have none."

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Simulate backfill without creating Zoom meetings.',
        )

    def handle(self, *args, **options):
        dry_run = options.get('dry_run', False)
        now = timezone.now()

        sessions = Session.objects.filter(
            mode=Session.ONLINE,
            status=Session.SCHEDULED,
            start_at__gt=now,
            zoom_meeting__isnull=True
        ).order_by('start_at')

        count = sessions.count()
        self.stdout.write(f"Found {count} future ONLINE SCHEDULED session(s) without Zoom meetings.")

        if dry_run:
            for s in sessions:
                self.stdout.write(f"[DRY-RUN] Would create Zoom meeting for Session #{s.id} ({s.start_at})")
            self.stdout.write(self.style.SUCCESS("Dry run completed."))
            return

        created_count = 0
        for s in sessions:
            self.stdout.write(f"Enqueuing Zoom meeting creation for Session #{s.id}...")
            create_zoom_meeting_task.delay(s.id)
            created_count += 1

        self.stdout.write(self.style.SUCCESS(f"Successfully enqueued {created_count} Zoom meeting creation task(s)."))
