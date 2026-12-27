from datetime import date, timedelta
from app.models.entities import (
    Warehouse,
    Role,
    User,
    Product,
    InventorySession,
    DailyReconciliationRecord,
    PhysicalCount,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    ShipmentArrival,
    ShipmentArrivalItem,
    WarehouseOpeningStock,
    SalesUploadLog,
    DashboardTile,
    TileRolePermission,
)
from app.db.init_db import ensure_feature_tiles
from tests.conftest import make_auth_headers


def test_monthly_locked_discrepancies_across_dashboard_alerts_and_hq(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()
    p_pcm = db_session.query(Product).filter(Product.sku == "SKU-PCM-100").first()
    p_ibu = db_session.query(Product).filter(Product.sku == "SKU-IBU-400").first()

    today = date.today()
    headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)

    # 1. Active post-reset / daily operational session where floor counting is NOT active (physical_stock = 0)
    daily_sess = InventorySession(
        warehouse_id=mulemba.id,
        audit_date=today,
        status="UNDER_PROCESS",
    )
    db_session.add(daily_sess)
    db_session.flush()
    db_session.add_all([
        DailyReconciliationRecord(
            session_id=daily_sess.id,
            product_id=p_amx.id,
            opening_stock=240,
            required_stock=240,
            physical_stock=0,
            difference=-240,
        ),
        DailyReconciliationRecord(
            session_id=daily_sess.id,
            product_id=p_pcm.id,
            opening_stock=100,
            required_stock=100,
            physical_stock=0,
            difference=-100,
        ),
        DailyReconciliationRecord(
            session_id=daily_sess.id,
            product_id=p_ibu.id,
            opening_stock=50,
            required_stock=50,
            physical_stock=0,
            difference=-50,
        ),
    ])
    db_session.commit()

    # Before any COMPLETED monthly cycle: zero discrepancies everywhere despite uncounted daily physical_stock=0
    dash_summary = client.get(
        f"/api/v1/dashboard/summary?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert dash_summary.status_code == 200
    assert dash_summary.json()["discrepancy_count"] == 0
    assert dash_summary.json()["accuracy_pct"] == 100.0
    assert dash_summary.json()["monthly_cycle_active"] is False

    dash_disc = client.get(
        f"/api/v1/dashboard/discrepancies?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert dash_disc.status_code == 200
    assert dash_disc.json()["total_discrepancies"] == 0

    alerts_diff = client.get(
        f"/api/v1/alerts/differences?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert alerts_diff.status_code == 200
    assert alerts_diff.json()["total_discrepancies"] == 0

    # 2. Add COMPLETED Monthly Cycle with a single real audit variance (-24 on SKU-AMX-500)
    cycle = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month=today.strftime("%Y-%m"),
        period_start_date=today - timedelta(days=15),
        period_end_date=today - timedelta(days=1),
        cycle_code=f"INV-MULEMBA-{today.strftime('%Y%m')}-01",
        status="COMPLETED",
        started_by=sa.id,
        stopped_by=sa.id,
    )
    db_session.add(cycle)
    db_session.flush()
    db_session.add_all([
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_amx.id,
            opening_stock=240,
            book_stock=240,
            carton_count=9,
            loose_count=0,
            display_count=0,
            physical_stock=216,
            variance=-24,
        ),
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_pcm.id,
            opening_stock=100,
            book_stock=100,
            physical_stock=100,
            variance=0,
        ),
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_ibu.id,
            opening_stock=50,
            book_stock=50,
            physical_stock=50,
            variance=0,
        ),
    ])
    db_session.commit()

    # Dashboard summary, Dashboard discrepancies, Alerts Differences, and HQ Master Stock MUST lock to INV-... variance (-24)
    dash_summary_2 = client.get(
        f"/api/v1/dashboard/summary?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert dash_summary_2.status_code == 200
    s2 = dash_summary_2.json()
    assert s2["discrepancy_count"] == 1
    assert s2["completed_cycle_codes"] == [cycle.cycle_code]
    assert s2["accuracy_pct"] < 100.0

    dash_disc_2 = client.get(
        f"/api/v1/dashboard/discrepancies?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert dash_disc_2.status_code == 200
    d2 = dash_disc_2.json()
    assert d2["total_discrepancies"] == 1
    assert d2["cycle_code"] == cycle.cycle_code
    assert d2["items"][0]["sku"] == "SKU-AMX-500"
    assert d2["items"][0]["difference"] == -24

    alerts_2 = client.get(
        f"/api/v1/alerts/differences?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert alerts_2.status_code == 200
    a2 = alerts_2.json()
    assert a2["total_discrepancies"] == 1
    assert a2["items"][0]["cycle_code"] == cycle.cycle_code
    assert a2["items"][0]["difference"] == -24

    hq_master = client.get(
        f"/api/v1/hq/master-inventory?target_date={today.isoformat()}",
        headers=headers,
    )
    assert hq_master.status_code == 200
    amx_row = next(r for r in hq_master.json()["records"] if r["sku"] == "SKU-AMX-500")
    assert amx_row["net_difference"] == -24

    hq_status = client.get(
        f"/api/v1/hq/warehouse-status?target_date={today.isoformat()}",
        headers=headers,
    )
    assert hq_status.status_code == 200
    status_payload = hq_status.json()
    wh_list = status_payload["warehouses"] if isinstance(status_payload, dict) else status_payload
    mulemba_stat = next(w for w in wh_list if w["warehouse_id"] == mulemba.id)
    assert mulemba_stat["discrepancies_count"] == 1


def test_monthly_expiries_propagate_and_deplete_post_cycle(client, db_session):
    ensure_feature_tiles(db_session)
    lobito = db_session.query(Warehouse).filter(Warehouse.code == "LOBITO").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()
    p_pcm = db_session.query(Product).filter(Product.sku == "SKU-PCM-100").first()
    p_ibu = db_session.query(Product).filter(Product.sku == "SKU-IBU-400").first()

    today = date.today()
    cycle_end = today - timedelta(days=2)
    near_exp = today + timedelta(days=30)
    later_exp = today + timedelta(days=180)
    ibu_exp = today + timedelta(days=60)
    headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)

    # Un-expiried Initial Opening Stock
    db_session.add(
        WarehouseOpeningStock(
            warehouse_id=lobito.id,
            product_id=p_amx.id,
            opening_date=today - timedelta(days=30),
            carton_qty=12,
            loose_qty=0,
            display_qty=0,
            total_units=288,
            entered_by=sa.id,
        )
    )

    # Completed Monthly Cycle recording:
    # - AMX via rectified_carton_lots (BAT-NEAR 48u + BAT-LATER 240u)
    # - IBU via counting staff PhysicalCount.expiry_date (unrectified: 2 ctns * 50 = 100u)
    cycle = MonthlyInventoryCycle(
        warehouse_id=lobito.id,
        cycle_month=cycle_end.strftime("%Y-%m"),
        period_start_date=today - timedelta(days=20),
        period_end_date=cycle_end,
        cycle_code=f"INV-LOBITO-{cycle_end.strftime('%Y%m')}-01",
        status="COMPLETED",
        started_by=sa.id,
        stopped_by=sa.id,
    )
    db_session.add(cycle)
    db_session.flush()
    db_session.add_all([
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_amx.id,
            opening_stock=288,
            book_stock=288,
            carton_count=12,
            loose_count=0,
            display_count=0,
            physical_stock=288,
            variance=0,
            is_rectified=True,
            rectified_carton_lots=[
                {"cartons": 2, "expiry_date": near_exp.isoformat(), "batch_number": "BAT-NEAR"},
                {"cartons": 10, "expiry_date": later_exp.isoformat(), "batch_number": "BAT-LATER"},
            ],
        ),
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_ibu.id,
            opening_stock=100,
            book_stock=100,
            carton_count=2,
            loose_count=0,
            display_count=0,
            physical_stock=100,
            variance=0,
            is_rectified=False,
        ),
        MonthlyInventoryItem(
            cycle_id=cycle.id,
            product_id=p_pcm.id,
            opening_stock=55,
            book_stock=55,
            carton_count=1,
            loose_count=7,
            display_count=0,
            physical_stock=55,
            variance=0,
            is_rectified=True,
            rectified_carton_lots=[
                {"cartons": 1, "expiry_date": later_exp.strftime("%Y-%m")},
            ],
            rectified_loose_lots=None,
        ),
    ])

    cycle_sess = InventorySession(
        warehouse_id=lobito.id,
        audit_date=cycle_end,
        status="INVENTORY_DONE",
    )
    db_session.add(cycle_sess)
    db_session.flush()
    db_session.add_all([
        PhysicalCount(
            session_id=cycle_sess.id,
            monthly_cycle_id=cycle.id,
            product_id=p_ibu.id,
            submitted_by=sa.id,
            count_type="CARTON",
            quantity=2,
            expiry_date=ibu_exp,
        ),
        PhysicalCount(
            session_id=cycle_sess.id,
            monthly_cycle_id=cycle.id,
            product_id=p_pcm.id,
            submitted_by=sa.id,
            count_type="LOOSE",
            quantity=7,
            expiry_date=ibu_exp,
        ),
    ])

    # Post-cycle daily session on yesterday with 24 units sold on AMX (depletes BAT-NEAR 48 -> 24)
    post_sess = InventorySession(
        warehouse_id=lobito.id,
        audit_date=today - timedelta(days=1),
        status="INVENTORY_DONE",
    )
    db_session.add(post_sess)
    db_session.flush()
    db_session.add(
        DailyReconciliationRecord(
            session_id=post_sess.id,
            product_id=p_amx.id,
            opening_stock=288,
            sales_qty=24,
            required_stock=264,
            physical_stock=264,
            difference=0,
            is_physical_reset=False,
        )
    )
    db_session.commit()

    # Check Daily Book Stock sheet shows both rectified lots + unrectified PhysicalCount lot
    sheet_res = client.get(
        f"/api/v1/reconciliation/sheet?warehouse_id={lobito.id}&target_date={today.isoformat()}",
        headers=headers,
    )
    assert sheet_res.status_code == 200
    amx = next(r for r in sheet_res.json()["records"] if r["sku"] == "SKU-AMX-500")
    lots = {l["expiry_date"]: l["remaining_units"] for l in amx["expiry_lots"]}
    assert lots.get(near_exp.isoformat()) == 24
    assert lots.get(later_exp.isoformat()) == 240

    ibu = next(r for r in sheet_res.json()["records"] if r["sku"] == "SKU-IBU-400")
    assert any(l["expiry_date"] == ibu_exp.isoformat() and l["remaining_units"] == 100 for l in ibu["expiry_lots"])

    pcm = next(r for r in sheet_res.json()["records"] if r["sku"] == "SKU-PCM-100")
    assert any(l["remaining_units"] == 48 for l in pcm["expiry_lots"])
    assert any(l["expiry_date"] == ibu_exp.isoformat() and l["remaining_units"] == 7 for l in pcm["expiry_lots"])

    # Check Dashboard Near Expiry & Alerts Near Expiry both surface BAT-NEAR and IBU counting-staff expiry
    dash_exp = client.get(f"/api/v1/dashboard/near-expiry?warehouse_id={lobito.id}", headers=headers)
    assert dash_exp.status_code == 200
    assert any(
        item["sku"] == "SKU-AMX-500" and item["remaining_units"] == 24
        for item in dash_exp.json()["consolidated_items"]
    )
    assert any(
        item["sku"] == "SKU-IBU-400" and item["remaining_units"] == 100
        for item in dash_exp.json()["consolidated_items"]
    )

    alert_exp = client.get(f"/api/v1/alerts/near-expiry?warehouse_id={lobito.id}", headers=headers)
    assert alert_exp.status_code == 200
    assert any(item["sku"] == "SKU-AMX-500" and item["remaining_units"] == 24 for item in alert_exp.json()["items"])
    assert any(item["sku"] == "SKU-IBU-400" and item["remaining_units"] == 100 for item in alert_exp.json()["items"])


