from datetime import date, timedelta
from app.api.v1.alerts import add_months
from app.api.v1.reconciliation import get_or_create_session, recalculate_record
from app.models.entities import (
    Warehouse,
    User,
    Product,
    DailyReconciliationRecord,
    SalesUploadLog,
    WarehouseOpeningStock,
    WarehouseOpeningStockLot,
    Transfer,
    TransferItem,
)
from tests.conftest import make_auth_headers


def test_dashboard_summary_sales_status_and_near_expiry_tiers(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    prod = db_session.query(Product).first()

    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    today = date.today()
    # Record a daily sales upload for Mulemba only
    db_session.add(
        SalesUploadLog(
            upload_type="DAILY",
            warehouse_id=mulemba.id,
            target_date=today,
            filename="daily_mulemba.xlsx",
            uploaded_by=sup.id,
            total_rows=1,
            matched_rows=1,
            unmatched_rows=0,
            total_units_sold=50,
            total_sales_amount=100,
        )
    )

    # Lock opening stock with 3 expiry lots (2m = RED_3M, 5m = ORANGE_6M, 7m = YELLOW_8M)
    mulemba.opening_stock_locked = True
    mulemba.opening_stock_date = today
    palanca.opening_stock_locked = True
    palanca.opening_stock_date = today
    db_session.add(
        WarehouseOpeningStock(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=today,
            total_units=300,
        )
    )
    db_session.add_all([
        WarehouseOpeningStockLot(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=today,
            batch_number="BAT-RED",
            expiry_date=add_months(today, 2),
            total_units=100,
        ),
        WarehouseOpeningStockLot(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=today,
            batch_number="BAT-ORANGE",
            expiry_date=add_months(today, 5),
            total_units=100,
        ),
        WarehouseOpeningStockLot(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=today,
            batch_number="BAT-YELLOW",
            expiry_date=add_months(today, 7),
            total_units=100,
        ),
    ])
    db_session.commit()

    # 1. Consolidated summary returns daily_sales_status across all warehouses
    sum_all = client.get("/api/v1/dashboard/summary?warehouse_id=ALL", headers=sa_headers)
    assert sum_all.status_code == 200
    s_data = sum_all.json()
    assert s_data["is_consolidated"] is True
    assert s_data["sales_uploaded_count"] == 1
    assert s_data["sales_total_warehouses"] >= 3
    by_code = {x["warehouse_code"]: x for x in s_data["daily_sales_status"]}
    assert by_code["MULEMBA"]["uploaded"] is True
    assert by_code["PALANCA"]["uploaded"] is False

    # 2. Supervisor summary is pinned strictly to Mulemba
    sum_sup = client.get("/api/v1/dashboard/summary?warehouse_id=ALL", headers=sup_headers)
    assert sum_sup.status_code == 200
    assert sum_sup.json()["is_consolidated"] is False
    assert len(sum_sup.json()["daily_sales_status"]) == 1
    assert sum_sup.json()["daily_sales_status"][0]["uploaded"] is True

    # 3. Near expiry 8m / 6m / 3m tier filtering
    exp_8 = client.get("/api/v1/dashboard/near-expiry?months=8&warehouse_id=ALL", headers=sa_headers).json()
    assert exp_8["tier_counts"]["red_3m"] == 1
    assert exp_8["tier_counts"]["orange_6m"] == 1
    assert exp_8["tier_counts"]["yellow_8m"] == 1

    exp_3 = client.get("/api/v1/dashboard/near-expiry?months=3&warehouse_id=ALL", headers=sa_headers).json()
    assert exp_3["tier_counts"]["total"] == 1
    assert exp_3["consolidated_items"][0]["expiry_tier"] == "RED_3M"


def test_all_warehouses_reconciliation_reports_and_transfer_direction(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup_mul = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    prod = db_session.query(Product).first()

    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    mul_headers = make_auth_headers(sup_mul.username, sup_mul.role.code, sup_mul.id, mulemba.id)
    pal_headers = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)

    today = date.today()
    sess_m = get_or_create_session(db_session, mulemba.id, today)
    sess_p = get_or_create_session(db_session, palanca.id, today)

    rec_m = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess_m.id, product_id=prod.id).first()
    rec_p = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess_p.id, product_id=prod.id).first()
    rec_m.opening_stock = 120
    rec_m.required_stock = 120
    rec_p.opening_stock = 80
    rec_p.required_stock = 80

    trf = Transfer(
        transfer_number="01/26",
        from_warehouse_id=mulemba.id,
        to_warehouse_id=palanca.id,
        transfer_date=today,
        status="IN_TRANSIT",
        dispatched_by=sup_mul.id,
    )
    db_session.add(trf)
    db_session.flush()
    db_session.add(
        TransferItem(
            transfer_id=trf.id,
            product_id=prod.id,
            item_category="MEDICINE",
            carton_packing=10,
            cartons_dispatched=2,
            dispatched_qty=20,
        )
    )
    db_session.commit()

    # Consolidated daily sheet sums both branches
    sheet_all = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id=ALL", headers=sa_headers)
    assert sheet_all.status_code == 200
    assert sheet_all.json()["is_consolidated"] is True
    row_prod = next(r for r in sheet_all.json()["records"] if r["product_id"] == prod.id)
    assert row_prod["opening_stock"] == 200

    # Reports warehouses includes ALL card for Super Admin, not for Supervisor
    wh_sa = client.get("/api/v1/reports/warehouses", headers=sa_headers).json()["warehouses"]
    assert wh_sa[0]["warehouse_id"] == "ALL"
    wh_sup = client.get("/api/v1/reports/warehouses", headers=mul_headers).json()["warehouses"]
    assert all(w["warehouse_id"] != "ALL" for w in wh_sup)

    net_all = client.get(f"/api/v1/reports/ALL/net-inventory?year={today.year}", headers=sa_headers)
    assert net_all.status_code == 200
    net_row = next(it for it in net_all.json()["items"] if it["product_id"] == prod.id)
    assert net_row["closing_units"] == 200

    # Transfer direction: outgoing for Mulemba, incoming arrival for Palanca
    trf_mul = client.get("/api/v1/shipments/transfers", headers=mul_headers).json()
    trf_pal = client.get("/api/v1/shipments/transfers", headers=pal_headers).json()
    assert trf_mul[0]["is_incoming"] is False
    assert trf_pal[0]["is_incoming"] is True


