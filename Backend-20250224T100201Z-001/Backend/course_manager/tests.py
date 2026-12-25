import json
import uuid
import zipfile
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.error import URLError

import fitz
from openpyxl import Workbook
from django.test import SimpleTestCase
from django.core.files.uploadedfile import SimpleUploadedFile

from course_manager.views import QuestionViewSet
from course_manager.ai_question_files import extract_source_material


class AiQuestionGenerationTests(SimpleTestCase):
    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_generation_uses_local_ollama_model(self, select_related, topic_filter, urlopen):
        course_subject = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="Math"),
        )
        select_related.return_value.filter.return_value.first.return_value = course_subject
        topic_filter.return_value.first.return_value = MagicMock()
        question = {
            "question": "Which option is correct?",
            "options": ["A", "B", "C", "D"],
            "correct_answers": ["A"],
        }
        provider_response = {"response": json.dumps({"questions": [question]})}
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps(provider_response).encode()
        request = SimpleNamespace(data={
            "course_subject_id": 1,
            "topic": "Algebra",
            "count": 1,
        })

        with patch("course_manager.views.settings.OLLAMA_BASE_URL", "http://localhost:11434", create=True
        ), patch("course_manager.views.settings.OLLAMA_QUESTION_MODEL", "qwen3:4b", create=True), patch(
            "course_manager.views.settings.OLLAMA_QUESTION_TIMEOUT", 300, create=True
        ):
            response = QuestionViewSet()._generate_ai_questions_sync(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["questions"][0]["question"], question["question"])
        self.assertEqual(urlopen.call_args.args[0].full_url, "http://localhost:11434/api/generate")
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 300)
        payload = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(payload["model"], "qwen3:4b")
        questions_schema = payload["format"]["properties"]["questions"]
        self.assertEqual(questions_schema["minItems"], 1)
        self.assertEqual(questions_schema["maxItems"], 1)
        self.assertFalse(payload["think"])
        self.assertIn("Algebra", payload["prompt"])

    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_generation_rejects_answer_not_in_ollama_options(self, select_related, topic_filter, urlopen):
        select_related.return_value.filter.return_value.first.return_value = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="Math"),
        )
        topic_filter.return_value.first.return_value = MagicMock()
        question = {
            "question": "Which option is correct?",
            "options": ["A", "B", "C", "D"],
            "correct_answers": ["not an option"],
        }
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps({
            "response": json.dumps({"questions": [question]})
        }).encode()
        request = SimpleNamespace(data={"course_subject_id": 1, "topic": "Algebra", "count": 1})

        response = QuestionViewSet()._generate_ai_questions_sync(request)

        self.assertEqual(response.status_code, 502)
        self.assertIn("does not match", response.data["detail"])

    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_ten_ollama_questions_use_larger_context_and_return_full_batch(self, select_related, topic_filter, urlopen):
        select_related.return_value.filter.return_value.first.return_value = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="Math"),
        )
        topic_filter.return_value.first.return_value = MagicMock()
        questions = [
            {
                "question": f"Question {index}?",
                "options": ["A", "B", "C", "D"],
                "correct_answers": ["A"],
            }
            for index in range(10)
        ]
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps({
            "response": json.dumps({"questions": questions})
        }).encode()
        request = SimpleNamespace(data={
            "course_subject_id": 1,
            "topic": "Algebra",
            "count": 10,
        })

        with patch("course_manager.views.settings.OLLAMA_BASE_URL", "http://localhost:11434", create=True
        ), patch("course_manager.views.settings.OLLAMA_QUESTION_MODEL", "qwen3:4b", create=True), patch(
            "course_manager.views.settings.OLLAMA_QUESTION_TIMEOUT", 300, create=True
        ):
            response = QuestionViewSet()._generate_ai_questions_sync(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["questions"]), 10)
        payload = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(payload["options"]["num_ctx"], 8192)
        self.assertEqual(payload["options"]["num_predict"], 6000)
        questions_schema = payload["format"]["properties"]["questions"]
        self.assertEqual(questions_schema["minItems"], 10)
        self.assertEqual(questions_schema["maxItems"], 10)

    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_ollama_timeout_is_reported_as_gateway_timeout(self, select_related, topic_filter, urlopen):
        select_related.return_value.filter.return_value.first.return_value = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="Math"),
        )
        topic_filter.return_value.first.return_value = MagicMock()
        request = SimpleNamespace(data={
            "course_subject_id": 1,
            "topic": "Algebra",
            "count": 5,
        })

        with patch("course_manager.views.settings.OLLAMA_BASE_URL", "http://localhost:11434", create=True
        ), patch("course_manager.views.settings.OLLAMA_QUESTION_MODEL", "qwen3:4b", create=True), patch(
            "course_manager.views.settings.OLLAMA_QUESTION_TIMEOUT", 300, create=True
        ):
            for timeout_error in (
                TimeoutError("timed out"),
                URLError(TimeoutError("timed out")),
            ):
                with self.subTest(error=timeout_error):
                    urlopen.side_effect = timeout_error
                    response = QuestionViewSet()._generate_ai_questions_sync(request)
                    self.assertEqual(response.status_code, 504)
                    self.assertIn("within 600 seconds", response.data["detail"])
                    self.assertEqual(urlopen.call_args.kwargs["timeout"], 600)

    @patch("course_manager.tasks.generate_ai_question_job.delay")
    @patch("course_manager.views.AIQuestionGenerationJob.objects.create")
    def test_generation_request_is_queued(self, create_job, enqueue_job):
        job_id = uuid.uuid4()
        create_job.return_value = SimpleNamespace(
            id=job_id,
            status="QUEUED",
        )
        request = SimpleNamespace(
            method="POST",
            data={
                "course_subject_id": "2",
                "topic": "Algebra",
                "count": "5",
                "prompt": "Make questions",
                "filters": '{"difficulty":"MODERATE"}',
            },
            FILES={},
            user=SimpleNamespace(id=1),
        )

        response = QuestionViewSet().generate_ai_questions(request)

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.data["job_id"], str(job_id))
        create_job.assert_called_once()
        enqueue_job.assert_called_once_with(str(job_id))

    @patch("course_manager.views.get_object_or_404")
    def test_generation_status_is_restricted_to_requesting_user(self, get_job):
        job_id = uuid.uuid4()
        owner = SimpleNamespace(id=1)
        get_job.return_value = SimpleNamespace(
            id=job_id,
            status="RUNNING",
            questions=[],
            error="",
        )
        request = SimpleNamespace(
            method="GET",
            query_params={"job_id": str(job_id)},
            user=owner,
        )

        response = QuestionViewSet().generate_ai_questions(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["status"], "RUNNING")
        self.assertEqual(
            get_job.call_args.kwargs,
            {"id": job_id, "requested_by": owner},
        )

    @patch("course_manager.views.QuestionViewSet._generate_ai_questions_sync")
    @patch("course_manager.tasks.AIQuestionGenerationJob.objects.get")
    def test_celery_task_persists_generated_questions(self, get_job, generate_questions):
        from course_manager.tasks import generate_ai_question_job

        job = SimpleNamespace(
            id=uuid.uuid4(),
            request_data={"topic": "Algebra"},
            status="QUEUED",
            questions=[],
            error="",
            save=MagicMock(),
        )
        get_job.return_value = job
        expected_questions = [{"question": "Question", "options": ["A", "B", "C", "D"]}]
        generate_questions.return_value = SimpleNamespace(
            status_code=200,
            data={"questions": expected_questions},
        )

        result = generate_ai_question_job.run(str(job.id))

        self.assertEqual(result, "SUCCEEDED")
        self.assertEqual(job.status, "SUCCEEDED")
        self.assertEqual(job.questions, expected_questions)
        generate_questions.assert_called_once()


