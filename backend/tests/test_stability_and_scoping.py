from datetime import date
from app.models.entities import Warehouse, User, Product, InventorySession, DailyReconciliationRecord
from app.api.v1.reconciliation import get_or_create_session
from tests.conftest import make_auth_headers


def test_session_uniqueness_across_repeated_get_or_create(db_session):
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    today = date.today()
    s1 = get_or_create_session(db_session, mulemba.id, today)
    s2 = get_or_create_session(db_session, mulemba.id, today)
    assert s1.id == s2.id
    count = (
        db_session.query(InventorySession)
        .filter(InventorySession.warehouse_id == mulemba.id, InventorySession.audit_date == today)
        .count()
    )
    assert count == 1


def test_alerts_differences_respects_warehouse_id_for_admins(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    product = db_session.query(Product).first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    sess_pal = get_or_create_session(db_session, palanca.id, date.today())
    rec = (
        db_session.query(DailyReconciliationRecord)
        .filter(
            DailyReconciliationRecord.session_id == sess_pal.id,
            DailyReconciliationRecord.product_id == product.id,
        )
        .first()
    )
    rec.required_stock = 100
    rec.physical_stock = 90
    rec.difference = -10
    db_session.commit()

    res = client.get(f"/api/v1/alerts/differences?warehouse_id={palanca.id}", headers=sa_headers)
    assert res.status_code == 200
    data = res.json()
    assert data["warehouse_name"] == palanca.name
    assert data["total_discrepancies"] >= 1
    assert any(it["product_id"] == product.id and it["difference"] == -10 for it in data["items"])


def test_superadmin_can_submit_floor_count_for_selected_warehouse(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    product = db_session.query(Product).first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    start_res = client.post(
        "/api/v1/inventory-cycles/start",
        headers=sa_headers,
        json={"warehouse_id": lobito.id, "cycle_month": date.today().strftime("%Y-%m")},
    )
    assert start_res.status_code in (200, 400)

    cs_res = client.get(f"/api/v1/counts/cycle-status?warehouse_id={lobito.id}", headers=sa_headers)
    assert cs_res.status_code == 200
    assert cs_res.json()["is_open"] is True

    sub_res = client.post(
        "/api/v1/counts/submit",
        headers=sa_headers,
        json={
            "product_id": product.id,
            "count_type": "DISPLAY",
            "warehouse_id": lobito.id,
            "quantity": 12,
            "change_reason_key": "AUDIT_CORRECTION",
        },
    )
    assert sub_res.status_code == 200, sub_res.text
