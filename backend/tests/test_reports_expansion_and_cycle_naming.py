from datetime import date, timedelta
from app.models.entities import (
    Warehouse,
    User,
    Product,
    InventorySession,
    DailyReconciliationRecord,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    ShipmentArrival,
    ShipmentArrivalItem,
    SalesUploadLog,
    ApiLog,
)
from app.db.init_db import ensure_feature_tiles
from app.db.rename_monthly_cycle_codes import plan_and_execute_cycle_code_renames
from tests.conftest import make_auth_headers


def test_cycle_code_ddmmyyyy_naming_and_transactional_rename(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)

    # 1. Start cycle with period_end_date=2026-12-26 -> expects INV-MULEMBA-26122026-01
    r1 = client.post(
        "/api/v1/inventory-cycles/start",
        headers=headers,
        json={
            "warehouse_id": mulemba.id,
            "cycle_month": "2026-12",
            "period_start_date": "2026-11-30",
            "period_end_date": "2026-12-26",
        },
    )
    assert r1.status_code == 200, r1.text
    cycles = r1.json()["started_cycles"]
    assert len(cycles) == 1
    assert cycles[0] == "INV-MULEMBA-26122026-01"

    # Complete that cycle and start a second cycle ending on the same date -> sequence increments to -02
    stop_res = client.post(
        "/api/v1/inventory-cycles/stop",
        headers=headers,
        json={"warehouse_id": mulemba.id, "notes": "Complete first cycle"},
    )
    assert stop_res.status_code == 200, stop_res.text

    r2 = client.post(
        "/api/v1/inventory-cycles/start",
        headers=headers,
        json={
            "warehouse_id": mulemba.id,
            "cycle_month": "2026-12",
            "period_start_date": "2026-11-30",
            "period_end_date": "2026-12-26",
        },
    )
    assert r2.status_code == 200, r2.text
    assert r2.json()["started_cycles"][0] == "INV-MULEMBA-26122026-02"

    # 2. Seed a legacy YYYYMM cycle on Palanca + linked closing daily session
    legacy_cycle = MonthlyInventoryCycle(
        warehouse_id=palanca.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 11, 30),
        period_end_date=date(2026, 12, 26),
        cycle_code="INV-PALANCA-202612-01",
        status="COMPLETED",
        started_by=sa.id,
    )
    db_session.add(legacy_cycle)
    db_session.flush()
    linked_sess = InventorySession(
        warehouse_id=palanca.id,
        audit_date=date(2026, 12, 26),
        status="INVENTORY_DONE",
        audit_cycle_number="INV-PALANCA-202612-01",
    )
    db_session.add(linked_sess)
    db_session.commit()

    # Dry-run should preview without modifying DB
    dry = plan_and_execute_cycle_code_renames(db_session, confirm=False)
    assert any(
        p["old_code"] == "INV-PALANCA-202612-01" and p["new_code"] == "INV-PALANCA-26122026-01"
        for p in dry["planned_changes"]
    )
    db_session.refresh(legacy_cycle)
    db_session.refresh(linked_sess)
    assert legacy_cycle.cycle_code == "INV-PALANCA-202612-01"
    assert linked_sess.audit_cycle_number == "INV-PALANCA-202612-01"

    # Confirm execution should rename cycle_code, sync linked session, and write ApiLog
    done = plan_and_execute_cycle_code_renames(db_session, confirm=True)
    assert done["total_sessions_affected"] >= 1
    db_session.refresh(legacy_cycle)
    db_session.refresh(linked_sess)
    assert legacy_cycle.cycle_code == "INV-PALANCA-26122026-01"
    assert linked_sess.audit_cycle_number == "INV-PALANCA-26122026-01"
    log_row = (
        db_session.query(ApiLog)
        .filter(ApiLog.file_name == "rename_monthly_cycle_codes.py")
        .first()
    )
    assert log_row is not None


