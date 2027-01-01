from django.utils import timezone

from django.db import models

from course_manager.models import Question, CourseSubjects, Topic, SubTopic
from test_manager.models import Test
from user_manager.models import User
from django.contrib.postgres.fields import ArrayField
from django.db.models import Q


class FacultyTimeSlot(models.Model):
    faculty = models.ForeignKey(User, on_delete=models.CASCADE, related_name='time_slots')
    date = models.DateField()
    start_time = models.TimeField()
    end_time = models.TimeField()
    is_booked = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['date', 'start_time']
        unique_together = ('faculty', 'date', 'start_time', 'end_time')

    @classmethod
    def get_available_slots(cls, faculty_id, date=None):
        qs = cls.objects.filter(faculty_id=faculty_id, is_booked=False)
        if date:
            qs = qs.filter(date=date)
        return qs.filter(
            # drop anything already in the past today
            Q(date__gt=timezone.localdate()) |
            Q(date=timezone.localdate(), start_time__gte=timezone.localtime().time())
        )

    def book(self):
        self.is_booked = True
        self.save(update_fields=['is_booked'])

    def release(self):
        self.is_booked = False
        self.save(update_fields=['is_booked'])


class Doubt(models.Model):
    test = models.ForeignKey(Test, on_delete=models.CASCADE, null=True, blank=True)
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='user_doubt')
    faculty = models.ForeignKey(User, on_delete=models.CASCADE, null=True)
    course_subject = models.ForeignKey(CourseSubjects, on_delete=models.CASCADE, null=True, blank=True)
    section = models.IntegerField( null=True, blank=True)
    question = models.ForeignKey(Question, on_delete=models.CASCADE)
    description = models.TextField(null=False)


    RAISED = 'RAISED'
    ASSIGNED_TO_FACULTY = 'ASSIGNED_TO_FACULTY'
    RESOLVED = 'RESOLVED'
    STATUS_CHOICES = [
        (RAISED, 'Raised'),
        (ASSIGNED_TO_FACULTY, 'Assigned to faculty'),
        (RESOLVED, 'Resolved'),
    ]
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=RAISED)

    resolution = models.TextField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    faculty_assigned_date = models.DateTimeField(null=True)
    resolution_date = models.DateTimeField(null=True)

    # ✅ New field to track who actually solved the doubt
    resolved_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_doubts"
    )
    scheduled_slot = models.OneToOneField(
        FacultyTimeSlot, on_delete=models.SET_NULL, null=True, blank=True, related_name='doubt'
    )

    class Meta:
        ordering = ['-created_at']

    @classmethod
    def get_doubt_by_id(cls, doubt_id):
        return cls.objects.get(pk=doubt_id)



class Issue(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name="student_issues")
    description = models.TextField(null=False)

    RAISED = 'RAISED'
    RESOLVED = 'RESOLVED'
    STATUS_CHOICES = [
        (RAISED, 'Raised'),
        (RESOLVED, 'Resolved'),
    ]
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=RAISED)

    resolution = models.TextField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    resolution_date = models.DateTimeField(null=True)

    # ✅ New field to track admin who resolved the issue
    resolved_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="resolved_issues"
    )

    class Meta:
        ordering = ['-created_at']



class Concern(models.Model):
    parent = models.ForeignKey(User, on_delete=models.CASCADE)
    description = models.TextField(null=False)

    RAISED = 'RAISED'
    RESOLVED = 'RESOLVED'
    STATUS_CHOICES = [
        (RAISED, 'Raised'),
        (RESOLVED, 'Resolved'),
    ]
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=RAISED)

    resolution = models.TextField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    resolution_date = models.DateTimeField(null=True)

    class Meta:
        ordering = ['-created_at']


class Meeting(models.Model):
    requested_by = models.ForeignKey(User, on_delete=models.CASCADE)
    requested_times = ArrayField(models.DateTimeField(), default=list)
    approved_time = models.DateTimeField(null=True)
    description = models.TextField(null=False)

    SCHEDULED = 'SCHEDULED'
    APPROVED = 'APPROVED'
    COMPLETED = 'COMPLETED'
    STATUS_CHOICES = [
        (SCHEDULED, 'Scheduled'),
        (APPROVED, 'Approved'),
        (COMPLETED, 'Completed'),
    ]
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=SCHEDULED)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']


