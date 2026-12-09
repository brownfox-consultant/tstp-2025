from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.db import models


class CreditLedger(models.Model):
    OPENING = 'OPENING'
    PURCHASE = 'PURCHASE'
    SESSION_CHARGE = 'SESSION_CHARGE'
    REFUND = 'REFUND'
    ADMIN_ADJUSTMENT = 'ADMIN_ADJUSTMENT'

    ENTRY_TYPE_CHOICES = [
        (OPENING, 'Opening Grant'),
        (PURCHASE, 'Credit Purchase / Allocation'),
        (SESSION_CHARGE, 'Session Charge'),
        (REFUND, 'Refund / Compensation'),
        (ADMIN_ADJUSTMENT, 'Admin Adjustment'),
    ]

    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='credit_entries'
    )
    amount = models.IntegerField()
    entry_type = models.CharField(max_length=30, choices=ENTRY_TYPE_CHOICES)
    reason = models.CharField(max_length=255, blank=True, default='')
    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='credit_entries'
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='credits_managed'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['student', 'created_at'], name='tutor_cl_stud_created_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=~models.Q(amount=0),
                name='check_credit_ledger_amount_not_zero'
            ),
            models.UniqueConstraint(
                fields=['student'],
                condition=models.Q(entry_type='OPENING'),
                name='unique_student_opening_grant'
            ),
        ]

    def __str__(self):
        return f"{self.student} | {self.entry_type} | {self.amount}"


class Session(models.Model):
    ONE_TO_ONE = 'ONE_TO_ONE'
    GROUP = 'GROUP'

    SESSION_TYPE_CHOICES = [
        (ONE_TO_ONE, '1 on 1 Session'),
        (GROUP, 'Group Session'),
    ]

    ONLINE = 'ONLINE'
    OFFLINE = 'OFFLINE'

    MODE_CHOICES = [
        (ONLINE, 'Online'),
        (OFFLINE, 'Offline'),
    ]

    SCHEDULED = 'SCHEDULED'
    LIVE = 'LIVE'
    COMPLETED = 'COMPLETED'
    CANCELLED = 'CANCELLED'
    MISSED = 'MISSED'
    NO_SHOW = 'NO_SHOW'
    NEEDS_REVIEW = 'NEEDS_REVIEW'

    STATUS_CHOICES = [
        (SCHEDULED, 'Scheduled'),
        (LIVE, 'Live'),
        (COMPLETED, 'Completed'),
        (CANCELLED, 'Cancelled'),
        (MISSED, 'Missed'),
        (NO_SHOW, 'No Show'),
        (NEEDS_REVIEW, 'Needs Review'),
    ]

    course_subject = models.ForeignKey(
        'course_manager.CourseSubjects',
        on_delete=models.PROTECT,
        related_name='tutoring_sessions'
    )
    title = models.CharField(max_length=255, blank=True, default='')
    topic = models.ForeignKey(
        'course_manager.Topic',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tutoring_sessions'
    )
    subtopic = models.ForeignKey(
        'course_manager.SubTopic',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tutoring_sessions'
    )
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='faculty_sessions'
    )
    session_type = models.CharField(max_length=20, choices=SESSION_TYPE_CHOICES)
    mode = models.CharField(max_length=20, choices=MODE_CHOICES)
    location = models.CharField(max_length=150, blank=True, default='')
    start_at = models.DateTimeField()
    end_at = models.DateTimeField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=SCHEDULED)

    # Actual completed duration (minutes) adjusted by admin or Zoom
    completed_minutes = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Actual completed duration in minutes. Defaults to scheduled duration if None."
    )

    # Zoom authoritative actual session duration and reconciliation metadata
    actual_start_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Authoritative actual start time reported by Zoom"
    )
    actual_end_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Authoritative actual end time reported by Zoom"
    )
    actual_duration_minutes = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Authoritative actual duration in minutes reported by Zoom"
    )
    zoom_reconciled = models.BooleanField(
        default=False,
        help_text="True if actual Zoom duration has been reconciled"
    )
    zoom_reconciled_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Timestamp when Zoom reconciliation occurred"
    )

    # Attendance and finalized minutes
    final_minutes = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Authoritative final attendance minutes derived from attendance intervals"
    )
    is_finalized = models.BooleanField(
        default=False,
        help_text="True if session attendance, credits, and payout have been reconciled"
    )
    finalized_at = models.DateTimeField(null=True, blank=True)

    # Admin reopen tracking (safe fallback)
    reopened_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='reopened_tutoring_sessions'
    )
    reopened_at = models.DateTimeField(null=True, blank=True)
    reopen_reason = models.TextField(blank=True, default='')
    attendance_notes = models.TextField(blank=True, default='')

    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='cancelled_tutoring_sessions'
    )
    cancel_reason = models.CharField(max_length=255, blank=True, default='')

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_tutoring_sessions'
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['start_at']
        indexes = [
            models.Index(fields=['faculty', 'start_at'], name='tutoring_sess_fac_start_idx'),
            models.Index(fields=['course_subject', 'start_at'], name='tutoring_sess_cs_start_idx'),
            models.Index(fields=['status', 'start_at'], name='tutoring_sess_stat_start_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(end_at__gt=models.F('start_at')),
                name='check_session_end_at_gt_start_at'
            ),
        ]

    @property
    def scheduled_minutes(self):
        if self.end_at and self.start_at:
            return max(0, int((self.end_at - self.start_at).total_seconds() / 60))
        return 0

    @property
    def effective_completed_minutes(self):
        if self.completed_minutes is not None:
            return self.completed_minutes
        return self.scheduled_minutes

    @property
    def is_duration_adjusted(self):
        return self.completed_minutes is not None and self.completed_minutes != self.scheduled_minutes

    def __str__(self):
        return f"{self.session_type} ({self.course_subject}) - {self.faculty} at {self.start_at}"


