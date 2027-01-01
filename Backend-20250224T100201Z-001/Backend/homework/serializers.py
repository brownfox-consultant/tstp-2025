from decimal import Decimal
from django.utils import timezone
from rest_framework import serializers

from .models import (
    Homework,
    HomeworkAttachment,
    HomeworkSubmission,
    HomeworkSubmissionFile,
    HomeworkSubmissionHistory,
    MAX_HOMEWORK_FILE_SIZE_BYTES,
)


def validate_file_size(uploaded_file):
    if uploaded_file and uploaded_file.size > MAX_HOMEWORK_FILE_SIZE_BYTES:
        mb = round(uploaded_file.size / (1024 * 1024), 1)
        raise serializers.ValidationError(
            f"File '{uploaded_file.name}' is {mb} MB. Maximum allowed file size is 25 MB."
        )


def serialize_attachment(att):
    return {
        "id": att.id,
        "original_filename": att.original_filename or att.file.name.split("/")[-1],
        "file_size": att.file_size,
        "content_type": att.content_type,
        "created_at": att.created_at,
        "url": f"/api/homework/files/attachment/{att.id}/",
    }


def serialize_submission_file(sf):
    return {
        "id": sf.id,
        "file_role": sf.file_role,
        "original_filename": sf.original_filename or sf.file.name.split("/")[-1],
        "file_size": sf.file_size,
        "content_type": sf.content_type,
        "created_at": sf.created_at,
        "url": f"/api/homework/files/submission/{sf.id}/",
    }


def serialize_submission_history(entry):
    return {
        "id": entry.id,
        "action": entry.action,
        "actor_name": (entry.actor.name or entry.actor.email) if entry.actor else None,
        "note": entry.note,
        "is_late": entry.is_late,
        "marks_obtained": entry.marks_obtained,
        "criteria_scores": entry.criteria_scores or [],
        "files_snapshot": entry.files_snapshot or [],
        "created_at": entry.created_at,
    }


class HomeworkSubmissionSerializer(serializers.ModelSerializer):
    student_name = serializers.SerializerMethodField()
    student_email = serializers.CharField(source="student.email", read_only=True)
    evaluated_by_name = serializers.SerializerMethodField()
    display_status = serializers.CharField(read_only=True)
    is_overdue = serializers.BooleanField(read_only=True)
    student_files = serializers.SerializerMethodField()
    corrected_files = serializers.SerializerMethodField()
    resubmission_count = serializers.SerializerMethodField()
    history = serializers.SerializerMethodField()

    class Meta:
        model = HomeworkSubmission
        fields = [
            "id",
            "homework",
            "student",
            "student_name",
            "student_email",
            "status",
            "display_status",
            "is_overdue",
            "student_note",
            "submitted_at",
            "resubmitted_at",
            "resubmission_count",
            "is_late",
            "marks_obtained",
            "criteria_scores",
            "evaluation_feedback",
            "evaluated_by",
            "evaluated_by_name",
            "evaluated_at",
            "is_best_solution",
            "last_reminded_at",
            "student_files",
            "corrected_files",
            "history",
            "created_at",
            "updated_at",
        ]

    def get_student_name(self, obj):
        return obj.student.name or obj.student.email

    def get_evaluated_by_name(self, obj):
        if not obj.evaluated_by:
            return None
        return obj.evaluated_by.name or obj.evaluated_by.email

    def get_student_files(self, obj):
        return [
            serialize_submission_file(f)
            for f in obj.files.all()
            if f.file_role == HomeworkSubmissionFile.ROLE_STUDENT
        ]

    def get_corrected_files(self, obj):
        return [
            serialize_submission_file(f)
            for f in obj.files.all()
            if f.file_role == HomeworkSubmissionFile.ROLE_CORRECTED
        ]

    def get_resubmission_count(self, obj):
        return sum(
            1
            for h in obj.history.all()
            if h.action == HomeworkSubmissionHistory.ACTION_RESUBMITTED
        )

    def get_history(self, obj):
        return [serialize_submission_history(h) for h in obj.history.all()]


