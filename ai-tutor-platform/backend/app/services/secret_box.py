"""Encrypts provider API keys at rest (Fernet: AES-128-CBC + HMAC). The key comes from TUTOR_SECRETS_KEY; in
development it is derived from the JWT secret so local setups need nothing extra. Production requires its own."""
from __future__ import annotations

import base64
import hashlib
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from ..config import get_settings


@lru_cache
def _fernet() -> Fernet:
    s = get_settings()
    key = s.secrets_key or base64.urlsafe_b64encode(hashlib.sha256(("dev-secrets|" + s.jwt_secret).encode()).digest()).decode()
    return Fernet(key.encode())


def seal(value: str) -> str:
    return _fernet().encrypt(value.encode()).decode()


def unseal(token: str) -> str:
    """Empty string when the token can't be decrypted (e.g. TUTOR_SECRETS_KEY changed): the key must be re-entered."""
    try:
        return _fernet().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return ""
