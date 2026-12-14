from rest_framework import serializers

from .models import StarLedgerEntry


class StarLedgerEntrySerializer(serializers.ModelSerializer):
    test_name = serializers.SerializerMethodField()
    test_date = serializers.SerializerMethodField()
    practice_course_subject = serializers.SerializerMethodField()
    practice_mode = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = StarLedgerEntry
        fields = [
            "id",
            "entry_type",
            "source_type",
            "stars",
            "stars_before_cap",
            "test_id",
            "test_name",
            "test_submission_id",
            "practice_test_id",
            "practice_course_subject",
            "practice_mode",
            "score",
            "correct_count",
            "rule_label",
            "reason",
            "created_by_name",
            "test_date",
            "created_at",
        ]

    def get_test_name(self, obj):
        if obj.source_type == StarLedgerEntry.FULL_LENGTH and obj.test:
            return obj.test.name
        if obj.source_type == StarLedgerEntry.PRACTICE and obj.practice_test:
            cs = obj.practice_test.course_subject
            if cs and cs.course and cs.subject:
                return f"Practice: {cs.course.name} - {cs.subject.name}"
            return "Practice Test"
        return obj.rule_label or "Manual Adjustment"

    def get_test_date(self, obj):
        if obj.test_submission and obj.test_submission.completion_date:
            return obj.test_submission.completion_date
        if obj.practice_test and obj.practice_test.updated_at:
            return obj.practice_test.updated_at
        return obj.created_at

    def get_practice_course_subject(self, obj):
        if obj.practice_test and obj.practice_test.course_subject:
            cs = obj.practice_test.course_subject
            return f"{cs.course.name} - {cs.subject.name}"
        return None

    def get_practice_mode(self, obj):
        if obj.practice_test:
            return obj.practice_test.question_mode
        return None

    def get_created_by_name(self, obj):
        if obj.created_by:
            return obj.created_by.name or obj.created_by.email
        return None
