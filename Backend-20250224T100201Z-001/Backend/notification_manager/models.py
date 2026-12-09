from django.db import models

from user_manager.models import User


class Notification(models.Model):
    REGISTRATION_OTP_NOTIFICATION = "REGISTRATION_OTP_NOTIFICATION"
    REGISTRATION_NOTIFICATION = "REGISTRATION_NOTIFICATION"
    FORGOT_PASSWORD_NOTIFICATION = "FORGOT_PASSWORD_NOTIFICATION"
    NEW_USER_RESET_PASSWORD_NOTIFICATION = "NEW_USER_RESET_PASSWORD_NOTIFICATION"
    TEST_ASSIGNED_NOTIFICATION = "TEST_ASSIGNED_NOTIFICATION"
    CONCERN_RAISED_NOTIFICATION = "CONCERN_RAISED_NOTIFICATION"
    MEETING_SCHEDULED_NOTIFICATION = "MEETING_SCHEDULED_NOTIFICATION"
    ISSUE_RAISED_NOTIFICATION = "ISSUE_RAISED_NOTIFICATION"
    SUGGESTION_RAISED_NOTIFICATION = "SUGGESTION_RAISED_NOTIFICATION"
    FEEDBACK_PROVIDED_NOTIFICATION = "FEEDBACK_PROVIDED_NOTIFICATION"
    DOUBT_RAISED_NOTIFICATION = "DOUBT_RAISED_NOTIFICATION"
    DOUBT_SCHEDULED_NOTIFICATION = "DOUBT_SCHEDULED_NOTIFICATION"

    SESSION_BOOKED_ONE_TO_ONE = "SESSION_BOOKED_ONE_TO_ONE"
    SESSION_GROUP_SCHEDULED = "SESSION_GROUP_SCHEDULED"
    SESSION_UPDATED = "SESSION_UPDATED"
    SESSION_CANCELLED = "SESSION_CANCELLED"
    GROUP_PARTICIPANT_ADDED = "GROUP_PARTICIPANT_ADDED"
    GROUP_PARTICIPANT_REMOVED = "GROUP_PARTICIPANT_REMOVED"
    SESSION_REQUEST_RAISED = "SESSION_REQUEST_RAISED"
    SESSION_REQUEST_DECIDED = "SESSION_REQUEST_DECIDED"

    NOTIFICATION_NAME = [
        (REGISTRATION_OTP_NOTIFICATION, 'Registration OTP Notification'),
        (REGISTRATION_NOTIFICATION, 'Registration Notification'),
        (FORGOT_PASSWORD_NOTIFICATION, 'Forgot Password Notification'),
        (NEW_USER_RESET_PASSWORD_NOTIFICATION, 'New User Reset Password Notification'),
        (CONCERN_RAISED_NOTIFICATION, 'Concern Raised Notification'),
        (MEETING_SCHEDULED_NOTIFICATION, 'Meeting Scheduled Notification'),
        (ISSUE_RAISED_NOTIFICATION, 'Issue Raised Notification'),
        (SUGGESTION_RAISED_NOTIFICATION, 'Suggestion Raised Notification'),
        (FEEDBACK_PROVIDED_NOTIFICATION, 'Feedback Provided Notification'),
        (DOUBT_RAISED_NOTIFICATION, 'Doubt Raised Notification'),
        (DOUBT_SCHEDULED_NOTIFICATION, 'Doubt Scheduled Notification'),
        (SESSION_BOOKED_ONE_TO_ONE, 'Session Booked One to One Notification'),
        (SESSION_GROUP_SCHEDULED, 'Session Group Scheduled Notification'),
        (SESSION_UPDATED, 'Session Updated Notification'),
        (SESSION_CANCELLED, 'Session Cancelled Notification'),
        (GROUP_PARTICIPANT_ADDED, 'Group Participant Added Notification'),
        (GROUP_PARTICIPANT_REMOVED, 'Group Participant Removed Notification'),
        (SESSION_REQUEST_RAISED, 'Session Request Raised Notification'),
        (SESSION_REQUEST_DECIDED, 'Session Request Decided Notification'),
    ]
    name = models.CharField(max_length=50, null=False, choices=NOTIFICATION_NAME, unique=True)

    REGISTRATION = "REGISTRATION"
    TEST = "TEST"
    FORGOT_PASSWORD = "FORGOT_PASSWORD"
    CONCERN = "CONCERN"
    MEETING = "MEETING"
    ISSUE = "ISSUE"
    SUGGESTION = "SUGGESTION"
    FEEDBACK = "FEEDBACK"
    DOUBT = "DOUBT"
    ASSIGNMENT = "ASSIGNMENT"
    SESSION = "SESSION"

    CATEGORY_CHOICES = [
        (REGISTRATION, 'Registration'),
        (CONCERN, 'Concern'),
        (MEETING, 'Meeting'),
        (ISSUE, 'Issue'),
        (SUGGESTION, 'Suggestion'),
        (DOUBT, 'Doubt'),
        (ASSIGNMENT, 'Assignment'),
        (FEEDBACK, 'Feedback'),
        (TEST, 'Test'),
        (FORGOT_PASSWORD, 'Forgot Password'),
        (SESSION, 'Session'),
    ]
    category = models.CharField(max_length=30, choices=CATEGORY_CHOICES, default=TEST)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name


