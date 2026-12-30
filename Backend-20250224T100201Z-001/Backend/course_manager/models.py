from decimal import Decimal, ROUND_HALF_UP, InvalidOperation

from django.db import models

from user_manager.models import User

from django.db import models
from django.conf import settings
import uuid


class Course(models.Model):
    name = models.CharField(max_length=30, null=False, unique=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['id']

    def __str__(self):
        return self.name

    @classmethod
    def get_course_by_name(cls, name):
        return cls.objects.get(name=name)

    @classmethod
    def get_course_by_id(cls, course_id):
        return cls.objects.get(id=course_id)

    @classmethod
    def get_all(cls):
        return cls.objects.filter(is_active=True)

    def get_enrolled_students(self):
        return User.objects.filter(course_enrollments__course=self, is_active=True)

    def get_enrolled_students_excluding(self, user_ids):
        return User.objects.exclude(id__in=user_ids).filter(course_enrollments__course=self, is_active=True)


class CourseEnrollment(models.Model):
    student = models.ForeignKey(User, on_delete=models.CASCADE, related_name='course_enrollments')
    course = models.ForeignKey(Course, on_delete=models.CASCADE, related_name='enrollments')

    subscription_start_date = models.DateField(null=True)
    subscription_end_date = models.DateField(null=True)
    FREE = 'FREE'
    PAID = 'PAID'
    SUBSCRIPTION_TYPE_CHOICES = [
        (FREE, 'Free'),
        (PAID, 'Paid')
    ]
    subscription_type = models.CharField(max_length=10, choices=SUBSCRIPTION_TYPE_CHOICES, default=FREE)
    is_one_to_one = models.BooleanField(default=False)
    is_group = models.BooleanField(default=False)

    class Meta:
        unique_together = ['student', 'course']

    def __str__(self):
        return f"{self.student.name} enrolled in {self.course.name}"

    @classmethod
    def get_student_enrollment_using_student_course(cls, student_id, course_id):
        return CourseEnrollment.objects.get(student=student_id, course=course_id)

    @classmethod
    def create_enrollment(cls, **kwargs):
        """
        Create a new CourseEnrollment instance.
        """
        course_enrollment_instance = cls.objects.create(**kwargs)
        return course_enrollment_instance

    def update_enrollment(self, **kwargs):
        """
        Update fields of an existing CourseEnrollment instance.
        """
        for key, value in kwargs.items():
            setattr(self, key, value)
        self.save()
        return self


class Subject(models.Model):
    name = models.CharField(max_length=30, null=False, unique=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name

    @classmethod
    def get_all(cls):
        return cls.objects.filter(is_active=True)


class CourseSubjects(models.Model):
    course = models.ForeignKey(Course, on_delete=models.CASCADE)
    subject = models.ForeignKey(Subject, on_delete=models.CASCADE)
    metadata = models.JSONField(default=dict)
    order = models.PositiveIntegerField(default=0)
    correct_answer_marks = models.PositiveIntegerField(default=1)
    incorrect_answer_marks = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ['order']
        unique_together = ['course', 'subject']

    @classmethod
    def get_subjects_for_course(cls, course_id):
        return cls.objects.filter(course=course_id)

    @classmethod
    def get_course_subject_by_id(cls, course_subject_id):
        return cls.objects.get(id=course_subject_id)


class Topic(models.Model):
    name = models.CharField(max_length=100)
    course_subject = models.ForeignKey(CourseSubjects, on_delete=models.CASCADE, related_name='topics')

    class Meta:
        unique_together = ('name', 'course_subject')

    def __str__(self):
        return f"{self.name} ({self.course_subject})"


class SubTopic(models.Model):
    name = models.CharField(max_length=100)
    topic = models.ForeignKey(Topic, on_delete=models.CASCADE, related_name='subtopics')

    class Meta:
        unique_together = ('name', 'topic')

    def __str__(self):
        return self.name


class AIQuestionGenerationJob(models.Model):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    STATUS_CHOICES = [
        (QUEUED, "Queued"),
        (RUNNING, "Running"),
        (SUCCEEDED, "Succeeded"),
        (FAILED, "Failed"),
        (CANCELLED, "Cancelled"),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="ai_question_generation_jobs",
    )
    status = models.CharField(max_length=10, choices=STATUS_CHOICES, default=QUEUED)
    request_data = models.JSONField(default=dict)
    questions = models.JSONField(default=list)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(
                fields=["requested_by", "status"],
                name="course_mana_request_d2ef68_idx",
            )
        ]





class Question(models.Model):
    course_subject = models.ForeignKey(CourseSubjects, on_delete=models.CASCADE)
    description = models.TextField(null=False)

    MCQ = 'MCQ'
    GRIDIN = 'GRIDIN'

    QUESTION_TYPE = [
        (MCQ, 'Mcq'),
        (GRIDIN, 'Gridin'),
    ]

    GRIDIN_SINGLE_ANSWER = 'SINGLE_ANSWER'
    GRIDIN_MULTI_ANSWER = 'MULTI_ANSWER'
    GRIDIN_RANGE_BASED_ANSWER = 'RANGE_BASED_ANSWER'
    MCQ_SINGLE_CHOICE_QUESTION = 'SINGLE_CHOICE'
    MCQ_MULTI_CHOICE_QUESTION = 'MULTI_CHOICE'
    MCQ_READING_COMPREHENSION = 'READING_COMPREHENSION'

    FILL_IN_BLANKS = 'FILL_IN_BLANKS'
    QUESTION_SUBTYPE = [
        (MCQ_SINGLE_CHOICE_QUESTION, 'Single Choice'),
        (MCQ_MULTI_CHOICE_QUESTION, 'Multi Choice'),
        (FILL_IN_BLANKS, 'Fill in the Blanks'),
        (MCQ_READING_COMPREHENSION, 'Reading Comprehension'),
        (GRIDIN_SINGLE_ANSWER, 'Single Answer'),
        (GRIDIN_MULTI_ANSWER, 'Multi Answer'),
        (GRIDIN_RANGE_BASED_ANSWER, 'Range Based Answer'),
    ]

    question_type = models.CharField(max_length=30, choices=QUESTION_TYPE, default=MCQ)
    question_subtype = models.CharField(max_length=30, choices=QUESTION_SUBTYPE, default=MCQ_SINGLE_CHOICE_QUESTION)

    reading_comprehension_passage = models.TextField(null=True, blank=True)

    # The options JSONField, structure depends on question type
    options = models.JSONField(default=dict)

    created_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='questions_created')
    updated_by = models.ForeignKey(User, on_delete=models.CASCADE)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    has_suggestion = models.BooleanField(default=False)
    topic = models.ForeignKey(Topic, on_delete=models.SET_NULL, null=True, blank=True)
    sub_topic = models.ForeignKey(SubTopic, on_delete=models.SET_NULL, null=True, blank=True)
    show_calculator = models.BooleanField(default=False)

    VERY_EASY_DIFFICULTY = 'VERY_EASY'
    EASY_DIFFICULTY = 'EASY'
    MODERATE_DIFFICULTY = 'MODERATE'
    HARD_DIFFICULTY = 'HARD'
    VERY_HARD_DIFFICULTY = 'VERY_HARD'
    DIFFICULTY_CHOICES = [
        (VERY_EASY_DIFFICULTY, 'Very Easy'),
        (EASY_DIFFICULTY, 'Easy'),
        (MODERATE_DIFFICULTY, 'Moderate'),
        (HARD_DIFFICULTY, 'Hard'),
        (VERY_HARD_DIFFICULTY, 'Very Hard')
    ]
    difficulty = models.CharField(max_length=15, choices=DIFFICULTY_CHOICES, default=MODERATE_DIFFICULTY)

    FULL_LENGTH_TEST_TYPE = 'FULL_LENGTH_TEST'
    SELF_PRACTICE_TEST_TYPE = 'SELF_PRACTICE_TEST'
    TEST_TYPE_CHOICES = [
        (FULL_LENGTH_TEST_TYPE, 'Full Length Test'),
        (SELF_PRACTICE_TEST_TYPE, 'Self Practice Test')
    ]
    operator_mapper = {"gt": ">",
                       "lt": "<",
                       "lte": "<=",
                       "gte": ">=",
                       "eq": "=="}
    test_type = models.CharField(max_length=20, choices=TEST_TYPE_CHOICES, default=FULL_LENGTH_TEST_TYPE)
    directions = models.TextField(null=True, blank=True)
    explanation = models.TextField(null=True, blank=True)
    srno = models.PositiveIntegerField(default=0)
    class Meta:
        ordering = ['-created_at']

    @classmethod
    def get_questions_for_subject(cls, course_subject_id):
        return cls.objects.filter(course_subject_id=course_subject_id)

    @classmethod
    def get_questions_for_subject_test_type(cls, course_subject_id, test_type):
        return cls.objects.filter(course_subject_id=course_subject_id, test_type=test_type)

    @classmethod
    def get_questions_for_ids_for_test(cls, ids, test_type):
        return cls.objects.filter(id__in=ids, test_type=test_type)

    @classmethod
    def get_questions_for_ids(cls, ids):
        return cls.objects.filter(id__in=ids)

    @classmethod
    def get_question_by_id(cls, question_id):
        return cls.objects.get(id=question_id)

    @classmethod
    def get_all(cls):
        return cls.objects.filter(is_active=True)

    @classmethod
    def convert_to_decimal(cls, value):
        if '/' in value:
            # Split the fraction into numerator and denominator
            numerator, denominator = value.split('/')
            try:
                numerator_decimal = Decimal(numerator)
                denominator_decimal = Decimal(denominator)
                return Decimal(numerator_decimal / denominator_decimal)
            except InvalidOperation:
                raise ValueError(f"Invalid literal for Decimal: '{value}'")
        else:
            # Convert string to decimal
            try:
                return Decimal(value)
            except InvalidOperation:
                raise ValueError(f"Invalid literal for Decimal: '{value}'")

    @classmethod
    def compare_answers(cls, answer, options, decimal_places=5, tolerance=Decimal('1e-2')):
        answer_decimal = cls.convert_to_decimal(answer).quantize(Decimal('1.' + '0' * decimal_places),
                                                                 rounding=ROUND_HALF_UP)

        for option in options:
            option_decimal = cls.convert_to_decimal(option).quantize(Decimal('1.' + '0' * decimal_places),
                                                                     rounding=ROUND_HALF_UP)
            if abs(answer_decimal - option_decimal) <= tolerance:
                return True
        return False