class AiQuestionSourceFileTests(SimpleTestCase):
    def test_extracts_csv_text(self):
        uploaded_file = SimpleUploadedFile("source.csv", b"Topic,Question\nGrammar,What is a noun?")

        source_material = extract_source_material([uploaded_file])

        self.assertIn("Topic, Question", source_material)
        self.assertIn("Grammar, What is a noun?", source_material)

    def test_extracts_docx_text(self):
        document_xml = (
            b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            b'<w:body><w:p><w:r><w:t>Word source text</w:t></w:r></w:p></w:body></w:document>'
        )
        document = BytesIO()
        with zipfile.ZipFile(document, "w") as archive:
            archive.writestr("word/document.xml", document_xml)
        uploaded_file = SimpleUploadedFile("source.docx", document.getvalue())

        self.assertIn("Word source text", extract_source_material([uploaded_file]))

    def test_extracts_pdf_text(self):
        document = fitz.open()
        page = document.new_page()
        page.insert_text((72, 72), "PDF source text")
        uploaded_file = SimpleUploadedFile("source.pdf", document.tobytes())
        document.close()

        self.assertIn("PDF source text", extract_source_material([uploaded_file]))

    def test_extracts_xlsx_text(self):
        workbook = Workbook()
        workbook.active.append(["Excel", "source text"])
        content = BytesIO()
        workbook.save(content)
        uploaded_file = SimpleUploadedFile("source.xlsx", content.getvalue())

        self.assertIn("Excel\tsource text", extract_source_material([uploaded_file]))

    def test_rejects_unsupported_source_files(self):
        uploaded_file = SimpleUploadedFile("source.doc", b"legacy Word document")

        with self.assertRaisesMessage(ValueError, "not a supported file"):
            extract_source_material([uploaded_file])
