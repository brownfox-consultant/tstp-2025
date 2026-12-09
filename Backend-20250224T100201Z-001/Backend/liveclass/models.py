from django.conf import settings
from django.db import models
from .storage import get_private_storage, recording_upload_path


class ZoomMeeting(models.Model):
    PENDING = 'PENDING'
    READY = 'READY'
    LIVE = 'LIVE'
    ENDED = 'ENDED'
    FAILED = 'FAILED'
    CANCELLED = 'CANCELLED'

    STATUS_CHOICES = [
        (PENDING, 'Pending'),
        (READY, 'Ready'),
        (LIVE, 'Live'),
        (ENDED, 'Ended'),
        (FAILED, 'Failed'),
        (CANCELLED, 'Cancelled'),
    ]

    session = models.OneToOneField(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='zoom_meeting'
    )
    zoom_meeting_id = models.CharField(max_length=20, unique=True)
    host_email = models.EmailField()
    join_url = models.URLField(max_length=500)
    passcode = models.CharField(max_length=20, blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        indexes = [
            models.Index(fields=['host_email', 'status'], name='liveclass_zm_host_stat_idx'),
        ]

    def __str__(self):
        return f"ZoomMeeting {self.zoom_meeting_id} for Session #{self.session_id} ({self.status})"


class SessionRecording(models.Model):
    VIDEO = 'VIDEO'
    TRANSCRIPT = 'TRANSCRIPT'

    FILE_TYPE_CHOICES = [
        (VIDEO, 'Video (MP4)'),
        (TRANSCRIPT, 'Speech-to-Text'),
    ]

    PENDING = 'PENDING'
    DOWNLOADING = 'DOWNLOADING'
    STORED = 'STORED'
    FAILED = 'FAILED'

    STATUS_CHOICES = [
        (PENDING, 'Pending'),
        (DOWNLOADING, 'Downloading'),
        (STORED, 'Stored'),
        (FAILED, 'Failed'),
    ]

    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='recordings'
    )
    zoom_file_id = models.CharField(max_length=64)
    file_type = models.CharField(max_length=20, choices=FILE_TYPE_CHOICES)
    recording_start = models.DateTimeField(null=True, blank=True)
    file = models.FileField(
        storage=get_private_storage,
        upload_to=recording_upload_path,
        null=True,
        blank=True
    )
    size_bytes = models.BigIntegerField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['session', 'zoom_file_id'],
                name='unique_session_zoom_file_id'
            ),
        ]

    def __str__(self):
        return f"Recording {self.zoom_file_id} ({self.file_type}) for Session #{self.session_id} - {self.status}"


class SessionAISummary(models.Model):
    PENDING = 'PENDING'
    GENERATING = 'GENERATING'
    READY = 'READY'
    FAILED = 'FAILED'
    NO_TRANSCRIPT = 'NO_TRANSCRIPT'
    SKIPPED = 'SKIPPED'

    STATUS_CHOICES = [
        (PENDING, 'Pending'),
        (GENERATING, 'Generating'),
        (READY, 'Ready'),
        (FAILED, 'Failed'),
        (NO_TRANSCRIPT, 'No Speech-to-Text'),
        (SKIPPED, 'Skipped'),
    ]

    session = models.OneToOneField(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='ai_summary'
    )
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)
    summary_text = models.TextField(blank=True, default='')
    ai_title = models.CharField(max_length=150, blank=True, default='')
    prompt_used = models.TextField(blank=True, default='')
    model_name = models.CharField(max_length=100, blank=True, default='')
    generated_at = models.DateTimeField(null=True, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"AISummary for Session #{self.session_id} ({self.status})"


class AISummarySettings(models.Model):
    ADMIN_ONLY = 'ADMIN_ONLY'
    ADMIN_FACULTY = 'ADMIN_FACULTY'
    ADMIN_FACULTY_LEARNERS = 'ADMIN_FACULTY_LEARNERS'

    VISIBILITY_CHOICES = [
        (ADMIN_ONLY, 'Admin Only'),
        (ADMIN_FACULTY, 'Admin and Faculty'),
        (ADMIN_FACULTY_LEARNERS, 'Admin, Faculty, and Learners'),
    ]

    DEFAULT_PROMPT = (
        "Based on the speech-to-text transcription, create a clear summary understandable by the student(s) who attended the session. "
        "Cover the topics taught, key explanations and any homework or next steps."
    )

    id = models.IntegerField(primary_key=True, default=1)
    summary_prompt = models.TextField(default=DEFAULT_PROMPT)
    visibility = models.CharField(
        max_length=30,
        choices=VISIBILITY_CHOICES,
        default=ADMIN_FACULTY_LEARNERS
    )
    auto_title = models.BooleanField(default=False)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='ai_settings_updated'
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(id=1),
                name='check_ai_summary_settings_singleton'
            ),
        ]

    @classmethod
    def get_settings(cls):
        obj, _ = cls.objects.get_or_create(id=1)
        return obj

    def __str__(self):
        return f"AISummarySettings (visibility: {self.visibility}, auto_title: {self.auto_title})"


