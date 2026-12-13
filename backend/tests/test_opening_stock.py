from datetime import date
import io
import openpyxl

from app.models.entities import (
    Warehouse,
    User,
    Product,
    ProductCodeAlias,
    WarehouseOpeningStock,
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
