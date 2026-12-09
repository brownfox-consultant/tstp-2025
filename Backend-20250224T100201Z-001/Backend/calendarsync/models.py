from django.conf import settings
from django.db import models
from .constants import (
    CONNECTION_STATUS_CHOICES,
    CONN_CONNECTED,
    EVENT_STATUS_CHOICES,
    EVENT_PENDING,
    DEFAULT_CALENDAR_ID,
)


class GoogleCalendarConnection(models.Model):
    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='google_calendar'
    )
    google_email = models.EmailField(max_length=254)
    refresh_token_encrypted = models.TextField()
    granted_scopes = models.CharField(max_length=255, blank=True, default='')
    calendar_id = models.CharField(max_length=255, default=DEFAULT_CALENDAR_ID)
    sync_enabled = models.BooleanField(default=True)
    status = models.CharField(
        max_length=20,
        choices=CONNECTION_STATUS_CHOICES,
        default=CONN_CONNECTED
    )
    last_synced_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=255, blank=True, default='')
    connected_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'calendarsync_connection'
        verbose_name = 'Google Calendar Connection'
        verbose_name_plural = 'Google Calendar Connections'

    def __str__(self):
        return f"GoogleCalendarConnection({self.user_id}, {self.google_email}, {self.status})"


class GoogleCalendarEvent(models.Model):
    connection = models.ForeignKey(
        GoogleCalendarConnection,
        on_delete=models.CASCADE,
        related_name='events'
    )
    session = models.ForeignKey(
        'tutoring.Session',
        on_delete=models.CASCADE,
        related_name='google_events'
    )
    google_event_id = models.CharField(max_length=255, blank=True, default='')
    status = models.CharField(
        max_length=20,
        choices=EVENT_STATUS_CHOICES,
        default=EVENT_PENDING
    )
    content_hash = models.CharField(max_length=64, blank=True, default='')
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.CharField(max_length=255, blank=True, default='')
    last_synced_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'calendarsync_event'
        verbose_name = 'Google Calendar Event'
        verbose_name_plural = 'Google Calendar Events'
        constraints = [
            models.UniqueConstraint(
                fields=['connection', 'session'],
                name='unique_connection_session'
            )
        ]
        indexes = [
            models.Index(fields=['session'], name='cal_event_session_idx'),
            models.Index(fields=['connection', 'status'], name='cal_event_conn_stat_idx'),
        ]

    def __str__(self):
        return f"GoogleCalendarEvent(conn={self.connection_id}, session={self.session_id}, status={self.status})"
