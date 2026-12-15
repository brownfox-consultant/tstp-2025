import json
import zipfile
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

import fitz
from openpyxl import Workbook
from django.test import SimpleTestCase
from django.core.files.uploadedfile import SimpleUploadedFile

from course_manager.views import QuestionViewSet
from course_manager.ai_question_files import extract_source_material


class AiQuestionGenerationTests(SimpleTestCase):
    def test_missing_provider_key_is_reported(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": ""}):
            response = QuestionViewSet().generate_ai_questions(SimpleNamespace(data={}))
        self.assertEqual(response.status_code, 503)
        self.assertIn("OPENAI_API_KEY", response.data["detail"])

    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_generation_uses_configured_key(self, select_related, topic_filter, urlopen):
        course_subject = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="English"),
        )
        select_related.return_value.filter.return_value.first.return_value = course_subject
        topic_filter.return_value.first.return_value = MagicMock()
        question = {
            "question": "Which option is correct?",
            "options": ["A", "B", "C", "D"],
            "correct_answers": ["A"],
        }
        provider_response = {"choices": [{"message": {"content": json.dumps({"questions": [question]})}}]}
        urlopen.return_value.__enter__.return_value.read.return_value = json.dumps(provider_response).encode()
        request = SimpleNamespace(data={
            "course_subject_id": 1,
            "topic": "Grammar",
            "sub_topic": "Parts of Speech",
            "count": 1,
            "filters": json.dumps({"difficulty": "HARD"}),
        })

        with patch("course_manager.views.settings.OPENAI_API_KEY", "test-key", create=True), patch.dict(
            "os.environ", {"OPENAI_API_KEY": "test-key", "OPENAI_QUESTION_MODEL": "gpt-4o-mini"}
        ):
            response = QuestionViewSet().generate_ai_questions(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["questions"][0]["question"], question["question"])
        self.assertEqual(urlopen.call_args.args[0].get_header("Authorization"), "Bearer test-key")
        self.assertEqual(urlopen.call_args.args[0].full_url, "https://api.openai.com/v1/chat/completions")
        payload = json.loads(urlopen.call_args.args[0].data)
        self.assertEqual(payload["model"], "gpt-4o-mini")
        self.assertIn('"difficulty": "HARD"', payload["messages"][1]["content"])
        self.assertIn("subtopic Parts of Speech", payload["messages"][1]["content"])

    @patch("course_manager.views.urllib.request.urlopen")
    @patch("course_manager.views.Topic.objects.filter")
    @patch("course_manager.views.CourseSubjects.objects.select_related")
    def test_openai_429_errors_are_reported(self, select_related, topic_filter, urlopen):
        select_related.return_value.filter.return_value.first.return_value = SimpleNamespace(
            course=SimpleNamespace(name="SAT"),
            subject=SimpleNamespace(name="English"),
        )
        topic_filter.return_value.first.return_value = MagicMock()
        request = SimpleNamespace(data={"course_subject_id": 1, "topic": "Grammar", "count": 1})
        cases = [
            ({"code": "insufficient_quota"}, "billing"),
            ({"code": "credit_balance_exhausted", "type": "insufficient_quota"}, "credits"),
            ({"code": "api_key_spend_limit_exceeded", "message": "API key limit reached"}, "api_key_spend_limit_exceeded"),
            ({"code": "slow_down", "type": "rate_limit_error"}, "Wait briefly"),
            ({"code": None}, "HTTP 429"),
        ]
        with patch("course_manager.views.settings.OPENAI_API_KEY", "test-key", create=True), patch.dict(
            "os.environ", {"OPENAI_API_KEY": "test-key"}
        ):
            for error, expected in cases:
                with self.subTest(error=error):
                    urlopen.side_effect = HTTPError(
                        "https://api.openai.com/v1/chat/completions", 429, "error", {},
                        BytesIO(json.dumps({"error": error}).encode()),
                    )
                    response = QuestionViewSet().generate_ai_questions(request)
                    self.assertEqual(response.status_code, 502)
                    self.assertIn(expected, response.data["detail"])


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
