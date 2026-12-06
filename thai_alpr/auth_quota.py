"""API Key verification, per-minute rate limiting, and Supabase quota enforcement.

Behavior:
- If SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set:
    Enforces X-API-Key authentication, rate limits, plan permissions, and monthly quotas
    against Supabase via REST (no heavy SDK dependency required).
- If they are NOT set (local dev):
    Runs in open local mode so developers can test without configuring Supabase.
"""

from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timezone
import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
from typing import Deque, Dict, Optional, Tuple
import requests
from fastapi import Header, HTTPException, Query


@dataclass
class AuthContext:
    user_id: str
    api_key_id: str
    package_slug: str
    quota_limit: int
    quota_used: int
    rate_limit_per_min: int
    allow_video: bool
    is_local_bypass: bool = False


class QuotaManager:
    def __init__(self) -> None:
        self.supabase_url = os.getenv("SUPABASE_URL", "").rstrip("/")
        self.service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
        self.enabled = bool(self.supabase_url and self.service_key)
        self._token_secret = (
            os.getenv("STREAM_TOKEN_SECRET")
            or self.service_key
            or secrets.token_hex(32)
        ).encode("utf-8")
        self._rate_lock = threading.Lock()
        self._rate_buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._demo_buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._demo_daily_buckets: Dict[str, Deque[float]] = defaultdict(deque)

    def check_demo_limit(self, client_ip: str, per_min: int = 3, per_day: int = 10) -> None:
        """Strict rate limit for public /demo/detect (per-minute + per-24h per IP)."""
        now = time.time()
        with self._rate_lock:
            q_min = self._demo_buckets[client_ip]
            while q_min and now - q_min[0] > 60.0:
                q_min.popleft()
            if len(q_min) >= per_min:
                raise HTTPException(
                    status_code=429,
                    detail=f"โควตาทดลองชั่วคราวเต็ม ({per_min} ครั้ง/นาที) กรุณารอสักครู่หรือสมัครใช้งานฟรี",
                )

            q_day = self._demo_daily_buckets[client_ip]
            while q_day and now - q_day[0] > 86400.0:
                q_day.popleft()
            if len(q_day) >= per_day:
                raise HTTPException(
                    status_code=429,
                    detail=f"ครบโควตาทดลองหน้าเว็บแล้ว ({per_day} ครั้ง/วัน) กรุณาสมัครบัญชีฟรีเพื่อรับ 100 requests/เดือน",
                )

            q_min.append(now)
            q_day.append(now)

    def create_stream_token(self, ctx: AuthContext, source: str, ttl_seconds: int = 300) -> Tuple[str, int]:
        """Issue a short-lived HMAC-signed stream token locked to a specific camera source."""
        ttl = max(30, min(3600, int(ttl_seconds)))
        exp = int(time.time()) + ttl
        payload = {
            "uid": ctx.user_id,
            "kid": ctx.api_key_id,
            "pkg": ctx.package_slug,
            "ql": ctx.quota_limit,
            "qu": ctx.quota_used,
            "rl": ctx.rate_limit_per_min,
            "src": source,
            "exp": exp,
            "loc": ctx.is_local_bypass,
        }
        raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).decode("ascii")
        sig = hmac.new(self._token_secret, raw.encode("ascii"), hashlib.sha256).hexdigest()[:32]
        return f"st_{raw}.{sig}", exp

    def verify_stream_token(self, token: str) -> Tuple[AuthContext, str]:
        """Verify a short-lived stream token and return (AuthContext, locked_source)."""
        if not token or not token.startswith("st_") or "." not in token:
            raise HTTPException(status_code=401, detail="Invalid stream token.")
        body = token[3:]
        raw, sig = body.rsplit(".", 1)
        expected = hmac.new(self._token_secret, raw.encode("ascii"), hashlib.sha256).hexdigest()[:32]
        if not hmac.compare_digest(sig, expected):
            raise HTTPException(status_code=401, detail="Invalid or tampered stream token.")
        try:
            payload = json.loads(base64.urlsafe_b64decode(raw.encode("ascii")).decode("utf-8"))
        except Exception:
            raise HTTPException(status_code=401, detail="Malformed stream token.")

        if int(payload.get("exp", 0)) < int(time.time()):
            raise HTTPException(status_code=401, detail="Stream token expired. Request a new token via POST /stream/token.")

        ctx = AuthContext(
            user_id=str(payload["uid"]),
            api_key_id=str(payload["kid"]),
            package_slug=str(payload["pkg"]),
            quota_limit=int(payload["ql"]),
            quota_used=int(payload["qu"]),
            rate_limit_per_min=int(payload["rl"]),
            allow_video=True,
            is_local_bypass=bool(payload.get("loc", False)),
        )
        return ctx, str(payload["src"])

    def _headers(self) -> Dict[str, str]:
        headers = {
            "apikey": self.service_key,
            "Content-Type": "application/json",
        }
        # New Supabase sb_secret_* keys are non-JWT and authenticate via 'apikey' header only;
        # Legacy JWT service_role keys (eyJ...) also use Authorization: Bearer.
        if not self.service_key.startswith("sb_secret_"):
            headers["Authorization"] = f"Bearer {self.service_key}"
        return headers

    def check_rate_limit(self, bucket_key: str, limit_per_min: int, is_demo: bool = False) -> None:
        now = time.time()
        window = 60.0
        with self._rate_lock:
            store = self._demo_buckets if is_demo else self._rate_buckets
            q = store[bucket_key]
            while q and now - q[0] > window:
                q.popleft()
            if len(q) >= limit_per_min:
                raise HTTPException(
                    status_code=429,
                    detail=f"Rate limit exceeded ({limit_per_min} requests/minute). Please slow down or upgrade your plan.",
                )
            q.append(now)

    def verify_api_key(self, raw_key: Optional[str], require_video: bool = False) -> AuthContext:
        if not self.enabled:
            return AuthContext(
                user_id="local",
                api_key_id="local",
                package_slug="local",
                quota_limit=999999,
                quota_used=0,
                rate_limit_per_min=999,
                allow_video=True,
                is_local_bypass=True,
            )

        if not raw_key:
            raise HTTPException(
                status_code=401,
                detail="Missing API key. Pass header 'X-API-Key: lpr_...' or query '?api_key=...'.",
            )

        key_hash = hashlib.sha256(raw_key.strip().encode("utf-8")).hexdigest()

        # 1. Look up active key
        r_key = requests.get(
            f"{self.supabase_url}/rest/v1/api_keys",
            headers=self._headers(),
            params={
                "key_hash": f"eq.{key_hash}",
                "is_active": "eq.true",
                "select": "id,user_id",
            },
            timeout=8,
        )
        if r_key.status_code != 200:
            raise HTTPException(status_code=503, detail="Auth service unavailable.")
        keys = r_key.json()
        if not keys:
            raise HTTPException(status_code=401, detail="Invalid or revoked API key.")

        api_key_id = keys[0]["id"]
        user_id = keys[0]["user_id"]

        # 2. Fetch user profile + package details
        r_prof = requests.get(
            f"{self.supabase_url}/rest/v1/profiles",
            headers=self._headers(),
            params={
                "id": f"eq.{user_id}",
                "select": "id,package_slug,quota_limit,quota_used,plan_expires_at,packages(rate_limit_per_min,allow_video)",
            },
            timeout=8,
        )
        if r_prof.status_code != 200 or not r_prof.json():
            raise HTTPException(status_code=403, detail="User profile not found.")

        prof = r_prof.json()[0]
        pkg = prof.get("packages") or {}
        package_slug = prof["package_slug"]
        quota_limit = int(prof["quota_limit"])
        quota_used = int(prof["quota_used"])
        rate_limit = int(pkg.get("rate_limit_per_min", 10))
        allow_video = bool(pkg.get("allow_video", False))

        # Check plan expiry (if paid plan expired, block until renewed)
        expires_at = prof.get("plan_expires_at")
        if expires_at and package_slug != "free":
            try:
                exp_dt = datetime.fromisoformat(expires_at.replace("Z", "+00:00"))
                if exp_dt < datetime.now(timezone.utc):
                    raise HTTPException(
                        status_code=402,
                        detail="Your subscription package has expired. Please renew in the dashboard.",
                    )
            except ValueError:
                pass

        if require_video and not allow_video:
            raise HTTPException(
                status_code=403,
                detail="Video/WebSocket API requires Pro or Business package. Please upgrade in your dashboard.",
            )

        if quota_used >= quota_limit:
            raise HTTPException(
                status_code=402,
                detail=f"Monthly quota exceeded ({quota_used}/{quota_limit}). Please upgrade your package.",
            )

        self.check_rate_limit(user_id, rate_limit, is_demo=False)

        return AuthContext(
            user_id=user_id,
            api_key_id=api_key_id,
            package_slug=package_slug,
            quota_limit=quota_limit,
            quota_used=quota_used,
            rate_limit_per_min=rate_limit,
            allow_video=allow_video,
        )

    def record_usage(
        self,
        ctx: AuthContext,
        endpoint: str,
        plates_detected: int,
        inference_ms: float,
        cost: int = 1,
        status_code: int = 200,
    ) -> None:
        if not self.enabled or ctx.is_local_bypass:
            return
        try:
            # Atomic quota increment
            r1 = requests.post(
                f"{self.supabase_url}/rest/v1/rpc/increment_quota",
                headers=self._headers(),
                json={"p_user_id": ctx.user_id, "p_amount": cost},
                timeout=5,
            )
            if r1.status_code >= 300:
                print(f"[WARN] increment_quota failed ({r1.status_code}): {r1.text}")
            # Update key last_used_at
            r2 = requests.patch(
                f"{self.supabase_url}/rest/v1/api_keys",
                headers=self._headers(),
                params={"id": f"eq.{ctx.api_key_id}"},
                json={"last_used_at": datetime.now(timezone.utc).isoformat()},
                timeout=5,
            )
            if r2.status_code >= 300:
                print(f"[WARN] api_keys update failed ({r2.status_code}): {r2.text}")
            # Insert usage log
            r3 = requests.post(
                f"{self.supabase_url}/rest/v1/usage_logs",
                headers=self._headers(),
                json={
                    "user_id": ctx.user_id,
                    "api_key_id": ctx.api_key_id,
                    "endpoint": endpoint,
                    "plates_detected": plates_detected,
                    "inference_ms": round(inference_ms, 2),
                    "status_code": status_code,
                },
                timeout=5,
            )
            if r3.status_code >= 300:
                print(f"[WARN] usage_logs insert failed ({r3.status_code}): {r3.text}")
        except Exception as exc:
            print(f"[WARN] record_usage exception: {exc}")


quota_manager = QuotaManager()


def require_image_api_key(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    api_key: Optional[str] = Query(default=None),
) -> AuthContext:
    return quota_manager.verify_api_key(x_api_key or api_key, require_video=False)


def require_video_api_key(
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
    api_key: Optional[str] = Query(default=None),
) -> AuthContext:
    return quota_manager.verify_api_key(x_api_key or api_key, require_video=True)
