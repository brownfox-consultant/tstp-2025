import logging
import uuid
from urllib.parse import urlencode
from django.conf import settings
import requests
from .constants import (
    GOOGLE_TOKEN_URI,
    GOOGLE_REVOKE_URI,
    GOOGLE_CALENDAR_API_BASE,
)
from .encryption import decrypt_token

logger = logging.getLogger(__name__)


class GoogleCalendarException(Exception):
    """Base exception for Google Calendar operations."""
    def __init__(self, message, status_code=None, error_code=None):
        super().__init__(message)
        self.status_code = status_code
        self.error_code = error_code


class GoogleCalendarAuthError(GoogleCalendarException):
    """401 or invalid_grant: Token expired, revoked, or invalid."""
    pass


class GoogleCalendarNotFoundError(GoogleCalendarException):
    """404 or 410: Event not found or already deleted."""
    pass


class GoogleCalendarRateLimitError(GoogleCalendarException):
    """429 or rateLimitExceeded 403: Temporary rate limit."""
    pass


class GoogleCalendarAPIError(GoogleCalendarException):
    """5xx or other Google API errors."""
    pass


class RealGoogleCalendarClient:
    """
    Standard HTTP client using `requests` against Google Calendar v3 API.
    Does not log tokens or event content.
    """
    def __init__(self, connection=None, access_token=None):
        self.connection = connection
        self._access_token = access_token
        self.client_id = getattr(settings, 'GOOGLE_OAUTH_CLIENT_ID', '')
        self.client_secret = getattr(settings, 'GOOGLE_OAUTH_CLIENT_SECRET', '')
        self.redirect_uri = getattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', '')

    def _ensure_access_token(self):
        if self._access_token:
            return self._access_token
        if not self.connection:
            raise GoogleCalendarAuthError("No connection provided to retrieve access token.")

        refresh_token = decrypt_token(self.connection.refresh_token_encrypted)
        if not refresh_token:
            raise GoogleCalendarAuthError("Missing refresh token.")

        data = {
            'client_id': self.client_id,
            'client_secret': self.client_secret,
            'refresh_token': refresh_token,
            'grant_type': 'refresh_token',
        }
        resp = requests.post(GOOGLE_TOKEN_URI, data=data, timeout=10)
        if resp.status_code == 200:
            res_data = resp.json()
            self._access_token = res_data.get('access_token')
            return self._access_token
        elif resp.status_code in (400, 401):
            err_json = {}
            try:
                err_json = resp.json()
            except Exception:
                pass
            err_code = err_json.get('error', 'invalid_grant')
            raise GoogleCalendarAuthError(f"Token refresh failed: {err_code}", status_code=resp.status_code, error_code=err_code)
        elif resp.status_code == 429:
            raise GoogleCalendarRateLimitError("Rate limit refreshing token.", status_code=429)
        else:
            raise GoogleCalendarAPIError(f"HTTP {resp.status_code} refreshing token.", status_code=resp.status_code)

    def _get_headers(self):
        token = self._ensure_access_token()
        return {
            'Authorization': f'Bearer {token}',
            'Content-Type': 'application/json',
        }

    def insert_event(self, calendar_id: str, payload: dict) -> dict:
        url = f"{GOOGLE_CALENDAR_API_BASE}/calendars/{calendar_id}/events?sendUpdates=none"
        headers = self._get_headers()
        resp = requests.post(url, json=payload, headers=headers, timeout=10)
        return self._handle_response(resp)

    def update_event(self, calendar_id: str, event_id: str, payload: dict) -> dict:
        url = f"{GOOGLE_CALENDAR_API_BASE}/calendars/{calendar_id}/events/{event_id}?sendUpdates=none"
        headers = self._get_headers()
        resp = requests.patch(url, json=payload, headers=headers, timeout=10)
        return self._handle_response(resp)

    def delete_event(self, calendar_id: str, event_id: str) -> bool:
        url = f"{GOOGLE_CALENDAR_API_BASE}/calendars/{calendar_id}/events/{event_id}?sendUpdates=none"
        headers = self._get_headers()
        resp = requests.delete(url, headers=headers, timeout=10)
        if resp.status_code in (200, 204):
            return True
        return self._handle_response(resp)

    def find_event_by_session_id(self, calendar_id: str, session_id: int):
        url = f"{GOOGLE_CALENDAR_API_BASE}/calendars/{calendar_id}/events"
        headers = self._get_headers()
        params = {
            'privateExtendedProperty': f'tstp_session_id={session_id}',
            'maxResults': 1,
        }
        resp = requests.get(url, headers=headers, params=params, timeout=10)
        data = self._handle_response(resp)
        items = data.get('items', [])
        return items[0] if items else None

    def revoke_token(self, token: str) -> bool:
        if not token:
            return True
        resp = requests.post(GOOGLE_REVOKE_URI, params={'token': token}, timeout=10)
        return resp.status_code == 200

    def _handle_response(self, resp):
        if resp.status_code in (200, 201):
            return resp.json()
        elif resp.status_code == 204:
            return {}
        elif resp.status_code in (401, 403):
            # Check for rate limit in 403
            err_text = resp.text
            if 'rateLimitExceeded' in err_text or 'userRateLimitExceeded' in err_text:
                raise GoogleCalendarRateLimitError("Rate limit exceeded.", status_code=403)
            raise GoogleCalendarAuthError(f"Authentication error: {resp.status_code}", status_code=resp.status_code)
        elif resp.status_code in (404, 410):
            raise GoogleCalendarNotFoundError(f"Resource not found (HTTP {resp.status_code}).", status_code=resp.status_code)
        elif resp.status_code == 429:
            raise GoogleCalendarRateLimitError("Too many requests (HTTP 429).", status_code=429)
        elif resp.status_code >= 500:
            raise GoogleCalendarAPIError(f"Google server error (HTTP {resp.status_code}).", status_code=resp.status_code)
        else:
            raise GoogleCalendarAPIError(f"Unexpected Google API status {resp.status_code}.", status_code=resp.status_code)


