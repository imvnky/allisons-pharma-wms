from datetime import date, timedelta
from app.core.security import hash_password
from app.db.reset_inventory_keep_opening import collect_reset_preview, execute_reset
from app.models.entities import (
    ApiLog,
    DailyReconciliationRecord,
    InventorySession,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    MonthlyInventoryRectificationLog,
    PhysicalCount,
    Product,
    ProductCodeAlias,
    Role,
    SalesUploadLog,
    ShipmentArrival,
    ShipmentArrivalAuditLog,
    ShipmentArrivalItem,
    Transfer,
    TransferItem,
    User,
    Warehouse,
    WarehouseOpeningStock,
    WarehouseOpeningStockAuditLog,
    WarehouseOpeningStockLot,
)
from app.api.v1.reconciliation import get_or_create_session
from tests.conftest import make_auth_headers


def test_reset_preserves_catalog_opening_stock_and_users_while_zeroing_operations(client, db_session):
    """
    Verifies that execute_reset():
      1. Preserves all products, prices, aliases, users (including custom provisioned users),
         roles, and Initial Opening Stock (quantities, lots, audit logs, and warehouse lock state).
      2. Purges all monthly cycles, floor counts, daily sessions/sales, arrivals, transfers,
         sales upload logs, and API logs cleanly without FK errors.
      3. Leaves Daily Approx, Monthly Inventory, and Floor Counting ready for a fresh startup
         anchored to the preserved Opening Stock baseline.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    carton_role = db_session.query(Role).filter_by(code="CARTON_STAFF").first()
    products = db_session.query(Product).order_by(Product.id.asc()).all()
    p1, p2 = products[0], products[1]

    # 1. Create a newly provisioned custom user + product alias + USD price check
    custom_user = User(
        username="custom.ops",
        full_name="Custom Ops User",
        email="custom.ops@example.com",
        hashed_password=hash_password("CustomPass123!"),
        role_id=carton_role.id,
        warehouse_id=mulemba.id,
        is_active=True,
    )
    db_session.add(custom_user)
    db_session.flush()

    alias = ProductCodeAlias(
        product_id=p1.id,
        warehouse_id=mulemba.id,
        external_code="POS-AMX-01",
        external_name="Amox POS Alias",
    )
    db_session.add(alias)

    # 2. Seed Initial Opening Stock + Expiry Lot + Lock metadata on Mulemba
    opening_date = date.today() - timedelta(days=2)
    mulemba.opening_stock_locked = True
    mulemba.opening_stock_date = opening_date
    mulemba.opening_stock_locked_by = sa.id

    os_row = WarehouseOpeningStock(
        warehouse_id=mulemba.id,
        product_id=p1.id,
        carton_qty=10,
        loose_qty=15,
        display_qty=5,
        total_units=10 * p1.units_per_carton + 15 + 5,
        opening_date=opening_date,
        entered_by=sa.id,
    )
    db_session.add(os_row)
    db_session.flush()

    os_lot = WarehouseOpeningStockLot(
        warehouse_id=mulemba.id,
        product_id=p1.id,
        opening_date=opening_date,
        batch_number="OPEN-LOT-01",
        expiry_date=date.today() + timedelta(days=120),
        total_units=os_row.total_units,
    )
    os_audit = WarehouseOpeningStockAuditLog(
        warehouse_id=mulemba.id,
        action="COMMIT_LOCK",
        reason="Initial Go-Live Lock",
        performed_by=sa.id,
    )
    db_session.add_all([os_lot, os_audit])

    # 3. Seed operational data across every table to be purged
    session = get_or_create_session(db_session, mulemba.id, date.today())
    cycle = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month=date.today().strftime("%Y-%m"),
        period_start_date=opening_date,
        period_end_date=date.today(),
        cycle_code="INV-MULEMBA-TEST-01",
        status="ACTIVE",
        started_by=sa.id,
        monthly_sales_uploaded=True,
        monthly_sales_filename="sales.xls",
    )
    db_session.add(cycle)
    db_session.flush()

    m_item = MonthlyInventoryItem(
        cycle_id=cycle.id,
        product_id=p1.id,
        opening_stock=os_row.total_units,
        carton_count=120,
        loose_count=5,
        display_count=5,
    )
    db_session.add(m_item)
    db_session.flush()

    rect_log = MonthlyInventoryRectificationLog(
        cycle_id=cycle.id,
        monthly_item_id=m_item.id,
        product_id=p1.id,
        performed_by=sa.id,
        reason="Test rectification",
        previous_values={"carton_count": 100},
        new_values={"carton_count": 120},
    )
    pcount = PhysicalCount(
        session_id=session.id,
        monthly_cycle_id=cycle.id,
        product_id=p1.id,
        submitted_by=custom_user.id,
        count_type="CARTON",
        quantity=120,
        expiry_date=date.today() + timedelta(days=180),
        ticket_number="CNT-TEST-0001",
    )
    arrival = ShipmentArrival(
        warehouse_id=mulemba.id,
        arrival_type="SEA_SHIPMENT",
        shipment_number="01/26",
        received_by=sa.id,
        received_date=date.today(),
        status="VERIFIED",
    )
    db_session.add(arrival)
    db_session.flush()

    arr_item = ShipmentArrivalItem(
        arrival_id=arrival.id,
        product_id=p2.id,
        batch_number="B-001",
        expiry_date=date.today() + timedelta(days=200),
        cartons_received=2,
        units_received=2 * p2.units_per_carton,
    )
    arr_audit = ShipmentArrivalAuditLog(
        arrival_id=arrival.id,
        action="EDIT",
        performed_by=sa.id,
        reason="Test arrival edit",
    )
    transfer = Transfer(
        transfer_number="TRN-TEST-01",
        from_warehouse_id=mulemba.id,
        to_warehouse_id=palanca.id,
        dispatched_by=sa.id,
        transfer_date=date.today(),
        status="APPROVED",
    )
    db_session.add(transfer)
    db_session.flush()

    trf_item = TransferItem(
        transfer_id=transfer.id,
        product_id=p1.id,
        dispatched_qty=10,
        received_qty=10,
    )
    sales_log = SalesUploadLog(
        warehouse_id=mulemba.id,
        upload_type="DAILY",
        target_date=date.today(),
        filename="daily.xls",
        uploaded_by=sa.id,
    )
    api_log = ApiLog(
        request_id="req-test-reset-1",
        message="GET /api/v1/test",
        level="INFO",
    )
    db_session.add_all([rect_log, pcount, arr_item, arr_audit, trf_item, sales_log, api_log])
    db_session.commit()

    baseline_product_count = db_session.query(Product).count()
    baseline_user_count = db_session.query(User).count()
    expected_opening_total = os_row.total_units

    # Dry-run preview check does not delete anything
    preview = collect_reset_preview(db_session)
    assert preview["preserved"]["products"] == baseline_product_count
    assert preview["preserved"]["warehouse_opening_stocks"] == 1
    assert preview["purge_counts"]["physical_counts"] == 1
    assert preview["purge_counts"]["monthly_inventory_cycles"] == 1

    # 4. Execute clean reset
    deleted = execute_reset(db_session, keep_api_logs=False)
    assert deleted["physical_counts"] == 1
    assert deleted["monthly_inventory_cycles"] == 1
    assert deleted["monthly_inventory_items"] == 1
    assert deleted["monthly_inventory_rectifications"] == 1
    assert deleted["shipment_arrivals"] == 1
    assert deleted["transfers"] == 1
    assert deleted["sales_upload_logs"] == 1
    assert deleted["api_logs"] == 1

    # 5. Verify all operational tables are completely empty
    post_preview = collect_reset_preview(db_session)
    for tbl, cnt in post_preview["purge_counts"].items():
        assert cnt == 0, f"Expected {tbl} to be empty after reset, got {cnt}"

    # 6. Verify Catalog, Users, and Initial Opening Stock are strictly intact
    assert db_session.query(Product).count() == baseline_product_count
    assert db_session.query(Product).filter_by(id=p1.id).first().unit_price == 1200.0
    assert db_session.query(ProductCodeAlias).filter_by(external_code="POS-AMX-01").count() == 1
    assert db_session.query(User).count() == baseline_user_count
    kept_custom_user = db_session.query(User).filter_by(username="custom.ops").first()
    assert kept_custom_user is not None and kept_custom_user.email == "custom.ops@example.com"

    kept_wh = db_session.query(Warehouse).filter_by(id=mulemba.id).first()
    assert kept_wh.opening_stock_locked is True
    assert kept_wh.opening_stock_date == opening_date
    kept_os = db_session.query(WarehouseOpeningStock).filter_by(warehouse_id=mulemba.id, product_id=p1.id).first()
    assert kept_os is not None and kept_os.total_units == expected_opening_total
    assert kept_os.display_qty == 5
    assert db_session.query(WarehouseOpeningStockLot).count() == 1
    assert db_session.query(WarehouseOpeningStockAuditLog).count() == 1

    # 7. Verify fresh post-reset startup behavior via API endpoints
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    # Monthly Inventory is CLOSED & Floor counting is locked
    cs_res = client.get(f"/api/v1/counts/cycle-status?warehouse_id={mulemba.id}", headers=sa_headers)
    assert cs_res.status_code == 200
    assert cs_res.json()["is_open"] is False

    # Opening Stock status shows lock intact & finalized history = False
    os_status = client.get("/api/v1/opening-stock/status", headers=sa_headers)
    assert os_status.status_code == 200
    m_status = next(w for w in os_status.json()["warehouses"] if w["warehouse_id"] == mulemba.id)
    assert m_status["opening_stock_locked"] is True
    assert m_status["total_opening_units"] == expected_opening_total
    assert m_status["has_finalized_history"] is False

    # Daily Approx automatically carries preserved Opening Stock + Display Qty
    fresh_sess = get_or_create_session(db_session, mulemba.id, date.today())
    fresh_rec = (
        db_session.query(DailyReconciliationRecord)
        .filter_by(session_id=fresh_sess.id, product_id=p1.id)
        .first()
    )
    assert fresh_rec.opening_stock == expected_opening_total
    assert fresh_rec.display_count == 5
    assert fresh_rec.arrivals_qty == 0
    assert fresh_rec.sales_qty == 0

    # Dashboard summary, Near Expiry FEFO (120d lot falls in 8M), Stock Runway & HQ Master Stock all work cleanly
    dash_sum = client.get(f"/api/v1/dashboard/summary?warehouse_id={mulemba.id}", headers=sa_headers)
    assert dash_sum.status_code == 200
    assert dash_sum.json()["total_sales_units"] == 0
    assert dash_sum.json()["pending_transfers"] == 0
    assert dash_sum.json()["sales_uploaded_count"] == 0

    near_exp = client.get(f"/api/v1/dashboard/near-expiry?months=8&warehouse_id={mulemba.id}", headers=sa_headers)
    assert near_exp.status_code == 200
    assert near_exp.json()["tier_counts"]["total"] >= 1
    assert any(it["batch_number"] == "OPEN-LOT-01" for it in near_exp.json()["consolidated_items"])

    runway = client.get(f"/api/v1/dashboard/stock-runway?warehouse_id={mulemba.id}", headers=sa_headers)
    assert runway.status_code == 200

    reports_wh = client.get("/api/v1/reports/warehouses", headers=sa_headers)
    assert reports_wh.status_code == 200

    hq_master = client.get("/api/v1/hq/master-inventory", headers=sa_headers)
    assert hq_master.status_code == 200
    hq_p1 = next(r for r in hq_master.json()["records"] if r["product_id"] == p1.id)
    assert hq_p1["mulemba_stock"] == expected_opening_total
    assert hq_p1["total_sales_today"] == 0

    # Starting a fresh Monthly Inventory cycle inherits preserved Opening Stock + Display Qty
    start_res = client.post(
        "/api/v1/inventory-cycles/start",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "cycle_month": date.today().strftime("%Y-%m")},
    )
    assert start_res.status_code == 200, start_res.text
    started_cycle = db_session.query(MonthlyInventoryCycle).filter_by(warehouse_id=mulemba.id, status="ACTIVE").first()
    started_item = db_session.query(MonthlyInventoryItem).filter_by(cycle_id=started_cycle.id, product_id=p1.id).first()
    assert started_item.opening_stock == expected_opening_total
    assert started_item.display_count == 5
    assert started_item.carton_count == 0
    assert started_item.loose_count == 0


def test_reset_keep_api_logs_preserves_api_logs(db_session):
    """Verifies `--keep-api-logs` leaves ApiLog entries untouched while clearing operations."""
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()

    sess = get_or_create_session(db_session, mulemba.id, date.today())
    log = ApiLog(
        request_id="req-keep-1",
        message="Keep me log",
        level="INFO",
    )
    sales_log = SalesUploadLog(
        warehouse_id=mulemba.id,
        upload_type="DAILY",
        target_date=date.today(),
        filename="keep_test.xls",
        uploaded_by=sa.id,
    )
    db_session.add_all([log, sales_log])
    db_session.commit()

    deleted = execute_reset(db_session, keep_api_logs=True)
    assert "api_logs" not in deleted
    assert db_session.query(InventorySession).count() == 0
    assert db_session.query(SalesUploadLog).count() == 0
    assert db_session.query(ApiLog).filter_by(request_id="req-keep-1").count() == 1