def test_supervisor_blocked_from_detailed_daily_book_stock_and_all_reports(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    sup = db_session.query(User).filter(User.username == "supervisor.mulemba").first()

    sup_headers = make_auth_headers(sup.username, "SUPERVISOR", sup.id, mulemba.id)
    sa_headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)
    today_str = str(date.today())

    # Even if client passes include_details=true, Supervisor must NOT get cross-warehouse or detailed metrics
    res_sup = client.get(
        f"/api/v1/reconciliation/sheet?target_date={today_str}&warehouse_id={mulemba.id}&include_details=true",
        headers=sup_headers,
    )
    assert res_sup.status_code == 200, res_sup.text
    payload_sup = res_sup.json()
    assert payload_sup["can_view_cross_warehouse_demand"] is False
    assert all("warehouse_breakdown" not in it for it in payload_sup["records"])
    assert all("sales_velocity_30d" not in it for it in payload_sup["records"])

    # Super Admin calling include_details=true DOES get detailed metrics
    res_sa = client.get(
        f"/api/v1/reconciliation/sheet?target_date={today_str}&warehouse_id=ALL&include_details=true",
        headers=sa_headers,
    )
    assert res_sa.status_code == 200, res_sa.text
    assert len(res_sa.json()["records"]) >= 3

    # Supervisor blocked from ALL reports and from another warehouse's reports
    for url in [
        "/api/v1/reports/ALL/monthly-sales",
        "/api/v1/reports/ALL/monthly-stock-summary",
        "/api/v1/reports/ALL/expiries",
        f"/api/v1/reports/{palanca.id}/monthly-sales",
        f"/api/v1/reports/{palanca.id}/monthly-stock-summary",
        f"/api/v1/reports/{palanca.id}/expiries",
    ]:
        r = client.get(url, headers=sup_headers)
        assert r.status_code == 403, f"Expected 403 on {url}, got {r.status_code}"


