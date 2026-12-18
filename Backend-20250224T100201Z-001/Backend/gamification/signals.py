import logging

from django.db import transaction
from django.db.models.signals import post_save
from django.dispatch import receiver

from test_manager.models import PracticeQuestionAnswer, QuestionAnswer, Test

from .models import StarLedgerEntry
from .services import _is_full_length_truly_complete
from .tasks import award_full_length_stars_task, sync_practice_stars_task

logger = logging.getLogger(__name__)


def _should_sync_timestamp(dt_val):
    if not dt_val:
        return False
    earliest = (
        StarLedgerEntry.objects.order_by("created_at")
        .values_list("created_at", flat=True)
        .first()
    )
    return earliest is None or dt_val >= earliest


@receiver(post_save, sender=QuestionAnswer)
def sync_full_length_stars_on_answer_reeval(
    sender, instance, created, update_fields, **kwargs
):
    """
    Trigger Gamification score/star sync when an existing Full Length QuestionAnswer
    has its `is_correct` flag updated by re-evaluation after an Admin answer-key edit.
    """
    if created or not update_fields or "is_correct" not in update_fields:
        return

    try:
        result = getattr(instance, "result", None)
        sub = getattr(result, "test_submission", None) if result else None
        if not sub or not sub.test_id:
            return
        if sub.test.test_type != Test.EXAM or sub.test.is_sectional_test:
            return

        has_existing = StarLedgerEntry.objects.filter(
            test_submission_id=sub.id,
            source_type=StarLedgerEntry.FULL_LENGTH,
        ).exists()
        if not has_existing:
            if not (
                _is_full_length_truly_complete(sub)
                and _should_sync_timestamp(sub.completion_date or result.created_at)
            ):
                return

        sub_id = sub.id
        transaction.on_commit(
            lambda sid=sub_id: award_full_length_stars_task.delay(sid),
            robust=True,
        )
    except Exception as exc:
        logger.exception("Error scheduling full-length star sync on re-eval: %s", exc)


@receiver(post_save, sender=PracticeQuestionAnswer)
def sync_practice_stars_on_answer_reeval(
    sender, instance, created, update_fields, **kwargs
):
    """
    Trigger Gamification star sync when an existing PracticeQuestionAnswer
    has its `is_correct` flag updated by re-evaluation after an Admin answer-key edit.
    """
    if created or not update_fields or "is_correct" not in update_fields:
        return

    try:
        pt_result = getattr(instance, "practice_test_result", None)
        if not pt_result or pt_result.status != "COMPLETED":
            return
        pt = getattr(pt_result, "practice_test", None)
        if not pt:
            return

        has_existing = StarLedgerEntry.objects.filter(
            practice_test_id=pt.id,
            source_type=StarLedgerEntry.PRACTICE,
        ).exists()
        if not has_existing and not _should_sync_timestamp(pt.created_at):
            return

        pt_id = pt.id
        transaction.on_commit(
            lambda pid=pt_id: sync_practice_stars_task.delay(pid),
            robust=True,
        )
    except Exception as exc:
        logger.exception("Error scheduling practice star sync on re-eval: %s", exc)
