import base64
import hashlib
import hmac
import json
import logging
import secrets
import time
import urllib.parse
from django.conf import settings
from django.core.cache import cache
from django.http import HttpResponseRedirect
from django.shortcuts import redirect
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
import requests

from .constants import (
    CONN_CONNECTED,
    CONN_NEEDS_RECONNECT,
    CONN_DISCONNECTED,
    GOOGLE_AUTH_URI,
    GOOGLE_TOKEN_URI,
    DEFAULT_SCOPES,
    SCOPE_CALENDAR_EVENTS_OWNED,
    SCOPE_CALENDAR_EVENTS_FULL,
    STATE_EXPIRY_SECONDS,
)
from .models import GoogleCalendarConnection, GoogleCalendarEvent
from .encryption import encrypt_token, decrypt_token
from .tasks import (
    is_calendarsync_enabled,
    backfill_user_calendar_task,
    disconnect_cleanup_task,
)

logger = logging.getLogger(__name__)


def get_user_role_name(user):
    return getattr(user, 'role', None).name if getattr(user, 'role', None) else ''


def is_role_allowed_for_sync(user):
    role = get_user_role_name(user)
    if role in ('faculty', 'student', 'admin') or getattr(user, 'is_superuser', False):
        return True
    if role == 'parent' and getattr(settings, 'CALENDARSYNC_ALLOW_PARENT', False):
        return True
    return False


def is_admin_user(user):
    return getattr(user, 'is_superuser', False) or get_user_role_name(user) == 'admin'


def generate_pkce_pair():
    """Generates code_verifier and S256 code_challenge."""
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode('ascii')).digest()
    challenge = base64.urlsafe_b64encode(digest).decode('ascii').rstrip('=')
    return verifier, challenge


_memory_pkce_cache = {}
_memory_cooldown_cache = {}


def store_pkce_verifier(nonce, verifier):
    _memory_pkce_cache[f"gcal_pkce_{nonce}"] = (verifier, time.time())
    try:
        cache.set(f"gcal_pkce_{nonce}", verifier, timeout=STATE_EXPIRY_SECONDS)
    except Exception as exc:
        logger.warning(f"Cache.set failed for PKCE verifier (using in-memory fallback): {exc}")


def get_pkce_verifier(nonce, state_payload=None):
    # 1. Prefer tamper-proof signed payload verifier if available
    if state_payload and state_payload.get('cv'):
        return state_payload.get('cv')
    # 2. Check in-memory fallback
    cached = _memory_pkce_cache.get(f"gcal_pkce_{nonce}")
    if cached:
        val, ts = cached
        if time.time() - ts <= STATE_EXPIRY_SECONDS:
            return val
        else:
            _memory_pkce_cache.pop(f"gcal_pkce_{nonce}", None)
    # 3. Check Django/Redis cache
    try:
        return cache.get(f"gcal_pkce_{nonce}")
    except Exception as exc:
        logger.warning(f"Cache.get failed for PKCE verifier: {exc}")
        return None


def delete_pkce_verifier(nonce):
    _memory_pkce_cache.pop(f"gcal_pkce_{nonce}", None)
    try:
        cache.delete(f"gcal_pkce_{nonce}")
    except Exception:
        pass


def sign_state(user_id, role, nonce, verifier='', target_url=''):
    """Creates an HMAC-signed state payload."""
    payload = {
        'uid': user_id,
        'role': role,
        'nonce': nonce,
        'cv': verifier,
        'tu': target_url,
        'ts': int(time.time()),
    }
    raw = json.dumps(payload, sort_keys=True)
    raw_b64 = base64.urlsafe_b64encode(raw.encode('utf-8')).decode('utf-8')
    secret = settings.SECRET_KEY.encode('utf-8')
    sig = hmac.new(secret, raw_b64.encode('utf-8'), hashlib.sha256).hexdigest()
    return f"{raw_b64}.{sig}"


