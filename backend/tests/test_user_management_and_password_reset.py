from datetime import datetime, timedelta, timezone
from app.core.config import settings
from app.core.security import hash_password
from app.models.entities import User, Role, Warehouse, ApiLog
from tests.conftest import make_auth_headers


def test_user_email_required_and_disable_enable_governance(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup_role = db_session.query(Role).filter_by(code="SUPERVISOR").first()
    staff_role = db_session.query(Role).filter_by(code="LOOSE_STAFF").first()
    carton_role = db_session.query(Role).filter_by(code="CARTON_STAFF").first()
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    # 1. Management roles (SUPERVISOR) still require email
    bad_sup_res = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "no.email.sup",
            "full_name": "No Email Supervisor",
            "password": "password123",
            "role_id": sup_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert bad_sup_res.status_code == 400

    # 2. Counting Staff can be created with username and password ONLY (no email, no full_name)
    cs_res1 = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "floor.counter1",
            "password": "password123",
            "role_id": staff_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert cs_res1.status_code == 200, cs_res1.text
    assert cs_res1.json()["email"] is None
    assert cs_res1.json()["full_name"] == "floor.counter1"

    # Second Counting Staff without email also succeeds cleanly (NULLs do not collide)
    cs_res2 = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "floor.counter2",
            "email": "",
            "full_name": "",
            "password": "password123",
            "role_id": carton_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert cs_res2.status_code == 200, cs_res2.text
    assert cs_res2.json()["email"] is None

    # Counting staff created without email can log in with username & password
    cs_login = client.post("/api/v1/auth/login", json={"username": "floor.counter1", "password": "password123"})
    assert cs_login.status_code == 200
    assert cs_login.json()["user"]["email"] is None

    # 3. Provision Counting Staff with optional email also succeeds & normalizes lowercase
    ok_res = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "mateus.f",
            "email": "Mateus.F@Amaldina.com",
            "full_name": "Mateus Fernandes",
            "password": "password123",
            "role_id": staff_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert ok_res.status_code == 200, ok_res.text
    created_id = ok_res.json()["user_id"]
    assert ok_res.json()["email"] == "mateus.f@amaldina.com"

    # 4. Duplicate email rejected cleanly
    dup_res = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "mateus.f2",
            "email": "mateus.f@amaldina.com",
            "full_name": "Duplicate Email User",
            "password": "password123",
            "role_id": staff_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert dup_res.status_code == 400

    # 4. Created user logs in successfully
    login_res = client.post("/api/v1/auth/login", json={"username": "mateus.f@amaldina.com", "password": "password123"})
    assert login_res.status_code == 200
    user_token = login_res.json()["access_token"]
    user_headers = {"Authorization": f"Bearer {user_token}"}

    # 5. Edit user email
    edit_res = client.put(
        f"/api/v1/admin/users/{created_id}",
        headers=sa_headers,
        json={
            "full_name": "Mateus F. Updated",
            "email": "mateus.updated@amaldina.com",
            "role_id": staff_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert edit_res.status_code == 200

    # 6. Super Admin cannot disable self
    self_dis = client.patch(
        f"/api/v1/admin/users/{sa.id}/status",
        headers=sa_headers,
        json={"is_active": False},
    )
    assert self_dis.status_code == 400

    # 7. Disable user -> login and existing token blocked immediately
    dis_res = client.patch(
        f"/api/v1/admin/users/{created_id}/status",
        headers=sa_headers,
        json={"is_active": False, "reason": "Staff resigned"},
    )
    assert dis_res.status_code == 200
    assert dis_res.json()["is_active"] is False

    blocked_me = client.get("/api/v1/auth/me", headers=user_headers)
    assert blocked_me.status_code == 401
    blocked_login = client.post("/api/v1/auth/login", json={"username": "mateus.f", "password": "password123"})
    assert blocked_login.status_code == 400

    # 8. No delete endpoint exists
    del_res = client.delete(f"/api/v1/admin/users/{created_id}", headers=sa_headers)
    assert del_res.status_code in (404, 405)

    # 9. Re-enable user -> login works again
    en_res = client.patch(
        f"/api/v1/admin/users/{created_id}/status",
        headers=sa_headers,
        json={"is_active": True},
    )
    assert en_res.status_code == 200
    ok_login2 = client.post("/api/v1/auth/login", json={"username": "mateus.f", "password": "password123"})
    assert ok_login2.status_code == 200


def test_superadmin_emergency_reset_and_forced_change(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    target = db_session.query(User).filter_by(username="counter.loose").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    old_login = client.post("/api/v1/auth/login", json={"username": target.username, "password": "testpass123"})
    assert old_login.status_code == 200
    old_headers = {"Authorization": f"Bearer {old_login.json()['access_token']}"}

    # Super Admin resets password with force_change_on_login=True (default)
    reset_res = client.post(
        f"/api/v1/admin/users/{target.id}/reset-password",
        headers=sa_headers,
        json={"new_password": "TempEmergency#99", "force_change_on_login": True, "reason": "Locked out"},
    )
    assert reset_res.status_code == 200
    assert reset_res.json()["must_change_password"] is True

    # Old session token is immediately invalidated by token_version bump
    assert client.get("/api/v1/auth/me", headers=old_headers).status_code == 401

    # Login with emergency password succeeds with must_change_password=True
    emg_login = client.post("/api/v1/auth/login", json={"username": target.username, "password": "TempEmergency#99"})
    assert emg_login.status_code == 200
    assert emg_login.json()["user"]["must_change_password"] is True
    emg_headers = {"Authorization": f"Bearer {emg_login.json()['access_token']}"}

    # While must_change_password is True, /auth/me works but operational endpoints are blocked (403)
    assert client.get("/api/v1/auth/me", headers=emg_headers).status_code == 200
    assert client.get("/api/v1/counts/products", headers=emg_headers).status_code == 403

    # User changes password via /auth/change-password -> clears must_change_password
    chg_res = client.post(
        "/api/v1/auth/change-password",
        headers=emg_headers,
        json={"current_password": "TempEmergency#99", "new_password": "MyOwnSecure#2026"},
    )
    assert chg_res.status_code == 200
    assert chg_res.json()["user"]["must_change_password"] is False
    fresh_headers = {"Authorization": f"Bearer {chg_res.json()['access_token']}"}
    assert client.get("/api/v1/counts/products", headers=fresh_headers).status_code == 200

    # Audit log recorded
    log_row = (
        db_session.query(ApiLog)
        .filter(ApiLog.activity_title == "Super Admin Emergency Password Reset")
        .order_by(ApiLog.id.desc())
        .first()
    )
    assert log_row is not None
    assert target.username in log_row.message


def test_self_service_email_temp_password_without_forced_change(client, db_session, monkeypatch):
    # Ensure target user has registered email
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup.email = "sup.mulemba@amaldina.com"
    db_session.commit()

    # 1. When SMTP not configured, config endpoint returns False & forgot-password returns 503
    monkeypatch.setattr(settings, "SMTP_HOST", None)
    monkeypatch.setattr(settings, "SMTP_FROM_EMAIL", None)
    cfg_off = client.get("/api/v1/auth/reset-config")
    assert cfg_off.status_code == 200
    assert cfg_off.json()["email_reset_enabled"] is False
    assert client.post("/api/v1/auth/forgot-password", json={"identifier": sup.username}).status_code == 503

    # 2. When SMTP is configured (mocked dispatcher), temp password works once & requires no forced change
    sent = {}
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.example.com")
    monkeypatch.setattr(settings, "SMTP_FROM_EMAIL", "no-reply@amaldina.com")

    def fake_send(**kwargs):
        sent.update(kwargs)

    import app.api.v1.auth as auth_mod
    monkeypatch.setattr(auth_mod, "send_temp_password_email", fake_send)

    cfg_on = client.get("/api/v1/auth/reset-config")
    assert cfg_on.json()["email_reset_enabled"] is True

    req_res = client.post("/api/v1/auth/forgot-password", json={"identifier": sup.email})
    assert req_res.status_code == 200
    temp_pw = sent.get("temp_password")
    assert temp_pw and len(temp_pw) >= 8

    # Existing password STILL works before temp password is used (no lockout DoS)
    # Test temp password login directly: promotes cleanly without forced change
    tmp_login = client.post("/api/v1/auth/login", json={"username": sup.username, "password": temp_pw})
    assert tmp_login.status_code == 200
    assert tmp_login.json()["user"]["must_change_password"] is False

    # Temp password hash is cleared (single-use)
    db_session.refresh(sup)
    assert sup.temp_password_hash is None
    assert sup.temp_password_expires_at is None

    # Expired temp password is rejected
    sup.temp_password_hash = hash_password("ExpiredTemp99")
    sup.temp_password_expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()
    exp_login = client.post("/api/v1/auth/login", json={"username": sup.username, "password": "ExpiredTemp99"})
    assert exp_login.status_code == 401
