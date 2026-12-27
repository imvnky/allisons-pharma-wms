import os
import asyncio
from datetime import datetime
from zoneinfo import ZoneInfo
from typing import Optional, List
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
from app.services.email_service import is_smtp_configured
from app.services.email_report_builder import (
    build_rule_email_content, dispatch_notification_job
)

router = APIRouter(prefix="/email-center", tags=["SMTP & Email Notification Center"])

COMMON_TIMEZONES = [
    "Africa/Luanda",
    "UTC",
    "Europe/Lisbon",
    "Europe/London",
    "Europe/Paris",
    "Asia/Kolkata",
    "America/New_York",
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
    attach_excel: Optional[bool] = None
    auto_include_supervisor: Optional[bool] = None


class AddRecipientPayload(BaseModel):
    user_id: Optional[int] = None
    email: str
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
            try:
                sup_q = sup_q.filter(User.warehouse_id == int(rule.warehouse_scope))
            except ValueError:
                pass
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
        "timezones": COMMON_TIMEZONES,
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
        "subject_template", "body_intro_template", "attach_excel", "auto_include_supervisor"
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

    email_clean = (payload.email or "").strip()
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
            "request_id": j.request_id,
            "created_at": j.created_at.strftime("%Y-%m-%d %H:%M:%S") if j.created_at else "",
            "recipients": [
                {
                    "id": r.id,
                    "recipient_email": r.recipient_email,
                    "recipient_name": r.recipient_name or r.recipient_email,
                    "status": r.status,
                    "error_message": r.error_message or "",
                    "sent_at": r.sent_at.strftime("%Y-%m-%d %H:%M:%S") if r.sent_at else "",
                }
                for r in j.recipients
            ],
        }
        for j in jobs
    ]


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


def _is_rule_due(rule: NotificationRule, now_local: datetime) -> Optional[str]:
    hhmm = now_local.strftime("%H:%M")
    if rule.schedule_frequency == "DAILY":
        if hhmm == rule.schedule_time:
            return f"{now_local.strftime('%Y-%m-%d')}@{rule.schedule_time}"
    elif rule.schedule_frequency == "WEEKLY":
        target_wd = rule.schedule_day if rule.schedule_day is not None else 0
        if now_local.weekday() == target_wd and hhmm == rule.schedule_time:
            return f"{now_local.strftime('%Y-W%W')}@{rule.schedule_time}"
    elif rule.schedule_frequency == "MONTHLY":
        target_day = rule.schedule_day if rule.schedule_day is not None else 1
        if now_local.day == target_day and hhmm == rule.schedule_time:
            return f"{now_local.strftime('%Y-%m')}@{rule.schedule_time}"
    elif rule.schedule_frequency == "INTERVAL_HOURS":
        hrs = max(1, int(rule.interval_hours or 24))
        if now_local.minute == 0 and (now_local.hour % hrs == 0):
            return now_local.strftime("%Y-%m-%dT%H:00")
    return None


def run_email_scheduler_tick():
    """Checks all enabled SCHEDULED_REPORT rules and dispatches due jobs idempotently."""
    if not is_smtp_configured():
        return
    db: Session = SessionLocal()
    try:
        rules = db.query(NotificationRule).filter(
            NotificationRule.rule_type == "SCHEDULED_REPORT",
            NotificationRule.is_enabled == True,
        ).all()
        for rule in rules:
            try:
                tz = ZoneInfo(rule.timezone or "Africa/Luanda")
            except Exception:
                tz = ZoneInfo("UTC")
            now_local = datetime.now(tz)
            slot = _is_rule_due(rule, now_local)
            if not slot or rule.last_run_slot == slot:
                continue
            recips = _resolve_rule_recipients(db, rule)
            if not recips:
                continue
            rule.last_run_slot = slot
            db.commit()
            dispatch_notification_job(
                db=db,
                rule=rule,
                recipients=recips,
                trigger_mode="SCHEDULER",
            )
    except Exception as exc:
        print(f"[Email Scheduler Notice] {exc}")
    finally:
        db.close()


async def email_scheduler_loop():
    await asyncio.sleep(10)
    while True:
        try:
            await asyncio.to_thread(run_email_scheduler_tick)
        except Exception as exc:
            print(f"[Email Scheduler Loop Error] {exc}")
        await asyncio.sleep(55)