class NotificationTemplate(models.Model):
    USER_NAME = '%USER_NAME%'
    OTP = '%OTP%'
    RESET_LINK = '%RESET_LINK%'
    SCHEDULED_MEETING_TIME = '%SCHEDULED_MEETING_TIME%'
    REFERENCE_ID = '%REFERENCE_ID%'
    TEST_NAME = '%TEST_NAME%'

    name = models.CharField(max_length=50, null=False, unique=True)
    wildcards = models.JSONField(default=list)
    subject = models.CharField(max_length=255, null=False)
    description = models.TextField(null=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name


class NotificationChannel(models.Model):
    EMAIL = "EMAIL"
    NOTIFICATION = "NOTIFICATION"
    CHANNEL_NAME_CHOICE = [
        (EMAIL, 'Email'),
        (NOTIFICATION, 'Notification'),
        
    ]
    channel_name = models.CharField(max_length=30, choices=CHANNEL_NAME_CHOICE, default=NOTIFICATION)
    template_name = models.CharField(max_length=50, null=False)
    notification = models.ForeignKey(Notification, on_delete=models.CASCADE)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ['channel_name', 'template_name']

    def __str__(self):
        return self.channel_name + " " + self.template_name


class UserNotification(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)

    READ = 'READ'
    UNREAD = 'UNREAD'
    STATUS_CHOICES = [
        (READ, 'Read'),
        (UNREAD, 'Unread')
    ]
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default=UNREAD)
    subject = models.CharField(max_length=255, null=False)
    description = models.TextField(null=False)
    category = models.CharField(max_length=30, choices=Notification.CATEGORY_CHOICES, default=Notification.TEST)
    reference_id = models.BigIntegerField(null=False)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class EmailDeliveryLog(models.Model):
    SESSION = "SESSION"
    SESSION_REQUEST = "SESSION_REQUEST"
    REFERENCE_TYPE_CHOICES = [
        (SESSION, "Session"),
        (SESSION_REQUEST, "Session Request"),
    ]

    PENDING = "PENDING"
    SENT = "SENT"
    FAILED = "FAILED"
    SKIPPED = "SKIPPED"
    STATUS_CHOICES = [
        (PENDING, "Pending"),
        (SENT, "Sent"),
        (FAILED, "Failed"),
        (SKIPPED, "Skipped"),
    ]

    event_type = models.CharField(max_length=50)
    reference_type = models.CharField(max_length=30, choices=REFERENCE_TYPE_CHOICES)
    reference_id = models.BigIntegerField()
    recipient = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="session_email_logs")
    recipient_email = models.EmailField()
    idempotency_key = models.CharField(max_length=64, unique=True)
    subject = models.CharField(max_length=255)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=PENDING)
    skip_reason = models.CharField(max_length=50, blank=True, default="")
    attempts = models.SmallIntegerField(default=0)
    last_error = models.CharField(max_length=255, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [
            models.Index(fields=["reference_type", "reference_id"], name="edl_ref_idx"),
            models.Index(fields=["status", "created_at"], name="edl_status_created_idx"),
        ]

    def __str__(self):
        return f"[{self.status}] {self.event_type} -> {self.recipient_email}"

