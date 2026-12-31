import os
import time
import asyncio
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, available_timezones
from typing import Optional, List, Dict, Any, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import FileResponse
from starlette.requests import Request
from sqlalchemy.orm import Session
from pydantic import BaseModel

from app.core.config import settings
from app.core.database import get_db, SessionLocal
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, Warehouse, NotificationRule, NotificationRecipient,
    EmailDispatchJob, EmailDispatchRecipient
)
from app.services.email_service import (
    is_smtp_configured,
    is_resend_api_capable,
    fetch_resend_email_status,
    map_resend_event,
    send_email,
    ResendRestrictedKeyError,
)
from app.services.email_report_builder import (
    build_rule_email_content, dispatch_notification_job
)

router = APIRouter(prefix="/email-center", tags=["SMTP & Email Notification Center"])
_resend_status_read_restricted = False

FEATURED_TIMEZONES: List[tuple] = [
    ("Africa/Luanda", "West Africa Time — Luanda (WAT)"),
    ("Asia/Kolkata", "India Standard Time — Kolkata / Mumbai (IST)"),
    ("UTC", "Coordinated Universal Time (UTC)"),
    ("Europe/Lisbon", "Western European Time — Lisbon (WET/WEST)"),
    ("Europe/London", "Greenwich Mean Time — London (GMT/BST)"),
    ("Europe/Paris", "Central European Time — Paris (CET/CEST)"),
    ("Africa/Johannesburg", "South Africa Standard Time — Johannesburg (SAST)"),
    ("Asia/Dubai", "Gulf Standard Time — Dubai (GST)"),
    ("Asia/Singapore", "Singapore Standard Time (SGT)"),
    ("Asia/Tokyo", "Japan Standard Time — Tokyo (JST)"),
    ("America/New_York", "Eastern Time — New York (EST/EDT)"),
    ("America/Chicago", "Central Time — Chicago (CST/CDT)"),
    ("America/Los_Angeles", "Pacific Time — Los Angeles (PST/PDT)"),
    ("America/Sao_Paulo", "Brasilia Time — Sao Paulo (BRT)"),
    ("Australia/Sydney", "Australian Eastern Time — Sydney (AEST/AEDT)"),
]


