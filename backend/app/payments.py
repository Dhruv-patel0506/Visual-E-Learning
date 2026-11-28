"""Payments: provider adapter (Razorpay for India; a dev simulator outside production) + subscription service.

Money rules:
- A subscription is created only from a server-verified payment (checkout signature or webhook), never from the
  browser's word.
- Completing the same payment twice is a no-op (idempotent on provider order/payment ids).
- Renewals extend from the current end date, so paying early never loses days.
"""
from __future__ import annotations

import hashlib
import hmac
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy.orm import Session

from .config import get_settings
from .models import Payment, Plan, Subscription, User


class PaymentError(RuntimeError):
    pass


def _hmac(secret: str, msg: bytes) -> str:
    return hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


@dataclass
class Order:
    order_id: str
    checkout: dict  # public values the browser needs (never secrets)


class RazorpayProvider:
    name = "razorpay"
    API = "https://api.razorpay.com/v1"

    def __init__(self, key_id: str, key_secret: str, webhook_secret: str, client: httpx.Client | None = None):
        if not (key_id and key_secret):
            raise PaymentError("Razorpay keys are not configured (VEL_RAZORPAY_KEY_ID / VEL_RAZORPAY_KEY_SECRET)")
        self.key_id, self.key_secret, self.webhook_secret = key_id, key_secret, webhook_secret
        self.client = client or httpx.Client(timeout=20.0)

    def create_order(self, amount_paise: int, currency: str, receipt: str) -> Order:
        r = self.client.post(f"{self.API}/orders", auth=(self.key_id, self.key_secret),
                             json={"amount": amount_paise, "currency": currency, "receipt": receipt[:40]})
        if r.status_code >= 400:
            raise PaymentError(f"Razorpay order failed: HTTP {r.status_code}")
        oid = r.json()["id"]
        return Order(oid, {"provider": "razorpay", "key": self.key_id, "order_id": oid, "amount": amount_paise,
                           "currency": currency})

    def verify_checkout(self, order_id: str, payment_id: str, signature: str) -> bool:
        return hmac.compare_digest(_hmac(self.key_secret, f"{order_id}|{payment_id}".encode()), signature or "")

    def verify_webhook(self, body: bytes, signature: str) -> bool:
        return bool(self.webhook_secret) and hmac.compare_digest(_hmac(self.webhook_secret, body), signature or "")


class DevProvider:
    """Simulated payments for local development and demos. Refused in production."""

    name = "dev"

    def __init__(self, secret: str):
        self.secret = secret

    def create_order(self, amount_paise: int, currency: str, receipt: str) -> Order:
        oid = f"dev_order_{uuid.uuid4().hex[:16]}"
        pid = f"dev_pay_{uuid.uuid4().hex[:16]}"
        return Order(oid, {"provider": "dev", "order_id": oid, "amount": amount_paise, "currency": currency,
                           "payment_id": pid, "signature": _hmac(self.secret, f"{oid}|{pid}".encode())})

    def verify_checkout(self, order_id: str, payment_id: str, signature: str) -> bool:
        return hmac.compare_digest(_hmac(self.secret, f"{order_id}|{payment_id}".encode()), signature or "")

    def verify_webhook(self, body: bytes, signature: str) -> bool:
        return False


def get_provider():
    s = get_settings()
    if s.payment_provider == "razorpay":
        return RazorpayProvider(s.razorpay_key_id, s.razorpay_key_secret, s.razorpay_webhook_secret)
    if s.payment_provider == "dev":
        if s.env == "production":
            raise PaymentError("The dev payment simulator cannot run in production")
        return DevProvider(s.session_secret)
    raise PaymentError("Payments are not configured (VEL_PAYMENT_PROVIDER)")


# ------------------------------------------------------------------------------ service
def now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def active_subscription(db: Session, user: User, feature: str) -> Subscription | None:
    subs = (db.query(Subscription).join(Plan, Plan.id == Subscription.plan_id)
            .filter(Subscription.user_id == user.id).order_by(Subscription.ends_at.desc()).all())
    return next((s for s in subs if _aware(s.ends_at) > now() and feature in (db.get(Plan, s.plan_id).features or [])), None)


def has_feature(db: Session, user: User, feature: str) -> bool:
    """Staff always have access; students need an active subscription that includes the feature."""
    return user.role != "student" or active_subscription(db, user, feature) is not None


def start_checkout(db: Session, user: User, plan: Plan, provider) -> tuple[Payment, Order]:
    if not plan.active:
        raise PaymentError("This plan is not available")
    order = provider.create_order(plan.price_paise, plan.currency, receipt=f"u{user.id[:8]}-{plan.code}")
    pay = Payment(institution_id=user.institution_id, user_id=user.id, plan_id=plan.id, amount_paise=plan.price_paise,
                  currency=plan.currency, provider=provider.name, provider_order_id=order.order_id)
    db.add(pay)
    db.flush()
    return pay, order


def complete_payment(db: Session, order_id: str, payment_id: str) -> Subscription:
    """Mark a verified payment paid and grant/extend the subscription. Safe to call more than once."""
    pay = db.query(Payment).filter_by(provider_order_id=order_id).with_for_update().one_or_none()
    if not pay:
        raise PaymentError("Unknown order")
    if pay.status == "paid":
        return db.query(Subscription).filter_by(payment_id=pay.id).one()
    plan = db.get(Plan, pay.plan_id)
    current = (db.query(Subscription).filter(Subscription.user_id == pay.user_id)
               .order_by(Subscription.ends_at.desc()).first())
    start = max(now(), _aware(current.ends_at)) if current else now()
    pay.status, pay.provider_payment_id = "paid", payment_id
    sub = Subscription(institution_id=pay.institution_id, user_id=pay.user_id, plan_id=plan.id, payment_id=pay.id,
                       starts_at=start, ends_at=start + timedelta(days=plan.period_days))
    db.add(sub)
    db.flush()
    return sub


DEFAULT_PLANS = [
    dict(code="LIB-MONTH", name="Library + AI librarian (1 month)", price_paise=4900, period_days=30, features=["librarian"]),
    dict(code="LIB-YEAR", name="Library + AI librarian (1 year)", price_paise=39900, period_days=365, features=["librarian"]),
]


def ensure_default_plans(db: Session) -> None:
    if not db.query(Plan).first():
        db.add_all([Plan(**p) for p in DEFAULT_PLANS])
