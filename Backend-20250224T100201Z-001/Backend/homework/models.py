from django.conf import settings
from django.db import models
from django.utils import timezone


MAX_HOMEWORK_FILE_SIZE_BYTES = 25 * 1024 * 1024  # 25 MB per file


class Homework(models.Model):
    AUDIENCE_SESSION = "SESSION"
    AUDIENCE_SELECTED = "SELECTED_STUDENTS"
    AUDIENCE_COURSE = "COURSE"
    AUDIENCE_CHOICES = [
        (AUDIENCE_SESSION, "Session Participants"),
        (AUDIENCE_SELECTED, "Selected Students"),
        (AUDIENCE_COURSE, "Entire Course"),
    ]

    STATUS_DRAFT = "DRAFT"
    STATUS_PUBLISHED = "PUBLISHED"
    STATUS_CLOSED = "CLOSED"
    STATUS_ARCHIVED = "ARCHIVED"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_PUBLISHED, "Published"),
        (STATUS_CLOSED, "Closed"),
        (STATUS_ARCHIVED, "Archived"),
    ]

    GRADING_GRADED = "GRADED"
    GRADING_UNGRADED = "UNGRADED"
    GRADING_CHOICES = [
        (GRADING_GRADED, "Graded"),
        (GRADING_UNGRADED, "Ungraded (Complete / Incomplete)"),
    ]

    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")

    course_subject = models.ForeignKey(
        "course_manager.CourseSubjects",
        on_delete=models.PROTECT,
        related_name="homeworks",
    )
    topic = models.ForeignKey(
        "course_manager.Topic",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="homeworks",
    )
    subtopic = models.ForeignKey(
        "course_manager.SubTopic",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="homeworks",
    )
    session = models.ForeignKey(
        "tutoring.Session",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="homeworks",
    )
    linked_material = models.ForeignKey(
        "course_manager.Material",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="linked_homeworks",
    )
    linked_test = models.ForeignKey(
        "test_manager.Test",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="linked_homeworks",
    )
    linked_practice_test = models.ForeignKey(
        "test_manager.PracticeTest",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="linked_homeworks",
    )

    audience_type = models.CharField(
        max_length=30, choices=AUDIENCE_CHOICES, default=AUDIENCE_SELECTED
    )
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="assigned_homeworks",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="created_homeworks",
    )

    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True
    )
    start_at = models.DateTimeField(null=True, blank=True)
    due_at = models.DateTimeField(null=True, blank=True, db_index=True)

    allow_late_submission = models.BooleanField(default=True)
    allow_resubmission = models.BooleanField(default=True)

    grading_mode = models.CharField(
        max_length=20, choices=GRADING_CHOICES, default=GRADING_GRADED
    )
    max_marks = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True
    )
    enable_marking_criteria = models.BooleanField(default=False)
    marking_criteria = models.JSONField(default=list, blank=True)

    published_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["faculty", "status"], name="hw_fac_status_idx"),
            models.Index(fields=["course_subject", "status"], name="hw_cs_status_idx"),
            models.Index(fields=["session"], name="hw_session_idx"),
        ]

    def __str__(self):
        return f"{self.title} [{self.status}]"


class HomeworkAttachment(models.Model):
    homework = models.ForeignKey(
        Homework, on_delete=models.CASCADE, related_name="attachments"
    )
    file = models.FileField(upload_to="homework/assignments/%Y/%m/")
    original_filename = models.CharField(max_length=255, blank=True, default="")
    file_size = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=150, blank=True, default="")
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="uploaded_hw_attachments",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return self.original_filename or f"Attachment #{self.pk}"