def _format_tz_entry(tz_id: str, friendly: Optional[str] = None) -> Dict[str, Any]:
    now_tz = datetime.now(ZoneInfo(tz_id))
    offset = now_tz.utcoffset()
    total_mins = int(offset.total_seconds() // 60) if offset is not None else 0
    sign = "+" if total_mins >= 0 else "-"
    abs_m = abs(total_mins)
    hh, mm = divmod(abs_m, 60)
    utc_str = f"UTC{sign}{hh:02d}:{mm:02d}"
    abbr = now_tz.strftime("%Z")
    label = f"({utc_str}) {friendly}" if friendly else f"({utc_str}) {tz_id.replace('_', ' ')} ({abbr})"
    return {"value": tz_id, "label": label, "offset_minutes": total_mins}


def get_standard_timezones() -> List[Dict[str, Any]]:
    result: List[Dict[str, Any]] = []
    featured_ids = set()
    for tz_id, friendly in FEATURED_TIMEZONES:
        try:
            result.append(_format_tz_entry(tz_id, friendly))
            featured_ids.add(tz_id)
        except Exception:
            pass

    all_zones = sorted(
        z for z in available_timezones()
        if "/" in z and not z.startswith(("Etc/", "SystemV/", "posix/", "right/")) and z not in featured_ids
    )
    dynamic_entries: List[Dict[str, Any]] = []
    for tz_id in all_zones:
        try:
            dynamic_entries.append(_format_tz_entry(tz_id))
        except Exception:
            pass
    dynamic_entries.sort(key=lambda x: (x["offset_minutes"], x["value"]))
    result.extend(dynamic_entries)
    return [{"value": r["value"], "label": r["label"]} for r in result]


TEMPLATE_PARAMETERS: List[Dict[str, str]] = [
    {
        "token": "{{date}}",
        "description": "Current date in the rule's configured timezone (YYYY-MM-DD).",
        "example": "2026-12-28",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{time}}",
        "description": "Current dispatch time with timezone abbreviation.",
        "example": "04:05 IST",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{period}}",
        "description": "Current inventory/billing month (YYYY-MM).",
        "example": "2026-12",
        "applies_to": "Monthly Reports",
    },
    {
        "token": "{{warehouse_name}}",
        "description": "Selected warehouse scope name, or 'All Warehouses (Consolidated)'.",
        "example": "Palanca Warehouse",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{rule_name}}",
        "description": "Display title of the report or operational alert rule.",
        "example": "Daily Book Stock Summary",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{sender_name}}",
        "description": "Configured Sender Display Name for this rule.",
        "example": "Amaldina WMS Reports",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{company_name}}",
        "description": "Organization legal name.",
        "example": "Amaldina Comércio Geral, Lda",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{portal_url}}",
        "description": "Direct URL link to the WMS web portal.",
        "example": "https://inventory.amaldina.com",
        "applies_to": "All Reports & Alerts",
    },
    {
        "token": "{{cycle_code}}",
        "description": "Monthly Physical Inventory cycle identifier.",
        "example": "INV-PALANCA-26122026-01",
        "applies_to": "Inventory Cycle Alerts & Reports",
    },
    {
        "token": "{{status}}",
        "description": "Current status of the inventory cycle, arrival, or transfer.",
        "example": "ACTIVE / COMPLETED / APPROVED",
        "applies_to": "Operational Alerts",
    },
    {
        "token": "{{reference}}",
        "description": "Document / Request / Transfer / GRN tracking number.",
        "example": "TR-2026-0001",
        "applies_to": "Arrivals, Transfers & Sales Alerts",
    },
    {
        "token": "{{user_name}}",
        "description": "Full name of the user who triggered the action (or 'System Scheduler').",
        "example": "Viren Joshi",
        "applies_to": "Operational Alerts",
    },
    {
        "token": "{{username}}",
        "description": "Username of the user who triggered the action.",
        "example": "superadmin",
        "applies_to": "Operational Alerts",
    },
]


class RuleUpdatePayload(BaseModel):
    is_enabled: Optional[bool] = None
    sender_email: Optional[str] = None
    sender_name: Optional[str] = None
    warehouse_scope: Optional[str] = None
    schedule_frequency: Optional[str] = None
    schedule_time: Optional[str] = None
    schedule_day: Optional[int] = None
    interval_hours: Optional[int] = None
    timezone: Optional[str] = None
    subject_template: Optional[str] = None
    body_intro_template: Optional[str] = None
    signature_html: Optional[str] = None
    attach_excel: Optional[bool] = None
    auto_include_supervisor: Optional[bool] = None


class AddRecipientPayload(BaseModel):
    user_id: Optional[int] = None
    user_ids: Optional[List[int]] = None
    email: Optional[str] = None
    display_name: Optional[str] = None


class SendTestPayload(BaseModel):
    test_email: str


def _ensure_super_admin(user: User):
    if user.role.code != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only Super Admin can access SMTP & Email Configuration.")


def _resolve_rule_recipients(db: Session, rule: NotificationRule) -> List[tuple]:
    recips = [
        (r.email.strip(), r.display_name or r.email.strip())
        for r in rule.recipients
        if r.is_active and r.email and r.email.strip()
    ]
    seen = {e.lower() for e, _ in recips}
    if rule.auto_include_supervisor:
        sup_q = db.query(User).filter(
            User.is_active == True,
            User.email.isnot(None),
            User.role.has(code="SUPERVISOR"),
        )
        if rule.warehouse_scope and rule.warehouse_scope != "ALL":
            wh_ids = [int(x.strip()) for x in rule.warehouse_scope.split(",") if x.strip().isdigit()]
            if wh_ids:
                sup_q = sup_q.filter(User.warehouse_id.in_(wh_ids))
        for u in sup_q.all():
            em = (u.email or "").strip()
            if em and em.lower() not in seen:
                seen.add(em.lower())
                recips.append((em, u.full_name))
    return recips


