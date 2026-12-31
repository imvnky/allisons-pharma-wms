from datetime import datetime
from types import SimpleNamespace
from zoneinfo import ZoneInfo

from app.api.v1 import email_center
from app.db.init_db import ensure_feature_tiles
from app.models.entities import (
    EmailDispatchJob,
    EmailDispatchRecipient,
    NotificationRecipient,
    NotificationRule,
    User,
)
from app.services import email_report_builder, email_service
from tests.conftest import TestingSessionLocal, make_auth_headers


def test_scheduler_due_grace_window_and_padding():
    tz = ZoneInfo("Africa/Luanda")

    daily_rule = SimpleNamespace(
        schedule_frequency="DAILY",
        schedule_time="9:00",  # unpadded edge case
        schedule_day=None,
        interval_hours=24,
    )
    assert email_center._is_rule_due(daily_rule, datetime(2026, 12, 31, 8, 59, tzinfo=tz)) is None
    assert email_center._is_rule_due(daily_rule, datetime(2026, 12, 31, 9, 0, tzinfo=tz)) == "2026-12-31@09:00"
    # Tick drift past exact minute still catches within 15-min grace window
    assert email_center._is_rule_due(daily_rule, datetime(2026, 12, 31, 9, 7, tzinfo=tz)) == "2026-12-31@09:00"
    assert email_center._is_rule_due(daily_rule, datetime(2026, 12, 31, 9, 15, tzinfo=tz)) is None

    # Midnight crossover safety
    late_rule = SimpleNamespace(
        schedule_frequency="DAILY",
        schedule_time="23:55",
        schedule_day=None,
        interval_hours=24,
    )
    assert email_center._is_rule_due(late_rule, datetime(2027, 1, 1, 0, 2, tzinfo=tz)) == "2026-12-31@23:55"

    # Weekly & Monthly & Interval
    weekly_rule = SimpleNamespace(
        schedule_frequency="WEEKLY",
        schedule_time="08:30",
        schedule_day=3,  # Thursday (2026-12-31 is Thursday)
        interval_hours=24,
    )
    assert email_center._is_rule_due(weekly_rule, datetime(2026, 12, 31, 8, 34, tzinfo=tz)) == "2026-W52@08:30"

    monthly_rule = SimpleNamespace(
        schedule_frequency="MONTHLY",
        schedule_time="10:00",
        schedule_day=31,  # clamped safely to 28 if configured 31? Wait: min(28, 31) -> 28
        interval_hours=24,
    )
    assert email_center._is_rule_due(monthly_rule, datetime(2026, 12, 28, 10, 5, tzinfo=tz)) == "2026-12@10:00"

    interval_rule = SimpleNamespace(
        schedule_frequency="INTERVAL_HOURS",
        schedule_time="00:00",
        schedule_day=None,
        interval_hours=6,
    )
    assert email_center._is_rule_due(interval_rule, datetime(2026, 12, 31, 12, 4, tzinfo=tz)) == "2026-12-31T12:00"
    assert email_center._is_rule_due(interval_rule, datetime(2026, 12, 31, 13, 0, tzinfo=tz)) is None


def test_smtp_connectivity_endpoint_handles_none_return_and_errors(client, db_session, monkeypatch):
    ensure_feature_tiles(db_session)
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    captured = {}

    def fake_send_ok(**kwargs):
        captured.update(kwargs)
        return None

    monkeypatch.setattr(email_center, "send_email", fake_send_ok)
    ok_res = client.post(
        "/api/v1/email-center/smtp-test",
        headers=sa_headers,
        json={"test_email": "ops@amaldina.com"},
    )
    assert ok_res.status_code == 200, ok_res.text
    assert ok_res.json()["status"] == "success"
    assert "<!DOCTYPE html>" in captured["html_body"]

    def fake_send_fail(**kwargs):
        raise RuntimeError("535 Authentication failed")

    monkeypatch.setattr(email_center, "send_email", fake_send_fail)
    fail_res = client.post(
        "/api/v1/email-center/smtp-test",
        headers=sa_headers,
        json={"test_email": "ops@amaldina.com"},
    )
    assert fail_res.status_code == 500
    assert "535 Authentication failed" in fail_res.json()["detail"]


