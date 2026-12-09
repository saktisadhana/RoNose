"""Firebase ID token check. Needs only the project id: signatures are verified against Google's public keys."""
from __future__ import annotations

import base64
import json
import os
import time
from collections import defaultdict, deque

from fastapi import Header, HTTPException

PROJECT_ID = os.environ.get("FIREBASE_PROJECT_ID", "ronose-iot")
_session = None


def _b64(part: str) -> dict:
    return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))


def _claims(token: str) -> dict:
    # Local development only: the Firebase Auth emulator signs nothing (alg "none").
    if os.environ.get("ML_ALLOW_EMULATOR") == "1":
        try:
            head, body, _ = token.split(".")
            claims = _b64(body)
            if _b64(head).get("alg") == "none" and str(claims.get("iss", "")).startswith("https://securetoken.google.com/demo-"):
                return claims
        except (ValueError, json.JSONDecodeError):
            pass
    global _session
    import cachecontrol
    import requests
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token
    if _session is None:
        _session = cachecontrol.CacheControl(requests.Session())
    return id_token.verify_firebase_token(token, google_requests.Request(session=_session), audience=PROJECT_ID)


_hits: dict[tuple[str, str], deque] = defaultdict(deque)


def _limit(uid: str, bucket: str, count: int, seconds: int = 60) -> None:
    hits, now = _hits[(uid, bucket)], time.monotonic()
    while hits and now - hits[0] > seconds:
        hits.popleft()
    if len(hits) >= count:
        raise HTTPException(429, "Terlalu banyak permintaan. Coba lagi sebentar.")
    hits.append(now)


def account(bucket: str, count: int):
    """FastAPI dependency: verified uid, on the allow list, within the per-minute limit for this bucket."""
    def check(authorization: str = Header(default="")) -> str:
        scheme, _, token = authorization.partition(" ")
        if scheme.lower() != "bearer" or not token:
            raise HTTPException(401, "Token login diperlukan.")
        try:
            claims = _claims(token)
        except Exception:
            raise HTTPException(401, "Token login tidak valid.") from None
        uid = str(claims.get("user_id") or claims.get("sub") or "")
        allowed = [u.strip() for u in os.environ.get("ML_ALLOWED_UIDS", "").split(",") if u.strip()]
        if not uid or (allowed and uid not in allowed):
            raise HTTPException(403, "Akun ini tidak diizinkan memakai layanan model.")
        _limit(uid, bucket, count)
        return uid
    return check