@router.get("/overview")
def get_email_center_overview(
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "VIEW")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)

    rules = db.query(NotificationRule).order_by(NotificationRule.rule_type.desc(), NotificationRule.id.asc()).all()
    users = db.query(User).filter(User.is_active == True).order_by(User.full_name.asc()).all()
    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()

    return {
        "smtp": {
            "configured": is_smtp_configured(),
            "resend_api_capable": is_resend_api_capable(),
            "host": settings.SMTP_HOST or "",
            "port": settings.SMTP_PORT,
            "user": settings.SMTP_USER or "",
            "password_masked": "••••••••••••" if settings.SMTP_PASSWORD else "",
            "from_email": settings.SMTP_FROM_EMAIL or "",
            "from_name": settings.SMTP_FROM_NAME or "",
            "use_tls": settings.SMTP_USE_TLS,
            "use_ssl": settings.SMTP_USE_SSL,
        },
        "rules": [
            {
                "id": r.id,
                "rule_code": r.rule_code,
                "rule_name": r.rule_name,
                "rule_type": r.rule_type,
                "is_enabled": r.is_enabled,
                "sender_email": r.sender_email,
                "sender_name": r.sender_name,
                "warehouse_scope": r.warehouse_scope,
                "schedule_frequency": r.schedule_frequency,
                "schedule_time": r.schedule_time,
                "schedule_day": r.schedule_day,
                "interval_hours": r.interval_hours,
                "timezone": r.timezone,
                "subject_template": r.subject_template,
                "body_intro_template": r.body_intro_template or "",
                "signature_html": r.signature_html or "",
                "attach_excel": r.attach_excel,
                "auto_include_supervisor": r.auto_include_supervisor,
                "last_run_slot": r.last_run_slot,
                "recipients": [
                    {
                        "id": rec.id,
                        "user_id": rec.user_id,
                        "email": rec.email,
                        "display_name": rec.display_name or rec.email,
                        "is_active": rec.is_active,
                    }
                    for rec in r.recipients
                ],
            }
            for r in rules
        ],
        "available_users": [
            {
                "id": u.id,
                "username": u.username,
                "full_name": u.full_name,
                "email": u.email or "",
                "role_name": u.role.name if u.role else "",
                "warehouse_name": u.warehouse.name if u.warehouse else "All / HQ",
            }
            for u in users
            if u.email
        ],
        "warehouses": [{"id": w.id, "code": w.code, "name": w.name} for w in warehouses],
        "timezones": get_standard_timezones(),
        "template_parameters": TEMPLATE_PARAMETERS,
    }