class HomeworkSubmission(models.Model):
    STATUS_PENDING = "PENDING"
    STATUS_SUBMITTED = "SUBMITTED"
    STATUS_LATE_SUBMITTED = "LATE_SUBMITTED"
    STATUS_RESUBMIT_REQUESTED = "RESUBMIT_REQUESTED"
    STATUS_GRADED = "GRADED"

    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_SUBMITTED, "Submitted"),
        (STATUS_LATE_SUBMITTED, "Late Submitted"),
        (STATUS_RESUBMIT_REQUESTED, "Resubmit Requested"),
        (STATUS_GRADED, "Graded"),
    ]

    homework = models.ForeignKey(
        Homework, on_delete=models.CASCADE, related_name="submissions"
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="homework_submissions",
    )
    status = models.CharField(
        max_length=25, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True
    )
    student_note = models.TextField(blank=True, default="")
    submitted_at = models.DateTimeField(null=True, blank=True)
    resubmitted_at = models.DateTimeField(null=True, blank=True)
    is_late = models.BooleanField(default=False)

    marks_obtained = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True
    )
    criteria_scores = models.JSONField(default=list, blank=True)
    evaluation_feedback = models.TextField(blank=True, default="")
    evaluated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="evaluated_hw_submissions",
    )
    evaluated_at = models.DateTimeField(null=True, blank=True)
    is_best_solution = models.BooleanField(default=False)
    last_reminded_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["student__name", "id"]
        unique_together = ("homework", "student")
        indexes = [
            models.Index(fields=["student", "status"], name="hw_sub_stud_stat_idx"),
            models.Index(fields=["homework", "status"], name="hw_sub_hw_stat_idx"),
        ]

    @property
    def is_overdue(self):
        return (
            self.status == self.STATUS_PENDING
            and self.homework.status == Homework.STATUS_PUBLISHED
            and self.homework.due_at is not None
            and timezone.now() > self.homework.due_at
        )

    @property
    def display_status(self):
        if self.is_overdue:
            return "OVERDUE"
        return self.status

    def __str__(self):
        return f"HW#{self.homework_id} - Student#{self.student_id} [{self.status}]"


class HomeworkSubmissionFile(models.Model):
    ROLE_STUDENT = "STUDENT_SUBMISSION"
    ROLE_CORRECTED = "CORRECTED_RETURN"
    ROLE_CHOICES = [
        (ROLE_STUDENT, "Student Submission"),
        (ROLE_CORRECTED, "Corrected / Marked-up File"),
    ]

    submission = models.ForeignKey(
        HomeworkSubmission, on_delete=models.CASCADE, related_name="files"
    )
    file_role = models.CharField(
        max_length=25, choices=ROLE_CHOICES, default=ROLE_STUDENT
    )
    file = models.FileField(upload_to="homework/submissions/%Y/%m/")
    original_filename = models.CharField(max_length=255, blank=True, default="")
    file_size = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=150, blank=True, default="")
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="uploaded_hw_submission_files",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"[{self.file_role}] {self.original_filename or self.pk}"


class HomeworkSubmissionHistory(models.Model):
    ACTION_SUBMITTED = "SUBMITTED"
    ACTION_RESUBMITTED = "RESUBMITTED"
    ACTION_RESUBMIT_REQUESTED = "RESUBMIT_REQUESTED"
    ACTION_GRADED = "GRADED"

    ACTION_CHOICES = [
        (ACTION_SUBMITTED, "Submitted"),
        (ACTION_RESUBMITTED, "Resubmitted"),
        (ACTION_RESUBMIT_REQUESTED, "Resubmission Requested"),
        (ACTION_GRADED, "Graded"),
    ]

    submission = models.ForeignKey(
        HomeworkSubmission, on_delete=models.CASCADE, related_name="history"
    )
    action = models.CharField(max_length=25, choices=ACTION_CHOICES)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="homework_submission_history_events",
    )
    note = models.TextField(blank=True, default="")
    is_late = models.BooleanField(default=False)
    marks_obtained = models.DecimalField(
        max_digits=7, decimal_places=2, null=True, blank=True
    )
    criteria_scores = models.JSONField(default=list, blank=True)
    files_snapshot = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["submission", "-created_at"], name="hw_sub_hist_idx"),
        ]

    def __str__(self):
        return f"SUB#{self.submission_id} [{self.action}] @ {self.created_at:%Y-%m-%d %H:%M}"
