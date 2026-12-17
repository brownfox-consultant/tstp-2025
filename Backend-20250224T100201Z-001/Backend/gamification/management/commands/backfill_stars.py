import datetime
from django.core.management.base import BaseCommand
from django.utils import timezone

from gamification.models import StarLedgerEntry
from gamification.services import (
    FULL_LENGTH_COMPLETION_BONUS,
    _is_full_length_truly_complete,
    _was_exited_mid_exam,
    award_full_length,
    award_practice,
    classify_full_length_test,
    compute_effective_full_length_score,
    stars_for_score,
)
from test_manager.models import PracticeTest, Test, TestSubmission


class Command(BaseCommand):
    help = "Backfill Student Stars idempotently for historical completed Full Length and Practice tests."

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Preview eligible tests without creating any StarLedgerEntry rows.",
        )
        parser.add_argument(
            "--from-date",
            type=str,
            default=None,
            help="Optional start date filter (YYYY-MM-DD).",
        )

    def handle(self, *args, **options):
        dry_run = options["dry_run"]
        from_date_str = options.get("from_date")
        from_dt = None

        if from_date_str:
            parsed = datetime.date.fromisoformat(from_date_str)
            from_dt = timezone.make_aware(
                datetime.datetime.combine(parsed, datetime.time.min),
                timezone.get_current_timezone(),
            )

        fl_qs = (
            TestSubmission.objects.select_related("test", "test__course", "student")
            .filter(
                status=TestSubmission.COMPLETED,
                test__test_type=Test.EXAM,
                test__is_sectional_test=False,
            )
            .order_by("completion_date", "id")
        )
        if from_dt:
            fl_qs = fl_qs.filter(completion_date__gte=from_dt)

        fl_candidates = 0
        fl_awarded = 0
        fl_stars_total = 0

        for sub in fl_qs.iterator():
            if not _is_full_length_truly_complete(sub):
                continue
            fl_candidates += 1
            score_done = StarLedgerEntry.objects.filter(
                idempotency_key=f"FL:{sub.test_id}:{sub.id}"
            ).exists()
            bonus_done = StarLedgerEntry.objects.filter(
                idempotency_key=f"FL_BONUS:{sub.student_id}:{sub.test_id}"
            ).exists()
            if score_done and (bonus_done or _was_exited_mid_exam(sub)):
                continue
            if dry_run:
                cat = classify_full_length_test(sub.test)
                if cat:
                    _, eval_score, _ = compute_effective_full_length_score(sub, cat)
                    tier_stars, rule_lbl = stars_for_score(sub.test.course, eval_score, category=cat)
                else:
                    tier_stars, rule_lbl = 0, None
                bonus_stars = (
                    FULL_LENGTH_COMPLETION_BONUS
                    if rule_lbl and not bonus_done and not _was_exited_mid_exam(sub)
                    else 0
                )
                preview_total = (0 if score_done else tier_stars) + bonus_stars
                if preview_total > 0:
                    fl_awarded += 1
                    fl_stars_total += preview_total
            else:
                entry = award_full_length(sub.id)
                if entry:
                    fl_awarded += 1
                    fl_stars_total += sum(
                        StarLedgerEntry.objects.filter(
                            test_submission=sub,
                            source_type=StarLedgerEntry.FULL_LENGTH,
                        ).values_list("stars", flat=True)
                    )

        pt_qs = (
            PracticeTest.objects.select_related("student", "course_subject__course", "result")
            .filter(result__status="COMPLETED", question_mode__isnull=False)
            .order_by("created_at", "id")
        )
        if from_dt:
            pt_qs = pt_qs.filter(created_at__gte=from_dt)

        pt_candidates = 0
        pt_awarded = 0
        pt_stars_total = 0

        for pt in pt_qs.iterator():
            pt_candidates += 1
            if StarLedgerEntry.objects.filter(idempotency_key=f"PT:{pt.id}").exists():
                continue
            if dry_run:
                pt_awarded += 1
            else:
                entry = award_practice(pt.id)
                if entry:
                    pt_awarded += 1
                    pt_stars_total += entry.stars

        mode_label = "DRY RUN" if dry_run else "APPLIED"
        self.stdout.write(
            f"[{mode_label}] Full Length checked={fl_candidates}, new_awards={fl_awarded}, stars={fl_stars_total}; "
            f"Practice checked={pt_candidates}, new_awards={pt_awarded}, stars={pt_stars_total}"
        )