class QuestionLog(models.Model):
    ACTION_CHOICES = [
        ("ADD", "Added"),
        ("EDIT", "Edited"),
        ("DELETE", "Deleted"),
    ]

    question = models.ForeignKey(
        Question,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="logs",
    )

    # Preserve identifiers even after the original question is deleted
    question_id_snapshot = models.PositiveIntegerField(
        null=True,
        blank=True,
        db_index=True,
    )

    question_srno_snapshot = models.PositiveIntegerField(
        null=True,
        blank=True,
        db_index=True,
    )

    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="question_logs",
    )

    action = models.CharField(
        max_length=10,
        choices=ACTION_CHOICES,
    )

    timestamp = models.DateTimeField(auto_now_add=True)

    ip_address = models.GenericIPAddressField(
        null=True,
        blank=True,
    )

    def __str__(self):
        question_id = (
            self.question_id_snapshot
            or (self.question.id if self.question else "Unknown")
        )
        return (
            f"{self.user.username} "
            f"{self.get_action_display()} "
            f"Q{question_id} on {self.timestamp}"
        )


class Material(models.Model):
    course_subject = models.ForeignKey(CourseSubjects, on_delete=models.CASCADE)
    name = models.CharField(max_length=30)

    MATERIAL_TYPES = [
        ('PDF', 'Pdf'),
        ('VIDEO', 'Video'),
        ('IMAGE', 'Image')
    ]
    material_type = models.CharField(max_length=5, choices=MATERIAL_TYPES)

    FREE_ACCESS_TYPE = 'FREE'
    PAID_ACCESS_TYPE = 'PAID'
    ACCESS_TYPES = [
        (FREE_ACCESS_TYPE, 'Free'),
        (PAID_ACCESS_TYPE, 'Paid'),
    ]
    access_type = models.CharField(max_length=4, choices=ACCESS_TYPES, default=FREE_ACCESS_TYPE)

    file_name = models.CharField(max_length=50, blank=True, null=True)
    uploaded_file_name = models.CharField(max_length=50, blank=True, null=True)
    url = models.URLField(blank=True, null=True)
    uploaded_at = models.DateTimeField(auto_now_add=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    created_by = models.ForeignKey(User, on_delete=models.CASCADE, related_name='material_created')
    updated_by = models.ForeignKey(User, on_delete=models.CASCADE)

    topic = models.ForeignKey(Topic, on_delete=models.SET_NULL, null=True, blank=True)
    sub_topic = models.ForeignKey(SubTopic, on_delete=models.SET_NULL, null=True, blank=True)

    class Meta:
        ordering = ['id']

    def __str__(self):
        return self.name

    @classmethod
    def get_material_by_id(cls, material_id):
        return cls.objects.get(id=material_id)


class CombinedScore(models.Model):
    subject_name = models.CharField(max_length=30)
    section1_correct = models.IntegerField()
    section2_correct = models.IntegerField()
    total_score = models.IntegerField()


class DeletedQuestion(models.Model):
    original_question_id = models.PositiveIntegerField(db_index=True)
    question_data = models.JSONField(default=dict)
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="questions_deleted"
    )
    deleted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-deleted_at"]

    def __str__(self):
        return f"Deleted Question #{self.original_question_id}"


class FacultyCourseSubject(models.Model):
    faculty = models.ForeignKey(User, on_delete=models.CASCADE, related_name='teaching_assignments')
    course_subject = models.ForeignKey(CourseSubjects, on_delete=models.CASCADE, related_name='faculty_assignments')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = ('faculty', 'course_subject')
        indexes = [
            models.Index(fields=['course_subject']),
        ]

    def __str__(self):
        return f"{self.faculty.name} - {self.course_subject}"

