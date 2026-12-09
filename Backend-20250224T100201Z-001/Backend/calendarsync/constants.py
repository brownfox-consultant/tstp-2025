# GoogleCalendarConnection Statuses
CONN_CONNECTED = 'CONNECTED'
CONN_NEEDS_RECONNECT = 'NEEDS_RECONNECT'
CONN_DISCONNECTED = 'DISCONNECTED'

CONNECTION_STATUS_CHOICES = [
    (CONN_CONNECTED, 'Connected'),
    (CONN_NEEDS_RECONNECT, 'Needs Reconnect'),
    (CONN_DISCONNECTED, 'Disconnected'),
]

# GoogleCalendarEvent Statuses
EVENT_PENDING = 'PENDING'
EVENT_SYNCED = 'SYNCED'
EVENT_FAILED = 'FAILED'
EVENT_USER_DELETED = 'USER_DELETED'
EVENT_REMOVED = 'REMOVED'

EVENT_STATUS_CHOICES = [
    (EVENT_PENDING, 'Pending'),
    (EVENT_SYNCED, 'Synced'),
    (EVENT_FAILED, 'Failed'),
    (EVENT_USER_DELETED, 'User Deleted'),
    (EVENT_REMOVED, 'Removed'),
]

# Google OAuth & API Endpoints
GOOGLE_AUTH_URI = 'https://accounts.google.com/o/oauth2/v2/auth'
GOOGLE_TOKEN_URI = 'https://oauth2.googleapis.com/token'
GOOGLE_REVOKE_URI = 'https://oauth2.googleapis.com/revoke'
GOOGLE_CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3'

# Google Scopes (Least Privilege)
SCOPE_OPENID = 'openid'
SCOPE_EMAIL = 'email'
SCOPE_CALENDAR_EVENTS_OWNED = 'https://www.googleapis.com/auth/calendar.events.owned'
SCOPE_CALENDAR_EVENTS_FULL = 'https://www.googleapis.com/auth/calendar.events'

DEFAULT_SCOPES = [
    SCOPE_OPENID,
    SCOPE_EMAIL,
    SCOPE_CALENDAR_EVENTS_FULL,
]

# Defaults
DEFAULT_REMINDER_MINUTES = 30
DEFAULT_BACKFILL_DAYS = 180
STATE_EXPIRY_SECONDS = 600  # 10 minutes
DEFAULT_CALENDAR_ID = 'primary'
