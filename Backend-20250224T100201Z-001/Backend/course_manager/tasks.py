import logging
from types import SimpleNamespace

from celery import shared_task
from django.utils import timezone

from course_manager.models import AIQuestionGenerationJob


logger = logging.getLogger("course_manager")


@shared_task
def generate_ai_question_job(job_id):
    claimed = AIQuestionGenerationJob.objects.filter(
        id=job_id,
        status=AIQuestionGenerationJob.QUEUED,
    ).update(
        status=AIQuestionGenerationJob.RUNNING,
        updated_at=timezone.now(),
    )
    if not claimed:
        return AIQuestionGenerationJob.objects.get(id=job_id).status

    job = AIQuestionGenerationJob.objects.get(id=job_id)
    result_status = AIQuestionGenerationJob.FAILED
    result_questions = []
    result_error = ""

    try:
        from course_manager.views import AIQuestionGenerationCancelled, QuestionViewSet

        response = QuestionViewSet()._generate_ai_questions_sync(
            SimpleNamespace(data=job.request_data, FILES=None),
            is_cancelled=lambda: AIQuestionGenerationJob.objects.filter(
                id=job.id,
                status=AIQuestionGenerationJob.CANCELLED,
            ).exists(),
        )
        if response.status_code >= 400:
            result_error = response.data.get("detail", "Question generation failed.")
        else:
            result_status = AIQuestionGenerationJob.SUCCEEDED
            result_questions = response.data["questions"]
    except AIQuestionGenerationCancelled:
        return AIQuestionGenerationJob.CANCELLED
    except Exception:
        if AIQuestionGenerationJob.objects.filter(
            id=job.id,
            status=AIQuestionGenerationJob.CANCELLED,
        ).exists():
            return AIQuestionGenerationJob.CANCELLED
        logger.exception("AI question generation job %s failed unexpectedly", job.id)
        result_error = "Question generation failed unexpectedly. Please try again."

    updated = AIQuestionGenerationJob.objects.filter(id=job.id).exclude(
        status=AIQuestionGenerationJob.CANCELLED,
    ).update(
        status=result_status,
        questions=result_questions,
        error=result_error,
        updated_at=timezone.now(),
    )
    return result_status if updated else AIQuestionGenerationJob.CANCELLED