def test_dashboard_stock_runway_calculation_and_permissions(client, db_session):
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup_mul = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    prod = db_session.query(Product).first()

    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    sup_headers = make_auth_headers(sup_mul.username, sup_mul.role.code, sup_mul.id, mulemba.id)

    today = date.today()
    sess = get_or_create_session(db_session, mulemba.id, today)
    rec = db_session.query(DailyReconciliationRecord).filter_by(session_id=sess.id, product_id=prod.id).first()
    rec.opening_stock = 100
    rec.sales_qty = 10
    recalculate_record(rec, rec.product)

    db_session.add(
        SalesUploadLog(
            upload_type="DAILY",
            warehouse_id=mulemba.id,
            target_date=today,
            filename="daily_sales_today.xlsx",
            uploaded_by=sup_mul.id,
            total_rows=1,
            matched_rows=1,
            unmatched_rows=0,
            total_units_sold=10,
            total_sales_amount=100,
        )
    )
    db_session.commit()

    # Non-admins cannot access stock-runway endpoint
    sup_res = client.get("/api/v1/dashboard/stock-runway?warehouse_id=ALL", headers=sup_headers)
    assert sup_res.status_code == 403

    # 100 initial - 10 sold today = 90 remaining -> 90 / 10.0 = 9.0 days (WATCH_15D)
    res = client.get("/api/v1/dashboard/stock-runway?warehouse_id=ALL", headers=sa_headers)
    assert res.status_code == 200
    payload = res.json()
    item = next(i for i in payload["consolidated_items"] if i["product_id"] == prod.id)
    assert item["remaining_units"] == 90
    assert item["avg_daily_sales"] == 10.0
    assert item["days_remaining"] == 9.0
    assert item["runway_tier"] == "WATCH_15D"