def test_all_6_reports_endpoints_and_multi_warehouse_breakdowns(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    hq = db_session.query(User).filter(User.username == "hq.test").first()
    sup = db_session.query(User).filter(User.username == "supervisor.mulemba").first()

    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()
    p_pcm = db_session.query(Product).filter(Product.sku == "SKU-PCM-100").first()
    p_ibu = db_session.query(Product).filter(Product.sku == "SKU-IBU-400").first()

    sa_headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)
    hq_headers = make_auth_headers(hq.username, "HQ_ADMIN", hq.id, None)
    sup_headers = make_auth_headers(sup.username, "SUPERVISOR", sup.id, mulemba.id)

    # 1. Seed daily sales on two dates in 2026-12 across Mulemba & Palanca
    d1, d2 = date(2026, 12, 10), date(2026, 12, 15)
    s_m1 = InventorySession(warehouse_id=mulemba.id, audit_date=d1, status="UNDER_PROCESS")
    s_m2 = InventorySession(warehouse_id=mulemba.id, audit_date=d2, status="UNDER_PROCESS")
    s_p1 = InventorySession(warehouse_id=palanca.id, audit_date=d1, status="UNDER_PROCESS")
    db_session.add_all([s_m1, s_m2, s_p1])
    db_session.flush()

    db_session.add_all([
        DailyReconciliationRecord(session_id=s_m1.id, product_id=p_amx.id, sales_qty=20, opening_stock=100, required_stock=80),
        DailyReconciliationRecord(session_id=s_m1.id, product_id=p_ibu.id, sales_qty=10, opening_stock=50, required_stock=40),
        DailyReconciliationRecord(session_id=s_m2.id, product_id=p_amx.id, sales_qty=15, opening_stock=80, required_stock=65),
        DailyReconciliationRecord(session_id=s_p1.id, product_id=p_amx.id, sales_qty=5, opening_stock=30, required_stock=25),
        SalesUploadLog(
            upload_type="DAILY",
            warehouse_id=mulemba.id,
            target_date=d1,
            filename="sales_dec10.xlsx",
            uploaded_by=sa.id,
            total_rows=2,
            matched_rows=2,
            unmatched_rows=0,
            total_units_sold=30,
        ),
    ])

    # 2. Seed completed monthly cycles for Mulemba & Palanca
    cyc_m = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 11, 30),
        period_end_date=date(2026, 12, 26),
        cycle_code="INV-MULEMBA-26122026-01",
        status="COMPLETED",
        started_by=sa.id,
    )
    cyc_p = MonthlyInventoryCycle(
        warehouse_id=palanca.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 11, 30),
        period_end_date=date(2026, 12, 26),
        cycle_code="INV-PALANCA-26122026-01",
        status="COMPLETED",
        started_by=sa.id,
    )
    db_session.add_all([cyc_m, cyc_p])
    db_session.flush()
    db_session.add_all([
        MonthlyInventoryItem(cycle_id=cyc_m.id, product_id=p_amx.id, opening_stock=100, sales_qty=35, book_stock=65, carton_count=2, loose_count=17, physical_stock=65, variance=0),
        MonthlyInventoryItem(cycle_id=cyc_m.id, product_id=p_ibu.id, opening_stock=50, sales_qty=10, book_stock=40, carton_count=0, loose_count=40, physical_stock=40, variance=0),
        MonthlyInventoryItem(cycle_id=cyc_p.id, product_id=p_amx.id, opening_stock=30, sales_qty=5, book_stock=25, carton_count=1, loose_count=1, physical_stock=25, variance=0),
    ])

    # 3. Seed FEFO expiry arrivals (with positive balance after cycle)
    today = date.today()
    arr_m = ShipmentArrival(
        warehouse_id=mulemba.id,
        arrival_type="SEA_SHIPMENT",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    arr_p = ShipmentArrival(
        warehouse_id=palanca.id,
        arrival_type="AIR_FREIGHT",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add_all([arr_m, arr_p])
    db_session.flush()
    db_session.add_all([
        ShipmentArrivalItem(
            arrival_id=arr_m.id,
            product_id=p_amx.id,
            batch_number="B-NEAR-01",
            expiry_date=today + timedelta(days=20),
            total_cartons=2,
            total_units=48,
            cartons_received=2,
            units_received=48,
        ),
        ShipmentArrivalItem(
            arrival_id=arr_p.id,
            product_id=p_pcm.id,
            batch_number="B-OK-02",
            expiry_date=today + timedelta(days=220),
            total_cartons=1,
            total_units=48,
            cartons_received=1,
            units_received=48,
        ),
    ])
    db_session.commit()

    # Check Report 1 (Consolidated Physical Monthly Sheet includes per-warehouse sheets)
    r_phys_all = client.get("/api/v1/reports/ALL/physical-inventories/2026-12/sheet", headers=hq_headers)
    assert r_phys_all.status_code == 200, r_phys_all.text
    d_phys = r_phys_all.json()
    assert len(d_phys["warehouse_sheets"]) == 2
    assert {w["warehouse_code"] for w in d_phys["warehouse_sheets"]} == {"MULEMBA", "PALANCA"}

    # Check Report 2 (Net Monthly ALL includes warehouse_breakdowns)
    r_net_all = client.get("/api/v1/reports/ALL/net-inventory?year=2026", headers=sa_headers)
    assert r_net_all.status_code == 200, r_net_all.text
    d_net = r_net_all.json()
    assert len(d_net["warehouse_breakdowns"]) == 3

    # Check Report 3 (Monthly Sales Matrix: Product | Date 1 | Date 2 | Total)
    r_sales_all = client.get("/api/v1/reports/ALL/monthly-sales?month=2026-12", headers=hq_headers)
    assert r_sales_all.status_code == 200, r_sales_all.text
    d_sales = r_sales_all.json()
    assert d_sales["dates"] == ["2026-12-10", "2026-12-15"]
    # Alphabetical check: Amoxicillin -> Ibuprofen -> Paracetamol
    assert [it["product_name"] for it in d_sales["items"]] == [
        "Amoxicillin 500mg",
        "Ibuprofen 400mg",
        "Paracetamol Syrup 100ml",
    ]
    amx_row = next(it for it in d_sales["items"] if it["sku"] == "SKU-AMX-500")
    assert amx_row["sales_by_date"]["2026-12-10"] == 25  # 20 Mulemba + 5 Palanca
    assert amx_row["sales_by_date"]["2026-12-15"] == 15
    assert amx_row["total_sales"] == 40
    assert d_sales["grand_total"] == 50  # 40 AMX + 10 IBU
    assert len(d_sales["warehouse_breakdowns"]) == 3

    # Single-warehouse Supervisor Monthly Sales succeeds on own warehouse
    r_sales_sup = client.get(f"/api/v1/reports/{mulemba.id}/monthly-sales?month=2026-12", headers=sup_headers)
    assert r_sales_sup.status_code == 200, r_sales_sup.text
    assert r_sales_sup.json()["grand_total"] == 45

    # Check Report 4 (Monthly Stock Balance Summary)
    r_sum_all = client.get("/api/v1/reports/ALL/monthly-stock-summary?year=2026", headers=sa_headers)
    assert r_sum_all.status_code == 200, r_sum_all.text
    d_sum = r_sum_all.json()
    assert len(d_sum["columns"]) == 1
    assert d_sum["columns"][0]["cycle_month"] == "2026-12"
    sum_amx = next(it for it in d_sum["items"] if it["sku"] == "SKU-AMX-500")
    assert sum_amx["balances_by_col"]["2026-12"] == 90  # 65 Mulemba + 25 Palanca
    assert len(d_sum["warehouse_breakdowns"]) == 3
    assert d_sum["warehouse_breakdowns"][0]["columns"][0]["cycle_code"] == "INV-MULEMBA-26122026-01"

    # Check Report 6 (All Expiries Report)
    r_exp_all = client.get("/api/v1/reports/ALL/expiries", headers=hq_headers)
    assert r_exp_all.status_code == 200, r_exp_all.text
    d_exp = r_exp_all.json()
    assert d_exp["summary"]["total_lots"] == 2
    assert d_exp["summary"]["critical_count"] == 1
    assert d_exp["summary"]["ok_count"] == 1
    assert d_exp["items"][0]["batch_number"] == "B-NEAR-01"  # Earliest expiry first
    assert len(d_exp["warehouse_breakdowns"]) == 3
