import datetime
from django.core.management.base import BaseCommand
from django.db import transaction

from course_manager.models import FacultyCourseSubject
from user_manager.models import User
from availability.models import FacultyWorkingHours


DAY_MAP = {
    'mon': 0, 'monday': 0,
    'tue': 1, 'tuesday': 1,
    'wed': 2, 'wednesday': 2,
    'thu': 3, 'thursday': 3,
    'fri': 4, 'friday': 4,
    'sat': 5, 'saturday': 5,
    'sun': 6, 'sunday': 6,
}


def parse_days_argument(days_str):
    days_str = days_str.lower().strip()
    if days_str in ['mon-fri', 'mon-to-fri']:
        return [0, 1, 2, 3, 4]
    if days_str in ['all', 'everyday', 'mon-sun']:
        return [0, 1, 2, 3, 4, 5, 6]
    if days_str in ['mon-sat']:
        return [0, 1, 2, 3, 4, 5]

    result = []
    for part in days_str.split(','):
        part = part.strip()
        if part in DAY_MAP:
            result.append(DAY_MAP[part])
    return sorted(list(set(result))) or [0, 1, 2, 3, 4, 5, 6]


def parse_time_str(time_str):
    parts = time_str.strip().split(':')
    return datetime.time(int(parts[0]), int(parts[1]))


class Command(BaseCommand):
    help = "Seeds default weekly working hours for active faculty with subject assignments who have no hours set."

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Simulate seeding without committing changes to database.'
        )
        parser.add_argument(
            '--days',
            type=str,
            default='all',
            help='Days of the week to seed (default: all - 7 days).'
        )
        parser.add_argument(
            '--start',
            type=str,
            default='09:00',
            help='Start time in HH:MM format (default: 09:00).'
        )
        parser.add_argument(
            '--end',
            type=str,
            default='17:00',
            help='End time in HH:MM format (default: 17:00).'
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        days_str = options['days']
        start_str = options['start']
        end_str = options['end']

        weekdays = parse_days_argument(days_str)
        start_t = parse_time_str(start_str)
        end_t = parse_time_str(end_str)

        if end_t <= start_t:
            self.stderr.write(self.style.ERROR(f"End time ({end_t}) must be after start time ({start_t})."))
            return

        # Find active faculty who have at least one FacultyCourseSubject
        mapped_faculty_ids = FacultyCourseSubject.objects.filter(
            faculty__is_active=True,
            faculty__role__name='faculty'
        ).values_list('faculty_id', flat=True).distinct()

        eligible_faculty = User.objects.filter(id__in=mapped_faculty_ids)

        seeded_count = 0
        skipped_count = 0

        self.stdout.write(f"Evaluating {eligible_faculty.count()} mapped active faculty members...")

        for fac in eligible_faculty:
            # Check if faculty already has any working hours
            has_hours = FacultyWorkingHours.objects.filter(faculty=fac).exists()
            if has_hours:
                skipped_count += 1
                continue

            seeded_count += 1
            self.stdout.write(f"  -> Seeding faculty: {fac.name or fac.email} (ID: {fac.id})")

            if not dry_run:
                with transaction.atomic():
                    for wday in weekdays:
                        FacultyWorkingHours.objects.create(
                            faculty=fac,
                            weekday=wday,
                            start_time=start_t,
                            end_time=end_t
                        )

        status_prefix = "[DRY-RUN] " if dry_run else ""
        self.stdout.write(self.style.SUCCESS(
            f"{status_prefix}Summary: {seeded_count} faculty seeded, {skipped_count} skipped (already have hours configured). "
            f"Days: {weekdays}, Time: {start_t} - {end_t}."
        ))