class SessionMinutesAdjustment(models.Model):
    """
    Audit log of administrative and Zoom automatic adjustments to a session's completed minutes.
    """
    SOURCE_MANUAL = 'MANUAL'
    SOURCE_ZOOM_AUTO = 'ZOOM_AUTO'
    SOURCE_CHOICES = [
        (SOURCE_MANUAL, 'Manual Adjustment'),
        (SOURCE_ZOOM_AUTO, 'Zoom Automatic Reconciliation'),
    ]

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name='minutes_adjustments'
    )
    previous_minutes = models.PositiveIntegerField(help_text="Previous completed minutes value")
    updated_minutes = models.PositiveIntegerField(help_text="Adjusted completed minutes value")
    reason = models.CharField(max_length=500, help_text="Mandatory reason for adjustment")
    adjustment_source = models.CharField(
        max_length=20,
        choices=SOURCE_CHOICES,
        default=SOURCE_MANUAL,
        help_text="Origin of the adjustment: MANUAL or ZOOM_AUTO"
    )
    scheduled_minutes = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Original scheduled duration in minutes"
    )
    actual_minutes = models.PositiveIntegerField(
        null=True,
        blank=True,
        help_text="Actual duration in minutes"
    )
    delta_minutes = models.IntegerField(
        null=True,
        blank=True,
        help_text="Difference in minutes (+ or -)"
    )
    adjusted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='session_minutes_adjustments'
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Session #{self.session_id}: {self.previous_minutes}m -> {self.updated_minutes}m by {self.adjusted_by}"


class SessionParticipant(models.Model):
    BOOKED = 'BOOKED'
    CANCELLED = 'CANCELLED'

    STATUS_CHOICES = [
        (BOOKED, 'Booked'),
        (CANCELLED, 'Cancelled'),
    ]

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name='participants'
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='session_participations'
    )
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=BOOKED)
    credits_charged = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']
        unique_together = ('session', 'student')
        indexes = [
            models.Index(fields=['student', 'status'], name='tutor_sp_stud_stat_idx'),
        ]

    def __str__(self):
        return f"{self.student} in {self.session_id} [{self.status}]"


class SessionRequest(models.Model):
    ONE_TO_ONE_ACCESS = 'ONE_TO_ONE_ACCESS'
    GROUP_JOIN = 'GROUP_JOIN'

    REQUEST_TYPE_CHOICES = [
        (ONE_TO_ONE_ACCESS, '1 on 1 Access Request'),
        (GROUP_JOIN, 'Group Session Join Request'),
    ]

    PENDING = 'PENDING'
    APPROVED = 'APPROVED'
    REJECTED = 'REJECTED'
    CANCELLED = 'CANCELLED'

    STATUS_CHOICES = [
        (PENDING, 'Pending'),
        (APPROVED, 'Approved'),
        (REJECTED, 'Rejected'),
        (CANCELLED, 'Cancelled'),
    ]

    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='session_requests'
    )
    request_type = models.CharField(max_length=30, choices=REQUEST_TYPE_CHOICES)
    course_subject = models.ForeignKey(
        'course_manager.CourseSubjects',
        on_delete=models.PROTECT,
        related_name='session_requests'
    )
    session = models.ForeignKey(
        Session,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='join_requests'
    )
    note = models.CharField(max_length=500, blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)

    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='decided_session_requests'
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    admin_note = models.CharField(max_length=500, blank=True, default='')
    credits_applied = models.IntegerField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['status', 'created_at'], name='tutor_sr_stat_created_idx'),
        ]
        constraints = [
            models.CheckConstraint( 
                check=(
                    models.Q(request_type='GROUP_JOIN', session__isnull=False) |
                    models.Q(request_type='ONE_TO_ONE_ACCESS', session__isnull=True)
                ),
                name='check_req_group_join_has_session'
            ),
            models.UniqueConstraint(
                fields=['student', 'course_subject'],
                condition=models.Q(status='PENDING', request_type='ONE_TO_ONE_ACCESS'),
                name='uniq_pending_1to1_req'
            ),
            models.UniqueConstraint(
                fields=['student', 'session'],
                condition=models.Q(status='PENDING', request_type='GROUP_JOIN'),
                name='uniq_pending_grp_join_req'
            ),
        ]

    def __str__(self):
        return f"{self.student} | {self.request_type} | {self.status}"