class SessionAttendanceEvent(models.Model):
    """
    Append-only attendance event log.
    All statuses, intervals, and totals are derived from this log.
    History is never overwritten.
    """
    EVENT_JOINED = 'JOINED'
    EVENT_LEFT = 'LEFT'
    EVENT_ENDED = 'ENDED'

    EVENT_TYPE_CHOICES = [
        (EVENT_JOINED, 'Joined'),
        (EVENT_LEFT, 'Left'),
        (EVENT_ENDED, 'Ended'),
    ]

    ROLE_FACULTY = 'faculty'
    ROLE_STUDENT = 'student'
    ROLE_ADMIN = 'admin'
    ROLE_UNIDENTIFIED = 'unidentified'

    ROLE_CHOICES = [
        (ROLE_FACULTY, 'Faculty'),
        (ROLE_STUDENT, 'Student'),
        (ROLE_ADMIN, 'Admin'),
        (ROLE_UNIDENTIFIED, 'Unidentified'),
    ]

    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='attendance_events'
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='session_attendance_events'
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_UNIDENTIFIED)
    event_type = models.CharField(max_length=20, choices=EVENT_TYPE_CHOICES)
    zoom_event_time = models.DateTimeField(help_text="Exact event timestamp sent by Zoom")
    zoom_participant_id = models.CharField(max_length=64, blank=True, default='')
    user_name = models.CharField(max_length=255, blank=True, default='')
    email = models.CharField(max_length=255, blank=True, default='')
    is_unidentified = models.BooleanField(default=False)
    unidentified_reason = models.CharField(max_length=255, blank=True, default='')
    raw_payload = models.JSONField(null=True, blank=True)
    event_id = models.CharField(max_length=128, unique=True, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['zoom_event_time', 'id']
        indexes = [
            models.Index(fields=['session', 'zoom_event_time'], name='liveclass_att_sess_time_idx'),
            models.Index(fields=['session', 'user', 'event_type'], name='liveclass_att_sess_usr_evt_idx'),
        ]

    def __str__(self):
        usr_str = self.user.email if self.user else (self.user_name or "Unidentified")
        return f"Event {self.event_type} for {usr_str} in Session #{self.session_id} at {self.zoom_event_time}"


class ParticipantAttendance(models.Model):
    """
    Derived real-time attendance state and aggregated intervals per participant.
    """
    STATUS_NOT_JOINED = 'NOT_JOINED'
    STATUS_JOINED = 'JOINED'
    STATUS_LEFT = 'LEFT'
    STATUS_COMPLETED = 'COMPLETED'

    STATUS_CHOICES = [
        (STATUS_NOT_JOINED, 'Not Joined'),
        (STATUS_JOINED, 'Joined'),
        (STATUS_LEFT, 'Left'),
        (STATUS_COMPLETED, 'Completed'),
    ]

    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='participant_attendances'
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='liveclass_attendances'
    )
    role = models.CharField(max_length=20)  # faculty, student
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_NOT_JOINED)
    is_in_meeting = models.BooleanField(default=False)
    first_joined_at = models.DateTimeField(null=True, blank=True)
    last_left_at = models.DateTimeField(null=True, blank=True)
    total_attended_minutes = models.PositiveIntegerField(default=0)
    intervals = models.JSONField(default=list, blank=True)
    lock_token = models.CharField(max_length=64, blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=['session', 'user'], name='unique_session_participant_attendance'),
        ]
        indexes = [
            models.Index(fields=['session', 'status'], name='liveclass_pa_sess_stat_idx'),
        ]

    @property
    def attended_minutes(self):
        return self.total_attended_minutes

    @property
    def total_attended_seconds(self):
        return sum(item.get("seconds", 0) for item in (self.intervals or []))

    def __str__(self):
        return f"Attendance {self.user.email} in Session #{self.session_id} - {self.status} ({self.total_attended_minutes}m)"


class AttendanceAuditLog(models.Model):
    """
    Audit log for administrator-level attendance actions (reopening session, resetting lock, manual adjustments).
    """
    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='attendance_audit_logs'
    )
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='attendance_actions_performed'
    )
    action = models.CharField(max_length=50)  # REOPEN_SESSION, RESET_ATTENDANCE_LOCK, MANUAL_OVERRIDE
    reason = models.TextField()
    target_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='attendance_actions_received'
    )
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.action} on Session #{self.session_id} by {self.actor.email} at {self.created_at}"