@router.put("/rules/{rule_id}")
def update_notification_rule(
    rule_id: int,
    payload: RuleUpdatePayload,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "MANAGE_RULES")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rule = db.query(NotificationRule).filter(NotificationRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")

    if payload.timezone is not None:
        try:
            ZoneInfo(payload.timezone)
        except Exception:
            raise HTTPException(status_code=400, detail=f"Invalid timezone: {payload.timezone}")
        rule.timezone = payload.timezone

    for field in (
        "is_enabled", "sender_email", "sender_name", "warehouse_scope",
        "schedule_frequency", "schedule_time", "schedule_day", "interval_hours",
        "subject_template", "body_intro_template", "signature_html", "attach_excel", "auto_include_supervisor"
    ):
        val = getattr(payload, field)
        if val is not None:
            setattr(rule, field, val)

    db.commit()
    return {"status": "success", "message": f"Updated '{rule.rule_name}' settings."}


@router.post("/rules/{rule_id}/recipients")
def add_rule_recipient(
    rule_id: int,
    payload: AddRecipientPayload,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "MANAGE_RULES")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rule = db.query(NotificationRule).filter(NotificationRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")

    # Batch user_ids support (multi-select WMS Users)
    if payload.user_ids:
        added = 0
        users_to_add = db.query(User).filter(User.id.in_(payload.user_ids), User.is_active == True).all()
        for u in users_to_add:
            em = (u.email or "").strip()
            if not em or "@" not in em:
                continue
            existing = db.query(NotificationRecipient).filter(
                NotificationRecipient.rule_id == rule_id,
                NotificationRecipient.email.ilike(em),
            ).first()
            if existing:
                existing.is_active = True
                if not existing.user_id:
                    existing.user_id = u.id
            else:
                db.add(NotificationRecipient(
                    rule_id=rule_id,
                    user_id=u.id,
                    email=em,
                    display_name=u.full_name or em,
                    is_active=True,
                ))
            added += 1
        db.commit()
        return {"status": "success", "added": added, "message": f"Added {added} user(s) to recipients."}

    email_clean = (payload.email or "").strip()
    if not email_clean or "@" not in email_clean:
        if payload.user_id:
            u = db.query(User).filter(User.id == payload.user_id).first()
            if u and u.email:
                email_clean = u.email.strip()
        if not email_clean or "@" not in email_clean:
            raise HTTPException(status_code=400, detail="Valid email address is required.")

    existing = db.query(NotificationRecipient).filter(
        NotificationRecipient.rule_id == rule_id,
        NotificationRecipient.email.ilike(email_clean),
    ).first()
    if existing:
        existing.is_active = True
        db.commit()
        return {"status": "success", "id": existing.id, "message": f"{email_clean} re-enabled."}

    rec = NotificationRecipient(
        rule_id=rule_id,
        user_id=payload.user_id,
        email=email_clean,
        display_name=(payload.display_name or email_clean).strip(),
        is_active=True,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"status": "success", "id": rec.id, "message": f"Added {email_clean}."}


@router.delete("/recipients/{recipient_id}")
def remove_rule_recipient(
    recipient_id: int,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "MANAGE_RULES")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rec = db.query(NotificationRecipient).filter(NotificationRecipient.id == recipient_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Recipient not found")
    email = rec.email
    db.delete(rec)
    db.commit()
    return {"status": "success", "message": f"Removed {email}."}


@router.post("/rules/{rule_id}/preview")
def preview_rule_draft(
    rule_id: int,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "VIEW")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rule = db.query(NotificationRule).filter(NotificationRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")

    content = build_rule_email_content(db, rule)
    return {
        "rule_code": rule.rule_code,
        "rule_name": rule.rule_name,
        "from_email": rule.sender_email,
        "from_name": rule.sender_name,
        "subject": content["subject"],
        "html_body": content["html_body"],
        "attachment_filename": content["attachment_filename"],
    }


@router.post("/rules/{rule_id}/send-test")
def send_rule_test_draft(
    rule_id: int,
    payload: SendTestPayload,
    request: Request,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "SEND_TEST")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rule = db.query(NotificationRule).filter(NotificationRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")

    target = (payload.test_email or "").strip()
    if not target or "@" not in target:
        raise HTTPException(status_code=400, detail="Valid test email is required.")

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    job = dispatch_notification_job(
        db=db,
        rule=rule,
        recipients=[(target, current_user.full_name)],
        trigger_mode="TEST_DRAFT",
        triggered_by_user=current_user,
        request_id=req_id,
    )
    return {
        "status": "success" if job.sent_count > 0 else "failed",
        "job_id": job.id,
        "sent_count": job.sent_count,
        "failed_count": job.failed_count,
        "message": f"Test draft dispatched to {target} ({job.sent_count} sent, {job.failed_count} failed).",
    }


@router.post("/smtp-test")
def test_smtp_connectivity(
    payload: SendTestPayload,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "SEND_TEST")),
):
    _ensure_super_admin(current_user)
    target = (payload.test_email or "").strip()
    if not target or "@" not in target:
        raise HTTPException(status_code=400, detail="Valid test email address is required.")

    try:
        send_email(
            to_email=target,
            subject="Amaldina • Alisons IMS — SMTP Connectivity Test",
            html_body=(
                f"<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'></head>"
                f"<body style='font-family:sans-serif;padding:20px;background:#f8fafc;'>"
                f"<div style='max-width:520px;margin:0 auto;padding:20px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;'>"
                f"<h2 style='color:#1e3a8a;margin-top:0;'>Amaldina • Alisons IMS SMTP Test</h2>"
                f"<p>This confirms your mail transport (<strong>{settings.SMTP_HOST}:{settings.SMTP_PORT}</strong>) "
                f"is connected and authorized to send from <code>{settings.SMTP_FROM_EMAIL or settings.SMTP_USER}</code>.</p>"
                f"<p style='font-size:12px;color:#64748b;'>Triggered by: {current_user.full_name} ({current_user.username})</p>"
                f"</div></body></html>"
            ),
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"SMTP send failed: {exc}")
    return {"status": "success", "message": f"SMTP test email sent successfully to {target}."}


@router.post("/rules/{rule_id}/run-now")
def run_rule_now(
    rule_id: int,
    request: Request,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "SEND_TEST")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    rule = db.query(NotificationRule).filter(NotificationRule.id == rule_id).first()
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")

    recips = _resolve_rule_recipients(db, rule)
    if not recips:
        raise HTTPException(status_code=400, detail="No active recipients configured for this rule.")

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    job = dispatch_notification_job(
        db=db,
        rule=rule,
        recipients=recips,
        trigger_mode="MANUAL",
        triggered_by_user=current_user,
        request_id=req_id,
    )
    return {
        "status": "success",
        "job_id": job.id,
        "sent_count": job.sent_count,
        "failed_count": job.failed_count,
        "message": f"Sent to {job.sent_count}/{job.total_recipients} recipients.",
    }


@router.get("/jobs")
def list_email_dispatch_jobs(
    limit: int = Query(50, le=200),
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "VIEW_LOGS")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    jobs = db.query(EmailDispatchJob).order_by(EmailDispatchJob.created_at.desc()).limit(limit).all()

    return [
        {
            "id": j.id,
            "rule_code": j.rule_code,
            "job_title": j.job_title,
            "triggered_by_name": j.triggered_by_name,
            "trigger_mode": j.trigger_mode,
            "sender_email": j.sender_email,
            "sender_name": j.sender_name,
            "subject": j.subject,
            "rendered_html": j.rendered_html,
            "has_attachment": bool(j.attachment_path and os.path.exists(j.attachment_path)),
            "attachment_filename": j.attachment_filename,
            "total_recipients": j.total_recipients,
            "sent_count": j.sent_count,
            "failed_count": j.failed_count,
            "delivered_count": sum(1 for r in j.recipients if getattr(r, "delivery_status", None) == "DELIVERED"),
            "bounced_count": sum(
                1 for r in j.recipients
                if r.status == "FAILED" or getattr(r, "delivery_status", None) in ("BOUNCED", "FAILED", "COMPLAINED")
            ),
            "queued_count": sum(
                1 for r in j.recipients
                if r.status == "SENT" and getattr(r, "delivery_status", None) not in ("DELIVERED", "BOUNCED", "FAILED", "COMPLAINED")
            ),
            "sync_restricted": _resend_status_read_restricted,
            "can_sync_delivery": is_resend_api_capable() and any(getattr(r, "provider_message_id", None) for r in j.recipients),
            "request_id": j.request_id,
            "created_at": j.created_at.strftime("%Y-%m-%d %H:%M:%S UTC") if j.created_at else "",
            "recipients": [
                {
                    "id": r.id,
                    "recipient_email": r.recipient_email,
                    "recipient_name": r.recipient_name or r.recipient_email,
                    "status": r.status,
                    "delivery_status": getattr(r, "delivery_status", None) or ("FAILED" if r.status == "FAILED" else "QUEUED_AT_RELAY"),
                    "delivery_detail": getattr(r, "delivery_detail", None) or "",
                    "provider_message_id": getattr(r, "provider_message_id", None) or "",
                    "relay_response": getattr(r, "relay_response", None) or "",
                    "delivery_updated_at": r.delivery_updated_at.strftime("%Y-%m-%d %H:%M:%S UTC") if getattr(r, "delivery_updated_at", None) else "",
                    "error_message": r.error_message or "",
                    "sent_at": r.sent_at.strftime("%Y-%m-%d %H:%M:%S UTC") if r.sent_at else "",
                }
                for r in j.recipients
            ],
        }
        for j in jobs
    ]


def _sync_job_recipients_status(
    db: Session,
    job: EmailDispatchJob,
    throttle_seconds: float = 0.55,
    pending_only: bool = False,
) -> Tuple[int, List[str], bool]:
    global _resend_status_read_restricted
    updated = 0
    errors: List[str] = []
    restricted = False
    now_utc = datetime.now(timezone.utc)
    checked = 0
    for rec in job.recipients:
        pid = getattr(rec, "provider_message_id", None)
        if not pid:
            continue
        cur_ds = getattr(rec, "delivery_status", None) or "QUEUED_AT_RELAY"
        if pending_only and cur_ds not in ("QUEUED_AT_RELAY", "DELAYED"):
            continue
        if checked > 0 and throttle_seconds > 0:
            time.sleep(throttle_seconds)
        checked += 1
        try:
            st = fetch_resend_email_status(pid)
            _resend_status_read_restricted = False
            rec.delivery_status = st["delivery_status"]
            rec.delivery_detail = st["delivery_detail"]
            rec.delivery_updated_at = now_utc
            if st["delivery_status"] in ("BOUNCED", "FAILED", "COMPLAINED") and not rec.error_message:
                rec.error_message = st["delivery_detail"]
            updated += 1
        except ResendRestrictedKeyError as r_exc:
            _resend_status_read_restricted = True
            restricted = True
            errors = [str(r_exc)]
            break
        except Exception as exc:
            errors.append(f"{rec.recipient_email}: {exc}")

    job.failed_count = sum(
        1 for r in job.recipients
        if r.status == "FAILED" or (getattr(r, "delivery_status", None) in ("BOUNCED", "FAILED", "COMPLAINED"))
    )
    job.sent_count = max(0, len(job.recipients) - job.failed_count)
    return updated, errors, restricted


@router.post("/jobs/{job_id}/sync-status")
def sync_job_delivery_status(
    job_id: int,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "VIEW_LOGS")),
    db: Session = Depends(get_db),
):
    """Queries Resend API for real downstream MX delivery / bounce status of each recipient in this job."""
    _ensure_super_admin(current_user)
    job = db.query(EmailDispatchJob).filter(EmailDispatchJob.id == job_id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Dispatch job not found")
    if not is_resend_api_capable():
        raise HTTPException(
            status_code=400,
            detail="Live delivery status sync is available when using Resend transport (smtp.resend.com + API key).",
        )

    updated, errors, restricted = _sync_job_recipients_status(db, job, throttle_seconds=0.55, pending_only=False)
    db.commit()

    return {
        "status": "restricted" if restricted else "success",
        "restricted": restricted,
        "job_id": job.id,
        "updated": updated,
        "errors": errors,
        "message": (
            errors[0]
            if restricted and errors
            else f"Synced live delivery status for {updated} recipient(s)."
        ),
    }


@router.post("/webhooks/resend")
async def resend_webhook_listener(
    request: Request,
    db: Session = Depends(get_db),
):
    """Receives Resend delivery/bounce events and updates matching EmailDispatchRecipient rows."""
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON payload")

    ev_type = body.get("type")
    ev_data = body.get("data") if isinstance(body.get("data"), dict) else {}
    email_id = str(ev_data.get("email_id") or "").strip()
    if not email_id:
        return {"status": "ignored", "reason": "No email_id in webhook payload"}

    recip = db.query(EmailDispatchRecipient).filter(
        EmailDispatchRecipient.provider_message_id == email_id
    ).first()
    if not recip:
        return {"status": "ignored", "reason": "Unknown provider_message_id"}

    d_status, d_detail = map_resend_event(ev_type, ev_data)
    recip.delivery_status = d_status
    recip.delivery_detail = d_detail
    recip.delivery_updated_at = datetime.now(timezone.utc)
    if d_status in ("BOUNCED", "FAILED", "COMPLAINED"):
        recip.error_message = d_detail

    job = recip.job
    if job:
        job.failed_count = sum(
            1 for r in job.recipients
            if r.status == "FAILED" or (getattr(r, "delivery_status", None) in ("BOUNCED", "FAILED", "COMPLAINED"))
        )
        job.sent_count = max(0, len(job.recipients) - job.failed_count)

    db.commit()
    return {"status": "ok", "recipient_id": recip.id, "delivery_status": d_status}


@router.get("/jobs/{job_id}/attachment")
def download_job_attachment(
    job_id: int,
    current_user: User = Depends(require_permission("EMAIL_CONFIG", "VIEW_LOGS")),
    db: Session = Depends(get_db),
):
    _ensure_super_admin(current_user)
    job = db.query(EmailDispatchJob).filter(EmailDispatchJob.id == job_id).first()
    if not job or not job.attachment_path or not os.path.exists(job.attachment_path):
        raise HTTPException(status_code=404, detail="Archived attachment not found for this job.")

    return FileResponse(
        path=job.attachment_path,
        filename=job.attachment_filename or f"report_job_{job.id}.xlsx",
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


def _parse_schedule_time(raw_time: Optional[str]) -> Tuple[int, int]:
    """Parses 'HH:MM' or 'H:MM' safely into (hour, minute)."""
    txt = (raw_time or "08:00").strip()
    parts = txt.split(":")
    try:
        hh = max(0, min(23, int(parts[0])))
        mm = max(0, min(59, int(parts[1]) if len(parts) > 1 else 0))
        return hh, mm
    except Exception:
        return 8, 0


def _is_rule_due(
    rule: NotificationRule,
    now_local: datetime,
    grace_minutes: int = 15,
) -> Optional[str]:
    """
    Checks if a rule is within [scheduled_time, scheduled_time + grace_minutes) in its local timezone.
    Using a grace window prevents missed schedules when ticks take >5s or the service restarts briefly.
    """
    hh, mm = _parse_schedule_time(rule.schedule_time)
    canon_hhmm = f"{hh:02d}:{mm:02d}"
    grace_secs = max(60, grace_minutes * 60)

    def _within_window(candidate_dt: datetime) -> bool:
        delta = (now_local - candidate_dt).total_seconds()
        return 0 <= delta < grace_secs

    if rule.schedule_frequency == "DAILY":
        today_dt = now_local.replace(hour=hh, minute=mm, second=0, microsecond=0)
        yest_dt = today_dt - timedelta(days=1)
        for cand in (today_dt, yest_dt):
            if _within_window(cand):
                return f"{cand.strftime('%Y-%m-%d')}@{canon_hhmm}"

    elif rule.schedule_frequency == "WEEKLY":
        target_wd = int(rule.schedule_day if rule.schedule_day is not None else 0)
        today_dt = now_local.replace(hour=hh, minute=mm, second=0, microsecond=0)
        for offset in (0, 1):
            cand = today_dt - timedelta(days=offset)
            if cand.weekday() == target_wd and _within_window(cand):
                return f"{cand.strftime('%Y-W%W')}@{canon_hhmm}"

    elif rule.schedule_frequency == "MONTHLY":
        target_day = max(1, min(28, int(rule.schedule_day if rule.schedule_day is not None else 1)))
        today_dt = now_local.replace(hour=hh, minute=mm, second=0, microsecond=0)
        for offset in (0, 1):
            cand = today_dt - timedelta(days=offset)
            if cand.day == target_day and _within_window(cand):
                return f"{cand.strftime('%Y-%m')}@{canon_hhmm}"

    elif rule.schedule_frequency == "INTERVAL_HOURS":
        hrs = max(1, int(rule.interval_hours or 24))
        cur_hour_dt = now_local.replace(minute=0, second=0, microsecond=0)
        if (cur_hour_dt.hour % hrs == 0) and _within_window(cur_hour_dt):
            return cur_hour_dt.strftime("%Y-%m-%dT%H:00")

    return None


def run_email_scheduler_tick():
    """Checks all enabled SCHEDULED_REPORT rules and dispatches due jobs idempotently in isolated per-rule sessions."""
    if not is_smtp_configured():
        return
    list_db: Session = SessionLocal()
    try:
        rule_ids = [
            row[0]
            for row in list_db.query(NotificationRule.id).filter(
                NotificationRule.rule_type == "SCHEDULED_REPORT",
                NotificationRule.is_enabled == True,
            ).all()
        ]
    except Exception as exc:
        print(f"[Email Scheduler Notice] {exc}")
        return
    finally:
        list_db.close()

    for r_id in rule_ids:
        rule_db: Session = SessionLocal()
        rule_code_label = f"id={r_id}"
        try:
            rule = rule_db.query(NotificationRule).filter(NotificationRule.id == r_id).first()
            if not rule or not rule.is_enabled:
                continue
            rule_code_label = rule.rule_code or rule_code_label
            try:
                tz = ZoneInfo(rule.timezone or "Africa/Luanda")
            except Exception:
                tz = ZoneInfo("UTC")
            now_local = datetime.now(tz)
            slot = _is_rule_due(rule, now_local)
            if not slot or rule.last_run_slot == slot:
                continue
            recips = _resolve_rule_recipients(rule_db, rule)
            if not recips:
                continue

            job = dispatch_notification_job(
                db=rule_db,
                rule=rule,
                recipients=recips,
                trigger_mode="SCHEDULER",
            )
            if job.sent_count > 0:
                rule.last_run_slot = slot
                rule_db.commit()
            else:
                # Allow at most 1 retry within the same grace window if every recipient failed
                cutoff = datetime.now(timezone.utc) - timedelta(minutes=15)
                recent_failures = rule_db.query(EmailDispatchJob).filter(
                    EmailDispatchJob.rule_code == rule.rule_code,
                    EmailDispatchJob.trigger_mode == "SCHEDULER",
                    EmailDispatchJob.created_at >= cutoff,
                ).count()
                if recent_failures >= 2:
                    rule.last_run_slot = slot
                    rule_db.commit()
        except Exception as rule_exc:
            rule_db.rollback()
            print(f"[Email Scheduler Rule Error] {rule_code_label}: {rule_exc}")
        finally:
            rule_db.close()


def sync_recent_pending_deliveries():
    """Automatically refreshes recent QUEUED_AT_RELAY / DELAYED Resend dispatches so bounces appear without webhooks."""
    if not is_resend_api_capable() or _resend_status_read_restricted:
        return
    db: Session = SessionLocal()
    try:
        now_utc = datetime.now(timezone.utc)
        min_age = now_utc - timedelta(seconds=20)
        max_age = now_utc - timedelta(hours=2)
        pending_job_ids = [
            row[0]
            for row in (
                db.query(EmailDispatchRecipient.job_id)
                .join(EmailDispatchJob, EmailDispatchRecipient.job_id == EmailDispatchJob.id)
                .filter(
                    EmailDispatchRecipient.provider_message_id.isnot(None),
                    EmailDispatchRecipient.delivery_status.in_(["QUEUED_AT_RELAY", "DELAYED"]),
                    EmailDispatchJob.created_at <= min_age,
                    EmailDispatchJob.created_at >= max_age,
                )
                .distinct()
                .limit(3)
                .all()
            )
        ]
        for jid in pending_job_ids:
            if _resend_status_read_restricted:
                break
            job = db.query(EmailDispatchJob).filter(EmailDispatchJob.id == jid).first()
            if job:
                _sync_job_recipients_status(db, job, throttle_seconds=0.55, pending_only=True)
                db.commit()
    except Exception as exc:
        db.rollback()
        print(f"[Email Delivery Sync Notice] {exc}")
    finally:
        db.close()


async def email_scheduler_loop():
    await asyncio.sleep(10)
    while True:
        try:
            await asyncio.to_thread(run_email_scheduler_tick)
            await asyncio.to_thread(sync_recent_pending_deliveries)
        except Exception as exc:
            print(f"[Email Scheduler Loop Error] {exc}")
        await asyncio.sleep(20)
