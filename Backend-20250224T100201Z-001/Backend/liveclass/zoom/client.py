import base64
import os
import time
import requests
from django.conf import settings
from django.core.cache import cache


class ZoomClientException(Exception):
    def __init__(self, message, status_code=None, raw_response=None):
        super().__init__(message)
        self.status_code = status_code
        self.raw_response = raw_response


class BaseZoomClient:
    def create_meeting(self, host_email, topic, start_time_utc, duration_minutes, timezone_str="Asia/Kolkata", auto_recording=None):
        raise NotImplementedError

    def get_meeting(self, meeting_id):
        raise NotImplementedError

    def get_past_meeting(self, meeting_id):
        raise NotImplementedError

    def delete_meeting(self, meeting_id):
        raise NotImplementedError

    def end_meeting(self, meeting_id):
        raise NotImplementedError

    def list_recordings(self, meeting_id):
        raise NotImplementedError

    def download_recording_stream(self, download_url, access_token=None):
        raise NotImplementedError

    def list_user_meetings(self, host_email, meeting_type="upcoming", page_size=100):
        raise NotImplementedError


_memory_token_cache = {}


class ServerToServerOAuthZoomClient(BaseZoomClient):
    """
    Official Zoom Server-to-Server OAuth 2.0 API Client.
    Caches bearer token in Django cache until 60 seconds before expiry.
    """
    TOKEN_URL = "https://zoom.us/oauth/token"
    BASE_URL = "https://api.zoom.us/v2"

    def __init__(self, account_id=None, client_id=None, client_secret=None):
        self.account_id = account_id or getattr(settings, 'ZOOM_ACCOUNT_ID', '')
        self.client_id = client_id or getattr(settings, 'ZOOM_CLIENT_ID', '')
        self.client_secret = client_secret or getattr(settings, 'ZOOM_CLIENT_SECRET', '')

    def _get_access_token(self):
        cache_key = f"zoom_s2s_token_{self.account_id}"
        # 1. Try in-memory cache FIRST (instant, 0ms, prevents Redis connect timeouts when Redis is offline)
        cached_mem = _memory_token_cache.get(cache_key)
        if cached_mem and cached_mem.get('expires_at', 0) > time.time() + 60:
            return cached_mem.get('token')

        # 2. Try Redis/Django cache
        try:
            token = cache.get(cache_key)
            if token:
                _memory_token_cache[cache_key] = {
                    'token': token,
                    'expires_at': time.time() + 300
                }
                return token
        except Exception:
            pass

        if not self.account_id or not self.client_id or not self.client_secret:
            raise ZoomClientException("Zoom credentials not configured.")

        auth_header = base64.b64encode(f"{self.client_id}:{self.client_secret}".encode()).decode()
        headers = {
            "Authorization": f"Basic {auth_header}",
            "Content-Type": "application/x-www-form-urlencoded"
        }
        params = {
            "grant_type": "account_credentials",
            "account_id": self.account_id
        }

        try:
            resp = requests.post(self.TOKEN_URL, headers=headers, params=params, timeout=10)
        except requests.RequestException as e:
            raise ZoomClientException(f"Network error requesting Zoom access token: {e}")

        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom token request failed: {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )

        data = resp.json()
        token = data.get("access_token")
        expires_in = int(data.get("expires_in", 3600))
        # Cache with 60s buffer
        cache_timeout = max(60, expires_in - 60)
        try:
            cache.set(cache_key, token, timeout=cache_timeout)
        except Exception:
            pass

        _memory_token_cache[cache_key] = {
            'token': token,
            'expires_at': time.time() + cache_timeout
        }
        return token

    def _request(self, method, endpoint, params=None, json=None, stream=False):
        token = self._get_access_token()
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json"
        }
        url = f"{self.BASE_URL}{endpoint}" if endpoint.startswith("/") else endpoint

        try:
            resp = requests.request(
                method=method,
                url=url,
                headers=headers,
                params=params,
                json=json,
                stream=stream,
                timeout=30
            )
        except requests.RequestException as e:
            raise ZoomClientException(f"Zoom API request error ({method} {endpoint}): {e}")

        return resp

    def create_meeting(self, host_email, topic, start_time_utc, duration_minutes, timezone_str="Asia/Kolkata", auto_recording=None):
        if auto_recording is None:
            auto_recording = getattr(settings, 'ZOOM_AUTO_RECORDING', 'local')

        payload = {
            "topic": topic,
            "type": 2,  # Scheduled meeting
            "start_time": start_time_utc.strftime("%Y-%m-%dT%H:%M:%SZ") if hasattr(start_time_utc, 'strftime') else str(start_time_utc),
            "duration": int(duration_minutes),
            "timezone": timezone_str,
            "settings": {
                "host_video": True,
                "participant_video": True,
                "waiting_room": True,
                "join_before_host": False,
                "use_pmi": False,
                "approval_type": 2,  # No registration required
                "audio": "both",
                "mute_upon_entry": True
            }
        }
        # For cloud/none, set explicitly; for local, omit key so Zoom inherits host account's 'Record to computer'
        if auto_recording in ['cloud', 'none']:
            payload["settings"]["auto_recording"] = auto_recording

        resp = self._request("POST", f"/users/{host_email}/meetings", json=payload)
        if resp.status_code not in (200, 201):
            raise ZoomClientException(
                f"Zoom create meeting failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )

        data = resp.json()
        return {
            "id": str(data["id"]),
            "join_url": data.get("join_url", ""),
            "start_url": data.get("start_url", ""),
            "passcode": data.get("password", "") or data.get("encrypted_password", "")
        }

    def get_meeting(self, meeting_id):
        resp = self._request("GET", f"/meetings/{meeting_id}")
        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom get meeting failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return resp.json()

    def get_past_meeting(self, meeting_id):
        resp = self._request("GET", f"/past_meetings/{meeting_id}")
        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom get past meeting failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return resp.json()

    def delete_meeting(self, meeting_id):
        resp = self._request("DELETE", f"/meetings/{meeting_id}")
        if resp.status_code not in (200, 204, 404):
            raise ZoomClientException(
                f"Zoom delete meeting failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return True

    def end_meeting(self, meeting_id):
        resp = self._request("PUT", f"/meetings/{meeting_id}/status", json={"action": "end"})
        if resp.status_code not in (200, 204, 404):
            raise ZoomClientException(
                f"Zoom end meeting failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return True

    def list_recordings(self, meeting_id):
        resp = self._request("GET", f"/meetings/{meeting_id}/recordings")
        if resp.status_code == 404:
            return {"recording_files": []}
        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom list recordings failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return resp.json()

    def download_recording_stream(self, download_url, access_token=None):
        token = access_token or self._get_access_token()
        headers = {"Authorization": f"Bearer {token}"}
        resp = requests.get(download_url, headers=headers, stream=True, timeout=60)
        if resp.status_code == 401 and access_token:
            sep = "&" if "?" in download_url else "?"
            resp = requests.get(f"{download_url}{sep}access_token={access_token}", stream=True, timeout=60)
        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom download failed ({resp.status_code})",
                status_code=resp.status_code
            )
        return resp


    def delete_recording(self, meeting_id, recording_id=None):
        endpoint = f"/meetings/{meeting_id}/recordings/{recording_id}" if recording_id else f"/meetings/{meeting_id}/recordings"
        resp = self._request("DELETE", endpoint)
        if resp.status_code not in (200, 204, 404):
            raise ZoomClientException(
                f"Zoom delete recording failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        return True

    def list_user_meetings(self, host_email, meeting_type="upcoming", page_size=100):
        resp = self._request("GET", f"/users/{host_email}/meetings", params={"type": meeting_type, "page_size": page_size})
        if resp.status_code != 200:
            raise ZoomClientException(
                f"Zoom list user meetings failed ({resp.status_code}): {resp.text}",
                status_code=resp.status_code,
                raw_response=resp.text
            )
        data = resp.json()
        return data.get("meetings", [])


class FakeZoomClient(BaseZoomClient):
    """
    Deterministic fake client for local testing without Zoom credentials.
    Refuses to run when APP_ENV=production.
    """
    def __init__(self):
        app_env = getattr(settings, 'APP_ENV', 'development').lower()
        if app_env == 'production':
            raise RuntimeError("FakeZoomClient is forbidden in production environment!")

    def create_meeting(self, host_email, topic, start_time_utc, duration_minutes, timezone_str="Asia/Kolkata", auto_recording=None):
        time_str = start_time_utc.isoformat() if hasattr(start_time_utc, 'isoformat') else str(start_time_utc)
        fake_numeric_id = 9000000000 + (abs(hash(f"{topic}_{time_str}")) % 1000000000)
        return {
            "id": str(fake_numeric_id),
            "join_url": f"http://localhost:3000/liveclass/fake-zoom/?meeting_id={fake_numeric_id}",
            "start_url": f"http://localhost:3000/liveclass/fake-zoom/?meeting_id={fake_numeric_id}&role=host",
            "passcode": "123456"
        }

    def get_meeting(self, meeting_id):
        return {
            "id": meeting_id,
            "join_url": f"http://localhost:3000/liveclass/fake-zoom/?meeting_id={meeting_id}",
            "start_url": f"http://localhost:3000/liveclass/fake-zoom/?meeting_id={meeting_id}&role=host",
            "password": "123456",
            "status": "waiting"
        }

    def delete_meeting(self, meeting_id):
        return True

    def end_meeting(self, meeting_id):
        return True

    def get_past_meeting(self, meeting_id):
        from django.utils import timezone
        from datetime import timedelta
        now = timezone.now()
        return {
            "id": meeting_id,
            "duration": 60,
            "total_minutes": 60,
            "start_time": (now - timedelta(minutes=60)).isoformat(),
            "end_time": now.isoformat(),
        }

    def delete_recording(self, meeting_id, recording_id=None):
        return True

    def list_recordings(self, meeting_id):
        return {
            "recording_files": [
                {
                    "id": f"fake_video_{meeting_id}",
                    "file_type": "MP4",
                    "file_size": 1048576,
                    "download_url": f"http://localhost:8000/dev_fixtures/sample.mp4",
                    "recording_start": "2026-10-20T10:00:00Z"
                },
                {
                    "id": f"fake_transcript_{meeting_id}",
                    "file_type": "TRANSCRIPT",
                    "file_size": 2048,
                    "download_url": f"http://localhost:8000/dev_fixtures/sample.vtt",
                    "recording_start": "2026-10-20T10:00:00Z"
                }
            ]
        }

    def download_recording_stream(self, download_url, access_token=None):
        import os
        fixtures_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'dev_fixtures')
        is_transcript = 'transcript' in download_url.lower() or download_url.lower().endswith('.vtt')
        target_path = os.path.join(fixtures_dir, 'sample.vtt' if is_transcript else 'sample.mp4')
        if not os.path.exists(target_path):
            data = b"WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nHello lesson\n" if is_transcript else b"FAKE_VIDEO_CONTENT"
        else:
            with open(target_path, 'rb') as f:
                data = f.read()

        class FakeResponse:
            status_code = 200
            headers = {'content-length': str(len(data))}
            def __init__(self, raw_bytes):
                self._bytes = raw_bytes
            def iter_content(self, chunk_size=65536):
                for i in range(0, len(self._bytes), chunk_size):
                    yield self._bytes[i:i + chunk_size]
            def close(self):
                pass

        return FakeResponse(data)

    def list_user_meetings(self, host_email, meeting_type="upcoming", page_size=100):
        return []


def get_zoom_client():
    mode = getattr(settings, 'ZOOM_CLIENT_MODE', 'fake').lower()
    if mode == 'real':
        return ServerToServerOAuthZoomClient()
    return FakeZoomClient()
