from django.contrib.postgres.fields import ArrayField
from django.db import models
from django.db.models import F, Q

from user_manager.models import User


class StarSettings(models.Model):
    """Singleton global configuration for Student Stars rules (pk=1)."""

    max_stars = models.PositiveIntegerField(default=5000)
    practice_min_questions = models.PositiveSmallIntegerField(default=10)
    excluded_course_ids = ArrayField(
        models.IntegerField(),
        blank=True,
        default=list,
        help_text="Course IDs excluded from earning stars. Empty means all courses earn stars.",
    )
    updated_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="updated_star_settings",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Star Settings"
        verbose_name_plural = "Star Settings"
        constraints = [
            models.CheckConstraint(
                condition=Q(max_stars__gte=1),
                name="gamification_starsettings_max_stars_gte_1",
            ),
        ]

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def get_solo(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def __str__(self):
        return f"StarSettings(max={self.max_stars}, min_q={self.practice_min_questions})"


class FullLengthStarRange(models.Model):
    """Inclusive score tier mapping Full Length Test score to stars per test category."""

    BOTH_SUBJECTS = "BOTH_SUBJECTS"
    SINGLE_SUBJECT = "SINGLE_SUBJECT"
    SINGLE_SUBJECT_SINGLE_SECTION = "SINGLE_SUBJECT_SINGLE_SECTION"

    CATEGORY_CHOICES = [
        (BOTH_SUBJECTS, "Both Subjects (Max 1600)"),
        (SINGLE_SUBJECT, "Single Subject (Max 800)"),
        (SINGLE_SUBJECT_SINGLE_SECTION, "Single Subject + Single Section (Max 400)"),
    ]

    CATEGORY_MAX_SCORES = {
        BOTH_SUBJECTS: 1600,
        SINGLE_SUBJECT: 800,
        SINGLE_SUBJECT_SINGLE_SECTION: 400,
    }

    category = models.CharField(
        max_length=40,
        choices=CATEGORY_CHOICES,
        default=BOTH_SUBJECTS,
        db_index=True,
    )
    min_score = models.PositiveSmallIntegerField()
    max_score = models.PositiveSmallIntegerField()
    stars = models.PositiveSmallIntegerField()
    updated_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="updated_fl_star_ranges",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["category", "min_score"]
        constraints = [
            models.CheckConstraint(
                condition=Q(min_score__lte=F("max_score")),
                name="gamification_flrange_min_lte_max",
            ),
        ]

    def __str__(self):
        return f"[{self.category}] {self.min_score}-{self.max_score} => {self.stars} stars"


class PracticeStarRule(models.Model):
    """Rule per PracticeTest.question_mode."""

    FLAT = "FLAT"
    PER_CORRECT = "PER_CORRECT"
    BONUS_PER_CORRECT = "BONUS_PER_CORRECT"
    AWARD_TYPE_CHOICES = [
        (FLAT, "Flat per completed test"),
        (PER_CORRECT, "Per first-time correct question"),
        (BONUS_PER_CORRECT, "Bonus + per correct answer"),
    ]

    mode_key = models.CharField(max_length=40, unique=True)
    label = models.CharField(max_length=80)
    award_type = models.CharField(max_length=32, choices=AWARD_TYPE_CHOICES, default=BONUS_PER_CORRECT)
    bonus_stars = models.PositiveSmallIntegerField(default=0)
    stars = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)
    updated_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="updated_practice_star_rules",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["id"]

    def __str__(self):
        return f"{self.mode_key} ({self.award_type}: {self.stars}, active={self.is_active})"


class StarLedgerEntry(models.Model):
    """Append-only immutable star ledger. Balance = SUM(stars) per student."""

    EARN = "EARN"
    ADJUSTMENT = "ADJUSTMENT"
    REDEEM = "REDEEM"
    ENTRY_TYPE_CHOICES = [
        (EARN, "Earn"),
        (ADJUSTMENT, "Adjustment"),
        (REDEEM, "Redeem"),
    ]

    FULL_LENGTH = "FULL_LENGTH"
    PRACTICE = "PRACTICE"
    MANUAL = "MANUAL"
    SOURCE_TYPE_CHOICES = [
        (FULL_LENGTH, "Full Length Test"),
        (PRACTICE, "Practice Test"),
        (MANUAL, "Manual Adjustment"),
    ]

    student = models.ForeignKey(
        User,
        on_delete=models.PROTECT,
        related_name="star_entries",
    )
    entry_type = models.CharField(max_length=20, choices=ENTRY_TYPE_CHOICES)
    source_type = models.CharField(max_length=20, choices=SOURCE_TYPE_CHOICES)
    stars = models.IntegerField()
    stars_before_cap = models.IntegerField(null=True, blank=True)
    test = models.ForeignKey(
        "test_manager.Test",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="star_entries",
    )
    test_submission = models.ForeignKey(
        "test_manager.TestSubmission",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="star_entries",
    )
    practice_test = models.ForeignKey(
        "test_manager.PracticeTest",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="star_entries",
    )
    score = models.IntegerField(null=True, blank=True)
    correct_count = models.IntegerField(null=True, blank=True)
    rule_label = models.CharField(max_length=150)
    idempotency_key = models.CharField(max_length=80, unique=True)
    reason = models.CharField(max_length=255, blank=True, default="")
    created_by = models.ForeignKey(
        User,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_star_entries",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["student", "created_at"], name="gamif_ledger_stu_created_idx"),
            models.Index(fields=["student", "source_type"], name="gamif_ledger_stu_source_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=~Q(stars=0),
                name="gamification_ledger_stars_nonzero",
            ),
        ]

    def __str__(self):
        return f"{self.student_id} {self.entry_type} {self.stars:+d} ({self.idempotency_key})"
