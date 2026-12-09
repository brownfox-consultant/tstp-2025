from django.core.management.base import BaseCommand
from course_manager.models import CourseEnrollment
from tutoring.models import CreditLedger
from tutoring.services import grant_opening_credits


class Command(BaseCommand):
    help = "Grants opening credits (3300) to students with at least one 1 on 1 course enrollment who lack an OPENING ledger entry."

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Simulate granting opening credits without committing to the database.',
        )

    def handle(self, *args, **options):
        dry_run = options.get('dry_run', False)

        # Find distinct students who have at least one enrollment with is_one_to_one=True
        candidate_student_ids = set(
            CourseEnrollment.objects.filter(is_one_to_one=True).values_list('student_id', flat=True)
        )

        # Filter out students who already have an OPENING ledger entry
        existing_opening_ids = set(
            CreditLedger.objects.filter(
                student_id__in=candidate_student_ids,
                entry_type=CreditLedger.OPENING
            ).values_list('student_id', flat=True)
        )

        students_to_grant = candidate_student_ids - existing_opening_ids

        self.stdout.write(
            self.style.NOTICE(
                f"Found {len(students_to_grant)} 1 on 1 student(s) lacking opening credits (out of {len(candidate_student_ids)} eligible)."
            )
        )

        if dry_run:
            self.stdout.write(self.style.WARNING("DRY RUN mode enabled. No database changes were made."))
            for student_id in sorted(students_to_grant):
                self.stdout.write(f"  [DRY RUN] Would grant 3300 credits to student ID {student_id}")
            return

        granted_count = 0
        for student_id in sorted(students_to_grant):
            entry = grant_opening_credits(student_id)
            if entry:
                granted_count += 1
                self.stdout.write(f"  Granted 3300 credits to student ID {student_id}")

        self.stdout.write(
            self.style.SUCCESS(f"Successfully granted opening credits to {granted_count} student(s).")
        )