class HomeworkSummarySerializer(serializers.ModelSerializer):
    course_name = serializers.CharField(source="course_subject.course.name", read_only=True)
    subject_name = serializers.CharField(source="course_subject.subject.name", read_only=True)
    topic_name = serializers.SerializerMethodField()
    subtopic_name = serializers.SerializerMethodField()
    faculty_name = serializers.SerializerMethodField()
    session_title = serializers.SerializerMethodField()
    session_start_at = serializers.SerializerMethodField()
    session_type = serializers.SerializerMethodField()
    linked_material_name = serializers.SerializerMethodField()
    linked_practice_test_name = serializers.SerializerMethodField()
    linked_test_name = serializers.SerializerMethodField()
    attachments = serializers.SerializerMethodField()
    stats = serializers.SerializerMethodField()

    class Meta:
        model = Homework
        fields = [
            "id",
            "title",
            "description",
            "course_subject",
            "course_name",
            "subject_name",
            "topic",
            "topic_name",
            "subtopic",
            "subtopic_name",
            "session",
            "session_title",
            "session_start_at",
            "session_type",
            "linked_material",
            "linked_material_name",
            "linked_practice_test",
            "linked_practice_test_name",
            "linked_test",
            "linked_test_name",
            "audience_type",
            "faculty",
            "faculty_name",
            "status",
            "start_at",
            "due_at",
            "allow_late_submission",
            "allow_resubmission",
            "grading_mode",
            "max_marks",
            "enable_marking_criteria",
            "marking_criteria",
            "attachments",
            "stats",
            "published_at",
            "created_at",
            "updated_at",
        ]

    def get_topic_name(self, obj):
        return obj.topic.name if obj.topic else None

    def get_subtopic_name(self, obj):
        return obj.subtopic.name if obj.subtopic else None

    def get_faculty_name(self, obj):
        return obj.faculty.name or obj.faculty.email

    def get_session_title(self, obj):
        if not obj.session:
            return None
        return obj.session.title or f"{obj.session.course_subject.subject.name} Session"

    def get_session_start_at(self, obj):
        return obj.session.start_at if obj.session else None

    def get_session_type(self, obj):
        return obj.session.session_type if obj.session else None

    def get_linked_material_name(self, obj):
        return obj.linked_material.name if obj.linked_material else None

    def get_linked_practice_test_name(self, obj):
        return f"Practice Test #{obj.linked_practice_test_id}" if obj.linked_practice_test else None

    def get_linked_test_name(self, obj):
        return obj.linked_test.name if obj.linked_test else None

    def get_attachments(self, obj):
        return [serialize_attachment(a) for a in obj.attachments.all()]

    def get_stats(self, obj):
        subs = list(obj.submissions.all())
        now = timezone.now()
        total = len(subs)
        submitted = 0
        late_submitted = 0
        pending = 0
        overdue = 0
        resubmit_requested = 0
        graded = 0
        for s in subs:
            if s.status == HomeworkSubmission.STATUS_GRADED:
                graded += 1
            elif s.status == HomeworkSubmission.STATUS_RESUBMIT_REQUESTED:
                resubmit_requested += 1
            elif s.status == HomeworkSubmission.STATUS_LATE_SUBMITTED:
                late_submitted += 1
                submitted += 1
            elif s.status == HomeworkSubmission.STATUS_SUBMITTED:
                submitted += 1
            else:
                if obj.status == Homework.STATUS_PUBLISHED and obj.due_at and now > obj.due_at:
                    overdue += 1
                else:
                    pending += 1
        return {
            "total": total,
            "pending": pending,
            "overdue": overdue,
            "submitted": submitted,
            "late_submitted": late_submitted,
            "resubmit_requested": resubmit_requested,
            "graded": graded,
        }


def validate_marking_criteria_payload(criteria_raw, max_marks):
    """Validate and normalize marking criteria JSON list."""
    if not isinstance(criteria_raw, list) or len(criteria_raw) == 0:
        raise serializers.ValidationError("Add at least one marking criterion when Marking Criteria is enabled.")
    cleaned = []
    total = Decimal("0")
    for idx, item in enumerate(criteria_raw, start=1):
        name = str((item or {}).get("name", "")).strip()
        if not name:
            raise serializers.ValidationError(f"Criterion #{idx} requires a name.")
        try:
            c_max = Decimal(str((item or {}).get("max_marks", "")))
        except Exception:
            raise serializers.ValidationError(f"Criterion '{name}' must have a numeric max marks value.")
        if c_max <= 0:
            raise serializers.ValidationError(f"Criterion '{name}' max marks must be greater than 0.")
        cleaned.append({"name": name, "max_marks": float(c_max)})
        total += c_max
    if max_marks is not None and abs(total - Decimal(str(max_marks))) > Decimal("0.01"):
        raise serializers.ValidationError(
            f"Sum of marking criteria max marks ({total}) must equal Homework Maximum Marks ({max_marks})."
        )
    return cleaned, total
