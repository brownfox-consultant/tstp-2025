import json
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

from django.test import SimpleTestCase

from course_manager.views import QuestionViewSet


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
        request = SimpleNamespace(data={"course_subject_id": 1, "topic": "Grammar", "count": 1})

        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key", "OPENAI_QUESTION_MODEL": "gpt-4o-mini"}):
            response = QuestionViewSet().generate_ai_questions(request)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["questions"][0]["question"], question["question"])
        self.assertEqual(urlopen.call_args.args[0].get_header("Authorization"), "Bearer test-key")
        self.assertEqual(urlopen.call_args.args[0].full_url, "https://api.openai.com/v1/chat/completions")
        self.assertEqual(json.loads(urlopen.call_args.args[0].data)["model"], "gpt-4o-mini")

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
        with patch.dict("os.environ", {"OPENAI_API_KEY": "test-key"}):
            for error, expected in cases:
                with self.subTest(error=error):
                    urlopen.side_effect = HTTPError(
                        "https://api.openai.com/v1/chat/completions", 429, "error", {},
                        BytesIO(json.dumps({"error": error}).encode()),
                    )
                    response = QuestionViewSet().generate_ai_questions(request)
                    self.assertEqual(response.status_code, 502)
                    self.assertIn(expected, response.data["detail"])