def test_daily_book_stock_alphabetical_order_detailed_views_and_rbac(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    hq = db_session.query(User).filter(User.username == "hq.test").first()
    sup = db_session.query(User).filter(User.username == "supervisor.mulemba").first()

    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()
    p_pcm = db_session.query(Product).filter(Product.sku == "SKU-PCM-100").first()
    p_ibu = db_session.query(Product).filter(Product.sku == "SKU-IBU-400").first()

    today = date.today()
    headers_hq = make_auth_headers(hq.username, "HQ_ADMIN", hq.id, None)
    headers_sup = make_auth_headers(sup.username, "SUPERVISOR", sup.id, mulemba.id)

    # Seed Mulemba high surplus & 0 sales for AMX, plus Ibuprofen stock=0 (test alphabetical sorting)
    m_sess = InventorySession(warehouse_id=mulemba.id, audit_date=today, status="UNDER_PROCESS")
    p_sess = InventorySession(warehouse_id=palanca.id, audit_date=today, status="UNDER_PROCESS")
    db_session.add_all([m_sess, p_sess])
    db_session.flush()

    db_session.add_all([
        DailyReconciliationRecord(session_id=m_sess.id, product_id=p_ibu.id, opening_stock=0, required_stock=0),
        DailyReconciliationRecord(session_id=m_sess.id, product_id=p_pcm.id, opening_stock=100, required_stock=100),
        DailyReconciliationRecord(session_id=m_sess.id, product_id=p_amx.id, opening_stock=600, required_stock=600, sales_qty=0),
        DailyReconciliationRecord(session_id=p_sess.id, product_id=p_amx.id, opening_stock=120, required_stock=40, sales_qty=80),
        DailyReconciliationRecord(session_id=p_sess.id, product_id=p_pcm.id, opening_stock=10, required_stock=10),
        DailyReconciliationRecord(session_id=p_sess.id, product_id=p_ibu.id, opening_stock=0, required_stock=0),
    ])

    # Add a Sea Arrival on today at Mulemba for AMX to verify day_movements
    arr = ShipmentArrival(
        warehouse_id=mulemba.id,
        shipment_number="SEA-TEST-01",
        arrival_type="SEA_SHIPMENT",
        freight_type="CONTAINER",
        container_number="CONT-99",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(arr)
    db_session.flush()
    db_session.add(
        ShipmentArrivalItem(
            arrival_id=arr.id,
            product_id=p_amx.id,
            batch_number="BAT-SEA-1",
            expiry_date=today + timedelta(days=365),
            total_cartons=5,
            total_units=120,
            cartons_received=5,
            units_received=120,
        )
    )
    db_session.add(
        SalesUploadLog(
            upload_type="DAILY",
            warehouse_id=palanca.id,
            target_date=today,
            filename="palanca_sales.xlsx",
            uploaded_by=sa.id,
            total_rows=1,
            matched_rows=1,
            unmatched_rows=0,
            total_units_sold=80,
            total_sales_amount=96000.0,
        )
    )
    db_session.commit()

    # 1. Strict alphabetical order regardless of 0-balance rows
    res_alpha = client.get(
        f"/api/v1/reconciliation/sheet?warehouse_id={mulemba.id}&target_date={today.isoformat()}",
        headers=headers_sup,
    )
    assert res_alpha.status_code == 200
    names = [r["product_name"] for r in res_alpha.json()["records"]]
    assert names == ["Amoxicillin 500mg", "Ibuprofen 400mg", "Paracetamol Syrup 100ml"]

    # 2. HQ_ADMIN Consolidated Detailed view returns warehouse_breakdown + rebalance_hint (MULEMBA -> PALANCA)
    res_all_det = client.get(
        f"/api/v1/reconciliation/sheet?warehouse_id=ALL&target_date={today.isoformat()}&include_details=true",
        headers=headers_hq,
    )
    assert res_all_det.status_code == 200
    payload_hq = res_all_det.json()
    assert payload_hq["can_view_cross_warehouse_demand"] is True
    amx_hq = next(r for r in payload_hq["records"] if r["sku"] == "SKU-AMX-500")
    assert len(amx_hq["warehouse_breakdown"]) == 3
    assert amx_hq["rebalance_hint"] is not None
    assert amx_hq["rebalance_hint"]["action"] == "REBALANCE"
    assert amx_hq["rebalance_hint"]["from_warehouse_code"] == "MULEMBA"
    assert amx_hq["rebalance_hint"]["to_warehouse_code"] == "PALANCA"

    # 3. SUPERVISOR does NOT have DAILY_BOOK_CROSS_WH_DEMAND by default -> no cross_warehouse_comparison/rebalance_hint,
    #    but DOES see own warehouse day_movements
    res_sup_det = client.get(
        f"/api/v1/reconciliation/sheet?warehouse_id={mulemba.id}&target_date={today.isoformat()}&include_details=true",
        headers=headers_sup,
    )
    assert res_sup_det.status_code == 200
    payload_sup = res_sup_det.json()
    assert payload_sup["can_view_cross_warehouse_demand"] is False
    amx_sup = next(r for r in payload_sup["records"] if r["sku"] == "SKU-AMX-500")
    assert amx_sup.get("cross_warehouse_comparison") is None
    assert amx_sup.get("rebalance_hint") is None
    assert any(m["kind"] == "ARRIVAL_SEA" and m["units"] == 120 for m in amx_sup["day_movements"])

    # 4. Grant DAILY_BOOK_CROSS_WH_DEMAND tile to SUPERVISOR -> cross_warehouse_comparison unlocks
    tile = db_session.query(DashboardTile).filter(DashboardTile.tile_key == "DAILY_BOOK_CROSS_WH_DEMAND").first()
    sup_role = db_session.query(Role).filter(Role.code == "SUPERVISOR").first()
    db_session.add(TileRolePermission(tile_id=tile.id, role_id=sup_role.id))
    db_session.commit()

    res_sup_granted = client.get(
        f"/api/v1/reconciliation/sheet?warehouse_id={mulemba.id}&target_date={today.isoformat()}&include_details=true",
        headers=headers_sup,
    )
    assert res_sup_granted.status_code == 200
    payload_sup_g = res_sup_granted.json()
    assert payload_sup_g["can_view_cross_warehouse_demand"] is True
    amx_sup_g = next(r for r in payload_sup_g["records"] if r["sku"] == "SKU-AMX-500")
    assert len(amx_sup_g["cross_warehouse_comparison"]) == 3
    assert amx_sup_g["rebalance_hint"]["action"] == "REBALANCE"
    assert "transfers_qty" in amx_sup_g["cross_warehouse_comparison"][0]


def test_monthly_inventory_remarks_and_differences_integration(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    sup_m = db_session.query(User).filter(User.username == "supervisor.mulemba").first()
    sup_p = db_session.query(User).filter(User.username == "supervisor.palanca").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()

    today = date.today()
    h_sa = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)
    h_sup_m = make_auth_headers(sup_m.username, "SUPERVISOR", sup_m.id, mulemba.id)
    h_sup_p = make_auth_headers(sup_p.username, "SUPERVISOR", sup_p.id, mulemba.id + 1)

    cyc = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month=today.strftime("%Y-%m"),
        period_start_date=today - timedelta(days=5),
        period_end_date=today,
        cycle_code=f"INV-MUL-REM-{today.strftime('%Y%m')}-01",
        status="ACTIVE",
        started_by=sa.id,
    )
    db_session.add(cyc)
    db_session.flush()
    m_item = MonthlyInventoryItem(
        cycle_id=cyc.id,
        product_id=p_amx.id,
        opening_stock=240,
        book_stock=240,
        physical_stock=216,
        variance=-24,
    )
    db_session.add(m_item)
    db_session.commit()

    # Cross-warehouse supervisor rejected (403); own-warehouse supervisor allowed (200)
    r_deny = client.put(
        f"/api/v1/inventory-cycles/{cyc.id}/items/{m_item.id}/remarks",
        json={"remarks": "Wrong WH"},
        headers=h_sup_p,
    )
    assert r_deny.status_code == 403

    r_ok = client.put(
        f"/api/v1/inventory-cycles/{cyc.id}/items/{m_item.id}/remarks",
        json={"remarks": "1 damaged carton during audit"},
        headers=h_sup_m,
    )
    assert r_ok.status_code == 200
    assert r_ok.json()["remarks"] == "1 damaged carton during audit"

    # Complete cycle and confirm Product Differences surfaces remark & marks Documented
    cyc.status = "COMPLETED"
    cyc.stopped_by = sa.id
    db_session.commit()

    diff_res = client.get(f"/api/v1/alerts/differences?warehouse_id={mulemba.id}", headers=h_sa)
    assert diff_res.status_code == 200
    amx_diff = next(d for d in diff_res.json()["items"] if d["sku"] == "SKU-AMX-500")
    assert amx_diff["remarks"] == "1 damaged carton during audit"
    assert amx_diff["status"] == "Documented"

    # Completed cycle remarks restricted to SUPER_ADMIN only
    r_sup_comp = client.put(
        f"/api/v1/inventory-cycles/{cyc.id}/items/{m_item.id}/remarks",
        json={"remarks": "Attempt by supervisor"},
        headers=h_sup_m,
    )
    assert r_sup_comp.status_code == 403

    r_sa_comp = client.put(
        f"/api/v1/inventory-cycles/{cyc.id}/items/{m_item.id}/remarks",
        json={"remarks": "Verified write-off by HQ"},
        headers=h_sa,
    )
    assert r_sa_comp.status_code == 200
    diff_res2 = client.get(f"/api/v1/alerts/differences?warehouse_id={mulemba.id}", headers=h_sa)
    amx_diff2 = next(d for d in diff_res2.json()["items"] if d["sku"] == "SKU-AMX-500")
    assert amx_diff2["remarks"] == "Verified write-off by HQ"


def test_near_expiry_merges_same_batch_and_expiry_while_keeping_distinct_lots_separate(client, db_session):
    ensure_feature_tiles(db_session)
    lobito = db_session.query(Warehouse).filter(Warehouse.code == "LOBITO").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()

    today = date.today()
    exp_same = today + timedelta(days=90)
    exp_other = today + timedelta(days=150)
    h_sa = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)

    cyc = MonthlyInventoryCycle(
        warehouse_id=lobito.id,
        cycle_month=today.strftime("%Y-%m"),
        period_start_date=today - timedelta(days=10),
        period_end_date=today - timedelta(days=1),
        cycle_code=f"INV-LOB-MERGE-{today.strftime('%Y%m')}-01",
        status="COMPLETED",
        started_by=sa.id,
        stopped_by=sa.id,
    )
    db_session.add(cyc)
    db_session.flush()
    db_session.add(
        MonthlyInventoryItem(
            cycle_id=cyc.id,
            product_id=p_amx.id,
            opening_stock=82,
            book_stock=82,
            carton_count=3,
            loose_count=10,
            physical_stock=82,
            variance=0,
            is_rectified=True,
            rectified_carton_lots=[
                {"cartons": 2, "expiry_date": exp_same.isoformat()},
                {"cartons": 1, "expiry_date": exp_other.isoformat()},
            ],
            rectified_loose_lots=[
                {"loose": 10, "expiry_date": exp_same.isoformat()},
            ],
        )
    )

    # Also add a post-cycle arrival with a distinct batch_number on exp_same -> must remain separate!
    arr = ShipmentArrival(
        warehouse_id=lobito.id,
        shipment_number="SEA-MERGE-1",
        arrival_type="SEA_SHIPMENT",
        freight_type="CONTAINER",
        container_number="CONT-M1",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(arr)
    db_session.flush()
    db_session.add(
        ShipmentArrivalItem(
            arrival_id=arr.id,
            product_id=p_amx.id,
            batch_number="BAT-DISTINCT-99",
            expiry_date=exp_same,
            total_cartons=1,
            total_units=24,
            cartons_received=1,
            units_received=24,
        )
    )
    db_session.commit()

    dash_exp = client.get(f"/api/v1/dashboard/near-expiry?months=8&warehouse_id={lobito.id}", headers=h_sa)
    assert dash_exp.status_code == 200
    amx_entries = [i for i in dash_exp.json()["consolidated_items"] if i["sku"] == "SKU-AMX-500"]
    # Expect 3 entries total (NOT 4!):
    #  1) MONTHLY-... exp_same merged: 2*24 + 10 = 58 units
    #  2) BAT-DISTINCT-99 exp_same: 24 units (distinct batch_number!)
    #  3) MONTHLY-... exp_other: 24 units (distinct expiry_date!)
    assert len(amx_entries) == 3, amx_entries
    by_batch_exp = {(e["batch_number"], e["expiry_date"]): e["remaining_units"] for e in amx_entries}
    assert by_batch_exp[(f"MONTHLY-{cyc.cycle_month}", exp_same.isoformat())] == 58
    assert by_batch_exp[("BAT-DISTINCT-99", exp_same.isoformat())] == 24
    assert by_batch_exp[(f"MONTHLY-{cyc.cycle_month}", exp_other.isoformat())] == 24
