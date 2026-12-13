from datetime import date, timedelta
import io
import openpyxl

from app.models.entities import (
    Warehouse,
    User,
    Product,
    ProductCodeAlias,
    WarehouseOpeningStock,
    WarehouseOpeningStockAuditLog,
    InventorySession,
    DailyReconciliationRecord,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
)
from tests.conftest import make_auth_headers


def test_opening_stock_rbac_superadmin_only(client, db_session):
    """Only SUPER_ADMIN may access or modify opening stock endpoints."""
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    assert client.get("/api/v1/opening-stock/status", headers=sup_headers).status_code == 403
    assert client.get(f"/api/v1/opening-stock/{mulemba.id}", headers=sup_headers).status_code == 403
    assert client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        json={"opening_date": str(date.today()), "finalize_and_lock": False, "items": []},
        headers=sup_headers,
    ).status_code == 403


def test_opening_stock_draft_commit_lock_and_propagation(client, db_session):
    """
    Verifies:
    1. Draft save persists WarehouseOpeningStock without locking the warehouse.
    2. Commit & Lock sets opening_stock_locked=True and propagates into DailyReconciliationRecord
       and active MonthlyInventoryItem.
    3. Subsequent saves for a locked warehouse are rejected with HTTP 400.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    product = db_session.query(Product).first()
    today = date.today()

    # Seed an active MonthlyInventoryCycle so propagation can be asserted
    cycle = MonthlyInventoryCycle(
        cycle_code="INV-MULEMBA-TEST-01",
        warehouse_id=mulemba.id,
        cycle_month=today.strftime("%Y-%m"),
        status="ACTIVE",
        started_by=sa.id,
    )
    db_session.add(cycle)
    db_session.flush()
    m_item = MonthlyInventoryItem(
        cycle_id=cycle.id,
        product_id=product.id,
        opening_stock=0,
        arrivals_qty=10,
        transfers_qty=2,
        sales_qty=3,
        book_stock=5,
        physical_stock=50,
        variance=45,
    )
    db_session.add(m_item)
    db_session.commit()

    # 1. Save Draft (Cartons/Loose/Display auto-sum)
    draft_resp = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        json={
            "opening_date": str(today),
            "finalize_and_lock": False,
            "items": [
                {
                    "product_id": product.id,
                    "carton_qty": 2,
                    "loose_qty": 5,
                    "display_qty": 3,
                    "remarks": "Initial draft",
                }
            ],
        },
        headers=sa_headers,
    )
    assert draft_resp.status_code == 200
    expected_units = (2 * product.units_per_carton) + 5 + 3
    db_session.expire_all()
    mulemba = db_session.query(Warehouse).filter_by(id=mulemba.id).first()
    assert mulemba.opening_stock_locked is False
    saved_row = (
        db_session.query(WarehouseOpeningStock)
        .filter_by(warehouse_id=mulemba.id, product_id=product.id)
        .first()
    )
    assert saved_row is not None
    assert saved_row.total_units == expected_units

    # 2. Commit & Lock (with direct total_units=500 -> c=l=d=0)
    lock_resp = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        json={
            "opening_date": str(today),
            "finalize_and_lock": True,
            "items": [
                {
                    "product_id": product.id,
                    "carton_qty": 0,
                    "loose_qty": 0,
                    "display_qty": 0,
                    "total_units": 500,
                    "remarks": "Go-live baseline",
                }
            ],
        },
        headers=sa_headers,
    )
    assert lock_resp.status_code == 200
    assert lock_resp.json()["locked"] is True

    db_session.expire_all()
    mulemba = db_session.query(Warehouse).filter_by(id=mulemba.id).first()
    assert mulemba.opening_stock_locked is True
    assert mulemba.opening_stock_date == today

    # Verify DailyReconciliationRecord propagation
    session = (
        db_session.query(InventorySession)
        .filter_by(warehouse_id=mulemba.id, audit_date=today)
        .first()
    )
    assert session is not None
    rec = (
        db_session.query(DailyReconciliationRecord)
        .filter_by(session_id=session.id, product_id=product.id)
        .first()
    )
    assert rec is not None
    assert rec.opening_stock == 500
    assert rec.required_stock == 500

    # Verify MonthlyInventoryItem propagation: 500 + 10 - 2 - 3 = 505
    m_item = (
        db_session.query(MonthlyInventoryItem)
        .filter_by(cycle_id=cycle.id, product_id=product.id)
        .first()
    )
    assert m_item.opening_stock == 500
    assert m_item.book_stock == 505
    assert m_item.variance == 50 - 505

    # 3. Attempting another save when locked must fail with 400
    blocked_resp = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        json={
            "opening_date": str(today),
            "finalize_and_lock": False,
            "items": [{"product_id": product.id, "total_units": 999}],
        },
        headers=sa_headers,
    )
    assert blocked_resp.status_code == 400


def test_opening_stock_excel_preview_matches_sku_and_warehouse_alias(client, db_session):
    """Excel preview matches standard SKU and warehouse-scoped ProductCodeAlias."""
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    products = db_session.query(Product).order_by(Product.id.asc()).all()
    p1 = products[0]
    p2 = products[1] if len(products) > 1 else products[0]

    alias = ProductCodeAlias(
        product_id=p2.id,
        warehouse_id=mulemba.id,
        external_name="LEGACY-MULEMBA-NAME",
    )
    db_session.add(alias)
    db_session.commit()

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["SKU", "Nome do Produto", "Unid./Caixa", "Caixas", "Avulso", "Mostruário", "Total Unidades", "Observações"])
    ws.append([p1.sku, p1.name, p1.units_per_carton, 1, 2, 3, None, "Por SKU"])
    ws.append(["", "LEGACY-MULEMBA-NAME", p2.units_per_carton, 0, 0, 0, 250, "Por Alias"])
    ws.append(["UNKNOWN-SKU", "Unknown Product", 1, 0, 0, 0, 10, ""])

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)

    resp = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/preview-excel",
        files={"file": ("opening.xlsx", buf.read(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=sa_headers,
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["matched_rows"] == 2
    assert data["unmatched_rows"] == 1
    assert data["rows"][0]["total_units"] == (1 * p1.units_per_carton) + 2 + 3
    assert data["rows"][0]["display_qty"] == 3
    assert data["rows"][0]["remarks"] == "Por SKU"
    assert data["rows"][1]["total_units"] == 250


def test_opening_stock_unlock_amend_date_change_and_audit_trail(client, db_session):
    """
    Verifies governed Super-Admin Unlock & Re-Commit workflow:
    1. Unlock requires valid non-empty reason (400 if short/missing) and SUPER_ADMIN role.
    2. Unlocking sets opening_stock_locked=False without changing live ledgers during draft.
    3. Changing opening_date forward and editing quantities on Re-Commit & Lock:
       - Resets stale opening_stock on old date session
       - Propagates new baseline into new date session
       - Sets opening_stock_amended=True, increments edit_count, and logs forensic diff.
    """
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup = db_session.query(User).filter_by(username="supervisor.palanca").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, palanca.id)
    product = db_session.query(Product).first()

    d1 = date.today() - timedelta(days=2)
    d2 = date.today() - timedelta(days=1)

    # Initial Commit & Lock on d1 with 100 units
    resp = client.post(
        f"/api/v1/opening-stock/{palanca.id}/save",
        json={
            "opening_date": str(d1),
            "finalize_and_lock": True,
            "items": [{"product_id": product.id, "total_units": 100}],
        },
        headers=sa_headers,
    )
    assert resp.status_code == 200

    # Non-SuperAdmin cannot unlock (403)
    assert client.post(
        f"/api/v1/opening-stock/{palanca.id}/unlock",
        json={"reason": "Supervisor attempt"},
        headers=sup_headers,
    ).status_code == 403

    # Short/blank reason rejected (400)
    assert client.post(
        f"/api/v1/opening-stock/{palanca.id}/unlock",
        json={"reason": "abc"},
        headers=sa_headers,
    ).status_code == 400

    # Valid Super Admin Unlock
    unlock_resp = client.post(
        f"/api/v1/opening-stock/{palanca.id}/unlock",
        json={"reason": "Wrong baseline date and count typo"},
        headers=sa_headers,
    )
    assert unlock_resp.status_code == 200
    assert unlock_resp.json()["locked"] is False

    # Live d1 session remains at 100 during draft isolation
    draft_save = client.post(
        f"/api/v1/opening-stock/{palanca.id}/save",
        json={
            "opening_date": str(d2),
            "finalize_and_lock": False,
            "items": [{"product_id": product.id, "total_units": 350}],
        },
        headers=sa_headers,
    )
    assert draft_save.status_code == 200
    db_session.expire_all()
    sess_d1 = db_session.query(InventorySession).filter_by(warehouse_id=palanca.id, audit_date=d1).first()
    rec_d1 = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess_d1.id, product_id=product.id).first()
    assert rec_d1.opening_stock == 100

    # Re-Commit & Lock on d2 with 350 units
    recommit = client.post(
        f"/api/v1/opening-stock/{palanca.id}/save",
        json={
            "opening_date": str(d2),
            "finalize_and_lock": True,
            "items": [{"product_id": product.id, "total_units": 350}],
        },
        headers=sa_headers,
    )
    assert recommit.status_code == 200

    db_session.expire_all()
    palanca = db_session.query(Warehouse).filter_by(id=palanca.id).first()
    assert palanca.opening_stock_locked is True
    assert palanca.opening_stock_date == d2
    assert palanca.opening_stock_amended is True
    assert palanca.opening_stock_edit_count == 1

    # d1 stale opening reset to 0, d2 opening updated to 350
    rec_d1 = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess_d1.id, product_id=product.id).first()
    assert rec_d1.opening_stock == 0
    sess_d2 = db_session.query(InventorySession).filter_by(warehouse_id=palanca.id, audit_date=d2).first()
    rec_d2 = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess_d2.id, product_id=product.id).first()
    assert rec_d2.opening_stock == 350

    logs = db_session.query(WarehouseOpeningStockAuditLog).filter_by(warehouse_id=palanca.id).all()
    assert [l.action for l in logs] == ["COMMIT_LOCK", "UNLOCK", "RECOMMIT_LOCK"]
    assert logs[1].reason == "Wrong baseline date and count typo"