def verify_state(signed_state):
    """Verifies HMAC signature and expiration of state string. Returns payload dict or None."""
    try:
        parts = signed_state.split('.')
        if len(parts) != 2:
            return None
        raw_b64, sig = parts
        secret = settings.SECRET_KEY.encode('utf-8')
        expected_sig = hmac.new(secret, raw_b64.encode('utf-8'), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected_sig):
            return None
        raw = base64.urlsafe_b64decode(raw_b64.encode('utf-8')).decode('utf-8')
        payload = json.loads(raw)
        # Check expiry
        if int(time.time()) - payload.get('ts', 0) > STATE_EXPIRY_SECONDS:
            return None
        return payload
    except Exception:
        return None


class CalendarSyncStatusView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        enabled = is_calendarsync_enabled()
        if not enabled:
            return Response({
                "feature_enabled": False,
                "connected": False,
                "status": None,
                "google_email": None,
                "sync_enabled": False,
                "last_synced_at": None,
                "last_error": "",
            })

        if not is_role_allowed_for_sync(request.user) and not is_admin_user(request.user):
            return Response({
                "error_code": "FORBIDDEN_ROLE",
                "detail": "Google Calendar sync is only available for Faculty, Students, and authorized Parents."
            }, status=status.HTTP_403_FORBIDDEN)

        conn = GoogleCalendarConnection.objects.filter(user=request.user).first()
        if not conn or conn.status == CONN_DISCONNECTED:
            return Response({
                "feature_enabled": True,
                "connected": False,
                "status": None,
                "google_email": None,
                "sync_enabled": False,
                "last_synced_at": None,
                "last_error": "",
            })

        return Response({
            "feature_enabled": True,
            "connected": conn.status == CONN_CONNECTED,
            "status": conn.status,
            "google_email": conn.google_email,
            "sync_enabled": conn.sync_enabled,
            "last_synced_at": conn.last_synced_at,
            "last_error": conn.last_error,
        })