class Suggestion(models.Model):
    question = models.ForeignKey(Question, on_delete=models.CASCADE)

    description = models.TextField(null=False)
    question_type = models.CharField(max_length=30, choices=Question.QUESTION_TYPE)
    question_subtype = models.CharField(max_length=30, choices=Question.QUESTION_SUBTYPE,
                                        default=Question.MCQ_SINGLE_CHOICE_QUESTION)

    reading_comprehension_passage = models.TextField(null=True, blank=True)

    # The options JSONField, structure depends on question type
    options = models.JSONField(default=dict)

    topic = models.ForeignKey(Topic, on_delete=models.SET_NULL, null=True, blank=True)
    sub_topic = models.ForeignKey(SubTopic, on_delete=models.SET_NULL, null=True, blank=True)
    show_calculator = models.BooleanField(default=False)
    difficulty = models.CharField(max_length=15, choices=Question.DIFFICULTY_CHOICES)
    test_type = models.CharField(max_length=20, choices=Question.TEST_TYPE_CHOICES)
    directions = models.TextField(null=True, blank=True)
    explanation = models.TextField(null=True, blank=True)

    created_by = models.ForeignKey(User, on_delete=models.CASCADE)
    created_at = models.DateTimeField(auto_now_add=True)

    IN_REVIEW = "IN_REVIEW"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    STATUS_CHOICES = [
        (IN_REVIEW, 'In Review'),
        (APPROVED, 'Approved'),
        (REJECTED, 'Rejected'),
    ]
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=IN_REVIEW)

    class Meta:
        ordering = ['-created_at']

    @classmethod
    def get_all(cls):
        return cls.objects.all()

    @classmethod
    def get_suggestion_by_id(cls, suggestion_id):
        return cls.objects.get(id=suggestion_id)

    @classmethod
    def get_suggestion_for_question(cls, question_id):
        return cls.objects.filter(question=question_id, status=Suggestion.IN_REVIEW).first()


class StudentFeedback(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='user_feedback')
    created_by = models.ForeignKey(User, on_delete=models.CASCADE)
    description = models.TextField(null=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

class DoubtComment(models.Model):

    TEXT = "text"
    IMAGE = "image"
    VIDEO = "video"
    AUDIO = "audio"
    DOCUMENT = "document"

    MESSAGE_TYPE_CHOICES = [
        (TEXT, "Text"),
        (IMAGE, "Image"),
        (VIDEO, "Video"),
        (AUDIO, "Audio"),
        (DOCUMENT, "Document"),
    ]

    doubt = models.ForeignKey(
        Doubt,
        on_delete=models.CASCADE,
        related_name="comments"
    )

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="doubt_comments"
    )

    message = models.TextField(
        blank=True,
        null=True
    )

    message_type = models.CharField(
        max_length=20,
        choices=MESSAGE_TYPE_CHOICES,
        default=TEXT
    )

    attachment = models.FileField(
        upload_to="doubt_comments/%Y/%m/%d/",
        blank=True,
        null=True
    )

    admin_unread = models.BooleanField(default=False, db_index=True)
    student_unread = models.BooleanField(default=False, db_index=True)

    created_at = models.DateTimeField(
        auto_now_add=True
    )

    class Meta:
        ordering = ["created_at"]

    def __str__(self):
        return f"{self.doubt_id} - {self.user_id} - {self.message_type}"


class HelpDocument(models.Model):
    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, default="")
    file = models.FileField(upload_to="help_documents/%Y/%m/")
    original_filename = models.CharField(max_length=255, blank=True, default="")
    file_size = models.PositiveBigIntegerField(default=0)
    content_type = models.CharField(max_length=150, blank=True, default="")
    uploaded_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="uploaded_help_documents",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.title

