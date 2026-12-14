import logging
from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(bind=True, max_retries=3, default_retry_delay=30)
def award_full_length_stars_task(self, submission_id):
    """Idempotently award stars after Full Length Test completion."""
    from .services import award_full_length

    try:
        award_full_length(submission_id)
    except Exception as exc:
        logger.exception("Error awarding full-length stars for submission %s: %s", submission_id, exc)
        raise self.retry(exc=exc)


@shared_task(bind=True, max_retries=3, default_retry_delay=30)
def award_practice_stars_task(self, practice_test_id):
    """Idempotently award stars after Practice Test completion."""
    from .services import award_practice

    try:
        award_practice(practice_test_id)
    except Exception as exc:
        logger.exception("Error awarding practice stars for practice_test %s: %s", practice_test_id, exc)
        raise self.retry(exc=exc)