class GoogleOAuthConnectView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        try:
            if not is_calendarsync_enabled():
                return Response({
                    "error_code": "FEATURE_DISABLED",
                    "detail": "Google Calendar sync is currently disabled."
                }, status=status.HTTP_403_FORBIDDEN)

            if not is_role_allowed_for_sync(request.user):
                return Response({
                    "error_code": "FORBIDDEN_ROLE",
                    "detail": "Google Calendar sync is only available for Faculty, Students, and authorized Parents."
                }, status=status.HTTP_403_FORBIDDEN)

            client_id = getattr(settings, 'GOOGLE_OAUTH_CLIENT_ID', '')
            client_secret = getattr(settings, 'GOOGLE_OAUTH_CLIENT_SECRET', '')
            redirect_uri = getattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', '')
            client_mode = getattr(settings, 'CALENDARSYNC_CLIENT_MODE', 'fake').lower()

            target_redirect = request.GET.get('redirect_uri', '')

            role = get_user_role_name(request.user)
            nonce = secrets.token_hex(16)
            verifier, challenge = generate_pkce_pair()
            state = sign_state(request.user.id, role, nonce, verifier=verifier, target_url=target_redirect)

            # Store PKCE verifier safely in memory and cache
            store_pkce_verifier(nonce, verifier)

            # In fake mode, redirect to callback immediately or return a mock connect URL
            if client_mode == 'fake':
                mock_url = f"{redirect_uri}?code=fake-code-{request.user.id}&state={urllib.parse.quote(state)}"
                return Response({"auth_url": mock_url})

            if not client_id or not client_secret or not redirect_uri:
                return Response({
                    "error_code": "CONFIG_ERROR",
                    "detail": "Google OAuth is not configured properly. Missing GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, or GOOGLE_OAUTH_REDIRECT_URI."
                }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

            params = {
                'client_id': client_id,
                'redirect_uri': redirect_uri,
                'response_type': 'code',
                'scope': ' '.join(DEFAULT_SCOPES),
                'access_type': 'offline',
                'prompt': 'consent',
                'state': state,
                'code_challenge': challenge,
                'code_challenge_method': 'S256',
            }
            auth_url = f"{GOOGLE_AUTH_URI}?{urllib.parse.urlencode(params)}"
            return Response({"auth_url": auth_url})

        except Exception as exc:
            logger.exception("Error in GoogleOAuthConnectView: %s", exc)
            return Response({
                "error_code": "CONNECT_ERROR",
                "detail": f"Failed to initiate Google Calendar connection: {str(exc)}"
            }, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class GoogleOAuthCallbackView(APIView):
    permission_classes = []

    def get(self, request):
        frontend_base = getattr(settings, 'FRONTEND_URL', 'http://localhost:3000').rstrip('/')
        role = get_user_role_name(request.user) if request.user.is_authenticated else 'faculty'
        user_id = request.user.id if request.user.is_authenticated else ''

        redirect_target_base = f"{frontend_base}/tstp/{role}/{user_id}/calendar" if user_id else f"{frontend_base}/login"

        if not is_calendarsync_enabled():
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=disabled")

        error_param = request.GET.get('error')
        if error_param:
            logger.warning(f"Google OAuth callback received error: {error_param}")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason={error_param}")

        state = request.GET.get('state')
        code = request.GET.get('code')

        if not state or not code:
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=missing_parameters")

        payload = verify_state(state)
        if not payload:
            logger.warning("Google OAuth callback: Invalid or expired state signature.")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=invalid_state")

        # Restore target redirect from signed state if provided
        if payload.get('tu'):
            redirect_target_base = payload.get('tu')
        elif payload.get('uid') and payload.get('role'):
            redirect_target_base = f"{frontend_base}/tstp/{payload.get('role')}/{payload.get('uid')}/calendar"

        # Determine target user
        target_user = request.user if request.user.is_authenticated else None
        if not target_user or target_user.id != payload.get('uid'):
            from django.contrib.auth import get_user_model
            User = get_user_model()
            target_user = User.objects.filter(id=payload.get('uid')).first()

        if not target_user:
            logger.warning("Google OAuth callback: Target user not found.")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=user_not_found")

        if not is_role_allowed_for_sync(target_user):
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=forbidden_role")

        nonce = payload.get('nonce')
        client_mode = getattr(settings, 'CALENDARSYNC_CLIENT_MODE', 'fake').lower()

        # In fake client mode: simulate successful exchange
        if client_mode == 'fake':
            fake_email = f"{target_user.username or 'user'}@gmail.com"
            fake_refresh_token = f"fake-refresh-token-{target_user.id}"
            conn, _ = GoogleCalendarConnection.objects.get_or_create(user=target_user)
            conn.google_email = fake_email
            conn.refresh_token_encrypted = encrypt_token(fake_refresh_token)
            conn.granted_scopes = ' '.join(DEFAULT_SCOPES)
            conn.status = CONN_CONNECTED
            conn.sync_enabled = True
            conn.last_error = ''
            conn.save()

            # Enqueue backfill
            try:
                backfill_user_calendar_task.delay(conn.id)
            except Exception as e:
                logger.warning(f"Backfill task enqueue failed: {e}")

            delete_pkce_verifier(nonce)
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=connected")

        # Real client mode: retrieve code_verifier
        code_verifier = get_pkce_verifier(nonce, state_payload=payload)
        if not code_verifier:
            logger.warning("Google OAuth callback: Missing or expired PKCE code_verifier.")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=pkce_missing")

        client_id = getattr(settings, 'GOOGLE_OAUTH_CLIENT_ID', '')
        client_secret = getattr(settings, 'GOOGLE_OAUTH_CLIENT_SECRET', '')
        redirect_uri = getattr(settings, 'GOOGLE_OAUTH_REDIRECT_URI', '')

        # Exchange code for tokens
        token_data = {
            'client_id': client_id,
            'client_secret': client_secret,
            'code': code,
            'code_verifier': code_verifier,
            'grant_type': 'authorization_code',
            'redirect_uri': redirect_uri,
        }

        try:
            resp = requests.post(GOOGLE_TOKEN_URI, data=token_data, timeout=10)
        except Exception as exc:
            logger.error(f"Failed to reach Google token endpoint: {exc}")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=network_error")

        if resp.status_code != 200:
            err_detail = "exchange_failed"
            try:
                err_json = resp.json()
                err_detail = err_json.get('error_description') or err_json.get('error') or f"exchange_failed_{resp.status_code}"
            except Exception:
                err_detail = f"exchange_failed_{resp.status_code}"

            logger.error(f"Google token exchange failed ({resp.status_code}): {resp.text}")
            try:
                with open(f"{settings.BASE_DIR}/logs/oauth_debug.log", "a", encoding="utf-8") as f:
                    f.write(f"\n[{timezone.now()}] Token Exchange Failed ({resp.status_code}):\nResponse: {resp.text}\nSent params (sanitized): client_id={client_id[:15]}..., redirect_uri={redirect_uri}, has_secret={bool(client_secret)}, has_verifier={bool(code_verifier)}\n")
            except Exception:
                pass
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason={urllib.parse.quote(str(err_detail))}")

        token_res = resp.json()
        refresh_token = token_res.get('refresh_token')
        access_token = token_res.get('access_token')
        granted_scope = token_res.get('scope', '')

        # Validate that Calendar scope was granted
        if SCOPE_CALENDAR_EVENTS_OWNED not in granted_scope and SCOPE_CALENDAR_EVENTS_FULL not in granted_scope:
            logger.warning("User denied Calendar scope during Google consent.")
            return HttpResponseRedirect(f"{redirect_target_base}?gcal=error&reason=scope_denied")

        # Get Google email via userinfo endpoint
        google_email = ''
        try:
            userinfo_resp = requests.get(
                'https://openidconnect.googleapis.com/v1/userinfo',
                headers={'Authorization': f'Bearer {access_token}'},
                timeout=5
            )
            if userinfo_resp.status_code == 200:
                google_email = userinfo_resp.json().get('email', '')
        except Exception:
            pass

        if not google_email:
            google_email = target_user.email or f"user-{target_user.id}@gmail.com"

        # Save connection with encrypted refresh token
        conn, _ = GoogleCalendarConnection.objects.get_or_create(user=target_user)
        conn.google_email = google_email
        if refresh_token:
            conn.refresh_token_encrypted = encrypt_token(refresh_token)
        conn.granted_scopes = granted_scope
        conn.status = CONN_CONNECTED
        conn.sync_enabled = True
        conn.last_error = ''
        conn.save()

        # Enqueue backfill
        try:
            backfill_user_calendar_task.delay(conn.id)
        except Exception as e:
            logger.warning(f"Backfill task enqueue failed: {e}")

        # Clear cached PKCE verifier
        delete_pkce_verifier(nonce)

        return HttpResponseRedirect(f"{redirect_target_base}?gcal=connected")


class GoogleOAuthDisconnectView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not is_calendarsync_enabled():
            return Response({"error_code": "FEATURE_DISABLED", "detail": "Feature is disabled."}, status=status.HTTP_403_FORBIDDEN)

        conn = GoogleCalendarConnection.objects.filter(user=request.user).first()
        if not conn or conn.status == CONN_DISCONNECTED:
            return Response({"detail": "Already disconnected."}, status=status.HTTP_200_OK)

        raw_token = decrypt_token(conn.refresh_token_encrypted)
        conn.status = CONN_DISCONNECTED
        conn.sync_enabled = False
        conn.refresh_token_encrypted = ''
        conn.save(update_fields=['status', 'sync_enabled', 'refresh_token_encrypted', 'updated_at'])

        # Launch background task to revoke and clean up events
        disconnect_cleanup_task.delay(conn.id, revoke_token_str=raw_token)

        return Response({"detail": "Disconnected successfully."}, status=status.HTTP_200_OK)


class CalendarSyncSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def patch(self, request):
        if not is_calendarsync_enabled():
            return Response({"error_code": "FEATURE_DISABLED", "detail": "Feature is disabled."}, status=status.HTTP_403_FORBIDDEN)

        if not is_role_allowed_for_sync(request.user):
            return Response({"error_code": "FORBIDDEN_ROLE", "detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        conn = GoogleCalendarConnection.objects.filter(user=request.user).first()
        if not conn or conn.status != CONN_CONNECTED:
            return Response({"error_code": "NOT_CONNECTED", "detail": "No active Google Calendar connection."}, status=status.HTTP_400_BAD_REQUEST)

        sync_enabled = request.data.get('sync_enabled')
        if sync_enabled is not None:
            conn.sync_enabled = bool(sync_enabled)
            conn.save(update_fields=['sync_enabled', 'updated_at'])
            if conn.sync_enabled:
                backfill_user_calendar_task.delay(conn.id)

        return Response({
            "sync_enabled": conn.sync_enabled,
            "status": conn.status,
            "detail": "Settings updated."
        })


class CalendarSyncNowView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not is_calendarsync_enabled():
            return Response({"error_code": "FEATURE_DISABLED", "detail": "Feature is disabled."}, status=status.HTTP_403_FORBIDDEN)

        if not is_role_allowed_for_sync(request.user):
            return Response({"error_code": "FORBIDDEN_ROLE", "detail": "Not authorized."}, status=status.HTTP_403_FORBIDDEN)

        conn = GoogleCalendarConnection.objects.filter(user=request.user).first()
        if not conn or conn.status != CONN_CONNECTED:
            return Response({"error_code": "NOT_CONNECTED", "detail": "No active Google Calendar connection."}, status=status.HTTP_400_BAD_REQUEST)

        # Rate limit check: 60 seconds cooldown
        cache_key = f"gcal_sync_now_{request.user.id}"
        is_rate_limited = False
        try:
            if cache.get(cache_key):
                is_rate_limited = True
        except Exception:
            pass

        last_sync_time = _memory_cooldown_cache.get(cache_key, 0)
        if time.time() - last_sync_time < 60:
            is_rate_limited = True

        if is_rate_limited:
            return Response({
                "error_code": "RATE_LIMITED",
                "detail": "Please wait a minute before requesting another sync."
            }, status=status.HTTP_429_TOO_MANY_REQUESTS)

        _memory_cooldown_cache[cache_key] = time.time()
        try:
            cache.set(cache_key, True, timeout=60)
        except Exception:
            pass
        backfill_user_calendar_task.delay(conn.id)

        return Response({"detail": "Sync initiated. Your sessions are being updated."}, status=status.HTTP_200_OK)


class CalendarSyncAdminHealthView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not is_admin_user(request.user):
            return Response({"detail": "Admin access required."}, status=status.HTTP_403_FORBIDDEN)

        total_conns = GoogleCalendarConnection.objects.count()
        connected_count = GoogleCalendarConnection.objects.filter(status=CONN_CONNECTED).count()
        reconnect_count = GoogleCalendarConnection.objects.filter(status=CONN_NEEDS_RECONNECT).count()
        disconnected_count = GoogleCalendarConnection.objects.filter(status=CONN_DISCONNECTED).count()

        recent_failures = list(GoogleCalendarEvent.objects.filter(
            status__in=['FAILED', 'USER_DELETED']
        ).order_by('-updated_at')[:10].values(
            'id', 'session_id', 'status', 'attempts', 'last_error', 'updated_at'
        ))

        event_counts = {
            "synced": GoogleCalendarEvent.objects.filter(status='SYNCED').count(),
            "pending": GoogleCalendarEvent.objects.filter(status='PENDING').count(),
            "failed": GoogleCalendarEvent.objects.filter(status='FAILED').count(),
            "removed": GoogleCalendarEvent.objects.filter(status='REMOVED').count(),
        }

        return Response({
            "feature_enabled": is_calendarsync_enabled(),
            "connections": {
                "total": total_conns,
                "connected": connected_count,
                "needs_reconnect": reconnect_count,
                "disconnected": disconnected_count,
            },
            "events": event_counts,
            "recent_failures": recent_failures,
        })
