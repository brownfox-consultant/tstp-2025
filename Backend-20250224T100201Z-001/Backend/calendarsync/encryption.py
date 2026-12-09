import base64
import hashlib
from django.conf import settings
from cryptography.fernet import Fernet, MultiFernet


def _get_fernet_instance():
    """
    Returns a MultiFernet instance initialized from CALENDARSYNC_ENCRYPTION_KEY.
    Supports comma-separated keys for seamless key rotation.
    If no key is configured in dev/test, falls back to a deterministic key derived from SECRET_KEY.
    """
    raw_keys = getattr(settings, 'CALENDARSYNC_ENCRYPTION_KEY', None)
    fernets = []

    if raw_keys:
        if isinstance(raw_keys, str):
            key_list = [k.strip() for k in raw_keys.split(',') if k.strip()]
        elif isinstance(raw_keys, (list, tuple)):
            key_list = [str(k).strip() for k in raw_keys if str(k).strip()]
        else:
            key_list = []

        for key in key_list:
            try:
                fernets.append(Fernet(key.encode('utf-8') if isinstance(key, str) else key))
            except Exception:
                continue

    if not fernets:
        # Fallback for dev/test: derive a 32-byte urlsafe base64 key from Django SECRET_KEY
        secret = getattr(settings, 'SECRET_KEY', 'default-dev-secret-key').encode('utf-8')
        derived_32 = hashlib.sha256(secret).digest()
        fallback_key = base64.urlsafe_b64encode(derived_32)
        fernets.append(Fernet(fallback_key))

    return MultiFernet(fernets)


def encrypt_token(raw_token: str) -> str:
    """
    Encrypts a raw string token using MultiFernet primary key.
    Returns a URL-safe utf-8 string.
    """
    if not raw_token:
        return ""
    f = _get_fernet_instance()
    encrypted_bytes = f.encrypt(raw_token.encode('utf-8'))
    return encrypted_bytes.decode('utf-8')


def decrypt_token(encrypted_token: str) -> str:
    """
    Decrypts an encrypted token string using MultiFernet.
    """
    if not encrypted_token:
        return ""
    f = _get_fernet_instance()
    decrypted_bytes = f.decrypt(encrypted_token.encode('utf-8'))
    return decrypted_bytes.decode('utf-8')