def test_scheduler_tick_isolates_failures_and_locks_slot_only_on_success(monkeypatch):
    seed_db = TestingSessionLocal()
    try:
        ensure_feature_tiles(seed_db)
        now_wat = datetime.now(ZoneInfo("Africa/Luanda"))
        cur_hhmm = now_wat.strftime("%H:%M")

        # Configure two active scheduled rules due right now
        r1 = seed_db.query(NotificationRule).filter_by(rule_code="REPORT_DAILY_BOOK").first()
        r2 = seed_db.query(NotificationRule).filter_by(rule_code="REPORT_MONTHLY_SALES").first()
        for r in (r1, r2):
            r.is_enabled = True
            r.schedule_frequency = "DAILY"
            r.schedule_time = cur_hhmm
            r.timezone = "Africa/Luanda"
            r.last_run_slot = None
            seed_db.add(NotificationRecipient(
                rule_id=r.id,
                email=f"{r.rule_code.lower()}@amaldina.com",
                display_name="Test User",
                is_active=True,
            ))
        seed_db.commit()
    finally:
        seed_db.close()

    monkeypatch.setattr(email_center, "is_smtp_configured", lambda: True)
    monkeypatch.setattr(email_center, "SessionLocal", TestingSessionLocal)

    called_codes = []

    def fake_dispatch(db, rule, recipients, trigger_mode="SCHEDULER", **kwargs):
        called_codes.append(rule.rule_code)
        if rule.rule_code == "REPORT_DAILY_BOOK":
            raise RuntimeError("Transient report error")
        return SimpleNamespace(sent_count=1, failed_count=0)

    monkeypatch.setattr(email_center, "dispatch_notification_job", fake_dispatch)

    email_center.run_email_scheduler_tick()

    # Even though r1 raised, r2 still ran cleanly!
    assert "REPORT_DAILY_BOOK" in called_codes
    assert "REPORT_MONTHLY_SALES" in called_codes

    verify_db = TestingSessionLocal()
    try:
        r1_ref = verify_db.query(NotificationRule).filter_by(rule_code="REPORT_DAILY_BOOK").first()
        r2_ref = verify_db.query(NotificationRule).filter_by(rule_code="REPORT_MONTHLY_SALES").first()
        assert r1_ref.last_run_slot is None  # not falsely marked as sent
        assert r2_ref.last_run_slot is not None
    finally:
        verify_db.close()


def test_html5_wrapper_batch_resend_tracking_sync_status_and_webhook(client, db_session, monkeypatch):
    ensure_feature_tiles(db_session)
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    rule = db_session.query(NotificationRule).filter_by(rule_code="REPORT_DAILY_BOOK").first()
    rule.is_enabled = True
    rule.attach_excel = False
    db_session.add(NotificationRecipient(rule_id=rule.id, email="user@gmail.com", display_name="Gmail User", is_active=True))
    db_session.add(NotificationRecipient(rule_id=rule.id, email="director@company.ae", display_name="AE Director", is_active=True))
    db_session.commit()

    # Check HTML5 document structure + non-promotional wording
    wrapped = email_report_builder._wrap_html_email("Daily Report", "<p>Body</p>")
    assert "<!DOCTYPE html>" in wrapped
    assert '<meta charset="utf-8"' in wrapped
    assert "Automated Inventory" not in wrapped

    # Mock Resend API batch sends + lookup
    monkeypatch.setattr(email_service, "is_smtp_configured", lambda: True)
    monkeypatch.setattr(email_service, "is_resend_api_capable", lambda: True)
    monkeypatch.setattr(email_center, "is_resend_api_capable", lambda: True)
    monkeypatch.setattr(email_center.time, "sleep", lambda *args, **kwargs: None)
    monkeypatch.setattr(email_service.time, "sleep", lambda *args, **kwargs: None)

    send_seq = {"idx": 0}

    def fake_resend_send(**kwargs):
        send_seq["idx"] += 1
        pid = f"re_msg_{send_seq['idx']}"
        return {"provider_message_id": pid, "relay_response": f"Resend API accepted (id={pid})"}

    monkeypatch.setattr(email_service, "_send_via_resend_api", fake_resend_send)

    run_res = client.post(f"/api/v1/email-center/rules/{rule.id}/run-now", headers=sa_headers)
    assert run_res.status_code == 200, run_res.text
    job_id = run_res.json()["job_id"]

    # Initial audit logs must show ACCEPTED BY RELAY (QUEUED_AT_RELAY) and triggered_by_name
    jobs_res = client.get("/api/v1/email-center/jobs", headers=sa_headers)
    assert jobs_res.status_code == 200
    job_json = jobs_res.json()[0]
    assert job_json["id"] == job_id
    assert job_json["triggered_by_name"] == sa.full_name
    assert job_json["can_sync_delivery"] is True
    rec_by_email = {r["recipient_email"]: r for r in job_json["recipients"]}
    assert rec_by_email["user@gmail.com"]["delivery_status"] == "QUEUED_AT_RELAY"
    assert rec_by_email["director@company.ae"]["delivery_status"] == "QUEUED_AT_RELAY"

    ae_provider_id = rec_by_email["director@company.ae"]["provider_message_id"]
    gm_provider_id = rec_by_email["user@gmail.com"]["provider_message_id"]

    # Mock Resend GET /emails/{id}: Gmail delivered, .ae bounced with DMARC/MX detail!
    def fake_fetch_status(pid):
        if pid == gm_provider_id:
            return {
                "provider_message_id": pid,
                "last_event": "delivered",
                "delivery_status": "DELIVERED",
                "delivery_detail": "Delivered to recipient mail server",
            }
        return {
            "provider_message_id": pid,
            "last_event": "bounced",
            "delivery_status": "BOUNCED",
            "delivery_detail": "550 5.7.1 Unauthenticated email from amaldina.com rejected (DMARC)",
        }

    monkeypatch.setattr(email_center, "fetch_resend_email_status", fake_fetch_status)

    sync_res = client.post(f"/api/v1/email-center/jobs/{job_id}/sync-status", headers=sa_headers)
    assert sync_res.status_code == 200, sync_res.text
    assert sync_res.json()["updated"] == 2

    jobs_after = client.get("/api/v1/email-center/jobs", headers=sa_headers).json()[0]
    assert jobs_after["sent_count"] == 1
    assert jobs_after["failed_count"] == 1
    after_map = {r["recipient_email"]: r for r in jobs_after["recipients"]}
    assert after_map["user@gmail.com"]["delivery_status"] == "DELIVERED"
    assert after_map["director@company.ae"]["delivery_status"] == "BOUNCED"
    assert "550 5.7.1" in after_map["director@company.ae"]["error_message"]

    # Verify webhook also updates matching recipient cleanly & ignores unknown IDs
    wh_ok = client.post(
        "/api/v1/email-center/webhooks/resend",
        json={
            "type": "email.delivery_delayed",
            "data": {"email_id": ae_provider_id},
        },
    )
    assert wh_ok.status_code == 200
    assert wh_ok.json()["delivery_status"] == "DELAYED"

    wh_ign = client.post(
        "/api/v1/email-center/webhooks/resend",
        json={"type": "email.bounced", "data": {"email_id": "unknown_id"}},
    )
    assert wh_ign.status_code == 200
    assert wh_ign.json()["status"] == "ignored"