class FakeGoogleCalendarClient:
    """
    In-memory mock Google Calendar client for development and automated testing.
    Stores events in a class-level dictionary.
    Refuses to run if APP_ENV == 'production'.
    """
    _store = {}  # key: (calendar_id, event_id) -> payload
    _auth_errors = set()  # set of connection_ids that simulate auth failure
    _rate_limit_counter = 0

    def __init__(self, connection=None, access_token=None):
        app_env = getattr(settings, 'APP_ENV', 'development')
        if app_env == 'production':
            raise RuntimeError("FakeGoogleCalendarClient must NOT be used when APP_ENV=production!")
        self.connection = connection
        self._access_token = access_token or 'fake-access-token'

    @classmethod
    def reset_store(cls):
        cls._store.clear()
        cls._auth_errors.clear()
        cls._rate_limit_counter = 0

    @classmethod
    def simulate_auth_error(cls, connection_id):
        cls._auth_errors.add(connection_id)

    def _check_simulated_errors(self):
        if self.connection and self.connection.id in self._auth_errors:
            raise GoogleCalendarAuthError("Simulated invalid_grant", status_code=401, error_code='invalid_grant')

    def insert_event(self, calendar_id: str, payload: dict) -> dict:
        self._check_simulated_errors()
        event_id = f"gcal_evt_{uuid.uuid4().hex[:16]}"
        stored = dict(payload)
        stored['id'] = event_id
        stored['status'] = 'confirmed'
        self._store[(calendar_id, event_id)] = stored
        return stored

    def update_event(self, calendar_id: str, event_id: str, payload: dict) -> dict:
        self._check_simulated_errors()
        key = (calendar_id, event_id)
        if key not in self._store:
            raise GoogleCalendarNotFoundError(f"Event {event_id} not found", status_code=404)
        self._store[key].update(payload)
        return self._store[key]

    def delete_event(self, calendar_id: str, event_id: str) -> bool:
        self._check_simulated_errors()
        key = (calendar_id, event_id)
        if key not in self._store:
            raise GoogleCalendarNotFoundError(f"Event {event_id} not found", status_code=404)
        del self._store[key]
        return True

    def find_event_by_session_id(self, calendar_id: str, session_id: int):
        self._check_simulated_errors()
        s_id_str = str(session_id)
        for (cal_id, evt_id), evt in self._store.items():
            if cal_id == calendar_id:
                priv = evt.get('extendedProperties', {}).get('private', {})
                if priv.get('tstp_session_id') == s_id_str:
                    return evt
        return None

    def revoke_token(self, token: str) -> bool:
        return True


def get_google_calendar_client(connection=None):
    """
    Factory returning client based on CALENDARSYNC_CLIENT_MODE setting.
    """
    client_mode = getattr(settings, 'CALENDARSYNC_CLIENT_MODE', 'fake').lower()
    app_env = getattr(settings, 'APP_ENV', 'development')

    if client_mode == 'fake':
        if app_env == 'production':
            raise RuntimeError("CALENDARSYNC_CLIENT_MODE=fake is forbidden when APP_ENV=production.")
        return FakeGoogleCalendarClient(connection=connection)

    return RealGoogleCalendarClient(connection=connection)