class SessionRefundRequest(models.Model):
    PENDING = 'PENDING'
    APPROVED = 'APPROVED'
    REJECTED = 'REJECTED'
    CANCELLED = 'CANCELLED'

    STATUS_CHOICES = [
        (PENDING, 'Pending'),
        (APPROVED, 'Approved'),
        (REJECTED, 'Rejected'),
        (CANCELLED, 'Cancelled'),
    ]

    session = models.ForeignKey(
        Session,
        on_delete=models.CASCADE,
        related_name='refund_requests'
    )
    student = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='student_refund_requests'
    )
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='faculty_refund_deductions',
        help_text="Faculty whose session had refund requested; supports future tutor payouts deduction"
    )
    requested_minutes = models.PositiveIntegerField()
    refund_credits = models.PositiveIntegerField(help_text="Credit amount to be refunded")
    reason = models.TextField()

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)

    decided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='decided_refund_requests'
    )
    decided_at = models.DateTimeField(null=True, blank=True)
    admin_remarks = models.TextField(blank=True, default='')

    credit_ledger_entry = models.ForeignKey(
        CreditLedger,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='refund_request_origin'
    )

    # Future Tutor Payouts integration
    payout_deducted = models.BooleanField(
        default=False,
        help_text="Flag indicating whether this refund was deducted from tutor payout"
    )
    payout_record_id = models.CharField(
        max_length=100,
        blank=True,
        default='',
        help_text="Reference ID of future tutor payout record where deduction was applied"
    )
    payout_deducted_at = models.DateTimeField(
        null=True,
        blank=True,
        help_text="Timestamp when deducted from tutor payout"
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['status', 'created_at'], name='tutor_srr_stat_created_idx'),
            models.Index(fields=['session', 'student'], name='tutor_srr_sess_stud_idx'),
            models.Index(fields=['faculty', 'payout_deducted'], name='tutor_srr_fac_payout_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=models.Q(requested_minutes__gt=0),
                name='check_refund_requested_minutes_gt_zero'
            ),
            models.CheckConstraint(
                check=models.Q(refund_credits__gt=0),
                name='check_refund_credits_gt_zero'
            ),
        ]

    def __str__(self):
        return f"Refund #{self.id} | Student {self.student_id} | Session #{self.session_id} | {self.refund_credits} credits [{self.status}]"