def test_sync_status_handles_send_only_restricted_key_gracefully(client, db_session, monkeypatch):
    ensure_feature_tiles(db_session)
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    job = EmailDispatchJob(
        rule_code="REPORT_DAILY_BOOK",
        job_title="[MANUAL] Daily Book Stock Summary",
        triggered_by_user_id=sa.id,
        triggered_by_name=sa.full_name,
        trigger_mode="MANUAL",
        sender_email="reports@amaldina.com",
        sender_name="Amaldina",
        subject="Daily Report",
        total_recipients=3,
        sent_count=3,
        failed_count=0,
    )
    db_session.add(job)
    db_session.flush()
    for i in range(3):
        db_session.add(EmailDispatchRecipient(
            job_id=job.id,
            recipient_email=f"user{i}@alisons.ae",
            recipient_name=f"User {i}",
            status="SENT",
            delivery_status="QUEUED_AT_RELAY",
            provider_message_id=f"re_restricted_{i}",
        ))
    db_session.commit()

    monkeypatch.setattr(email_center, "is_resend_api_capable", lambda: True)
    monkeypatch.setattr(email_center, "_resend_status_read_restricted", False)
    calls = {"n": 0}

    def fake_restricted(pid):
        calls["n"] += 1
        raise email_service.ResendRestrictedKeyError(
            "Resend API key is Send-Only (`restricted_api_key`)."
        )

    monkeypatch.setattr(email_center, "fetch_resend_email_status", fake_restricted)

    res = client.post(f"/api/v1/email-center/jobs/{job.id}/sync-status", headers=sa_headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["restricted"] is True
    assert len(body["errors"]) == 1
    assert "Send-Only" in body["message"]
    assert calls["n"] == 1  # aborted immediately instead of looping 3 times

    jobs = client.get("/api/v1/email-center/jobs", headers=sa_headers).json()
    assert jobs[0]["sync_restricted"] is True
    assert jobs[0]["queued_count"] == 3
    assert jobs[0]["delivered_count"] == 0
    # Reset global flag for subsequent tests
    email_center._resend_status_read_restricted = False
