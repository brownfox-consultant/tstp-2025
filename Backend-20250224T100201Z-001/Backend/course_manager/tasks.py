import logging
from types import SimpleNamespace

from celery import shared_task

from course_manager.models import AIQuestionGenerationJob


logger = logging.getLogger("course_manager")


@shared_task
def generate_ai_question_job(job_id):
    job = AIQuestionGenerationJob.objects.get(id=job_id)
    job.status = AIQuestionGenerationJob.RUNNING
    job.save(update_fields=["status", "updated_at"])

    try:
        from course_manager.views import QuestionViewSet

        response = QuestionViewSet()._generate_ai_questions_sync(
            SimpleNamespace(data=job.request_data, FILES=None)
        )
        if response.status_code >= 400:
            job.status = AIQuestionGenerationJob.FAILED
            job.error = response.data.get("detail", "Question generation failed.")
        else:
            job.status = AIQuestionGenerationJob.SUCCEEDED
            job.questions = response.data["questions"]
            job.error = ""
    except Exception:
        logger.exception("AI question generation job %s failed unexpectedly", job.id)
        job.status = AIQuestionGenerationJob.FAILED
        job.error = "Question generation failed unexpectedly. Please try again."

    job.save(update_fields=["status", "questions", "error", "updated_at"])
    return job.status