class SessionSeries(models.Model):
    WEEKLY = 'WEEKLY'
    MONTHLY = 'MONTHLY'
    FREQUENCY_CHOICES = [
        (WEEKLY, 'Weekly'),
        (MONTHLY, 'Monthly'),
    ]

    END_DATE = 'END_DATE'
    COUNT = 'COUNT'
    END_TYPE_CHOICES = [
        (END_DATE, 'End Date'),
        (COUNT, 'Count'),
    ]

    MONTH_DAY_SPECIFIC_DATES = 'SPECIFIC_DATES'
    MONTH_DAY_LAST_DAY = 'LAST_DAY'
    MONTH_DAY_MODE_CHOICES = [
        (MONTH_DAY_SPECIFIC_DATES, 'Specific Dates'),
        (MONTH_DAY_LAST_DAY, 'Last Day of Every Month'),
    ]

    MONTHLY_DAY_POLICY_LAST_DAY = 'LAST_DAY'
    MONTHLY_DAY_POLICY_SKIP = 'SKIP'
    MONTHLY_DAY_POLICY_CHOICES = [
        (MONTHLY_DAY_POLICY_LAST_DAY, 'Use Last Day'),
        (MONTHLY_DAY_POLICY_SKIP, 'Skip That Month'),
    ]

    ACTIVE = 'ACTIVE'
    CANCELLED = 'CANCELLED'
    STATUS_CHOICES = [
        (ACTIVE, 'Active'),
        (CANCELLED, 'Cancelled'),
    ]

    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_session_series'
    )
    faculty = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name='faculty_session_series'
    )
    course_subject = models.ForeignKey(
        'course_manager.CourseSubjects',
        on_delete=models.PROTECT,
        related_name='session_series'
    )
    session_type = models.CharField(max_length=20, choices=Session.SESSION_TYPE_CHOICES)
    mode = models.CharField(max_length=20, choices=Session.MODE_CHOICES)
    location = models.CharField(max_length=150, blank=True, default='')
    title = models.CharField(max_length=255, blank=True, default='')
    topic = models.ForeignKey(
        'course_manager.Topic',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tutoring_series'
    )
    subtopic = models.ForeignKey(
        'course_manager.SubTopic',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tutoring_series'
    )
    duration_minutes = models.PositiveSmallIntegerField()

    frequency = models.CharField(max_length=20, choices=FREQUENCY_CHOICES)
    interval = models.PositiveSmallIntegerField(default=1, help_text="Repeat interval in days when using Daily mode")
    weekdays = ArrayField(
        models.SmallIntegerField(),
        blank=True,
        default=list,
        help_text="Python weekday numbers (0=Monday .. 6=Sunday)"
    )
    month_day = models.SmallIntegerField(null=True, blank=True)
    month_days = ArrayField(
        models.SmallIntegerField(),
        blank=True,
        default=list,
        help_text="Intended monthly dates (legacy month_day is retained for existing series)"
    )
    month_day_mode = models.CharField(
        max_length=20,
        choices=MONTH_DAY_MODE_CHOICES,
        default=MONTH_DAY_SPECIFIC_DATES,
    )
    monthly_day_policy = models.CharField(
        max_length=20,
        choices=MONTHLY_DAY_POLICY_CHOICES,
        default=MONTHLY_DAY_POLICY_LAST_DAY,
    )
    month_week_ordinal = models.SmallIntegerField(null=True, blank=True, help_text="1=First..4=Fourth, -1=Last")

    start_date = models.DateField()
    start_time = models.TimeField(help_text="Institute local wall-clock time (settings.TIME_ZONE)")

    end_type = models.CharField(max_length=20, choices=END_TYPE_CHOICES)
    end_date = models.DateField(null=True, blank=True)
    occurrences_requested = models.PositiveSmallIntegerField(null=True, blank=True)

    skipped_dates = ArrayField(
        models.DateField(),
        blank=True,
        default=list
    )

    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=ACTIVE)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancelled_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='cancelled_session_series'
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at', '-id']
        indexes = [
            models.Index(fields=['faculty', 'status'], name='tutor_ss_fac_stat_idx'),
        ]
        constraints = [
            models.CheckConstraint(
                check=(
                    (models.Q(frequency='WEEKLY') & ~models.Q(weekdays=[]) & models.Q(month_day__isnull=True) & models.Q(month_week_ordinal__isnull=True))
                    | (models.Q(frequency='MONTHLY') & models.Q(month_day__gte=1) & models.Q(month_day__lte=31) & models.Q(month_week_ordinal__isnull=True))
                    | (models.Q(frequency='MONTHLY') & models.Q(month_day__isnull=True) & models.Q(month_week_ordinal__in=[1, 2, 3, 4, -1]) & ~models.Q(weekdays=[]))
                ),
                name='check_session_series_frequency_fields'
            ),
            models.CheckConstraint(
                check=(
                    (models.Q(end_type='END_DATE') & models.Q(end_date__isnull=False) & models.Q(occurrences_requested__isnull=True))
                    | (models.Q(end_type='COUNT') & models.Q(occurrences_requested__isnull=False) & models.Q(occurrences_requested__gte=2) & models.Q(end_date__isnull=True))
                ),
                name='check_session_series_end_fields'
            ),
        ]

    def __str__(self):
        return f"Series #{self.id} | {self.frequency} | {self.faculty_id} | {self.status}"


class SessionSeriesOccurrence(models.Model):
    series = models.ForeignKey(
        SessionSeries,
        on_delete=models.CASCADE,
        related_name='occurrences'
    )
    session = models.OneToOneField(
        Session,
        on_delete=models.CASCADE,
        related_name='series_link'
    )
    sequence = models.PositiveSmallIntegerField()
    original_start_at = models.DateTimeField()

    class Meta:
        ordering = ['sequence']
        indexes = [
            models.Index(fields=['series', 'sequence'], name='tutor_sso_ser_seq_idx'),
        ]
        constraints = [
            models.UniqueConstraint(fields=['series', 'sequence'], name='uniq_series_occurrence_sequence'),
        ]

    def __str__(self):
        return f"Series #{self.series_id} | Seq {self.sequence} | Session #{self.session_id}"



