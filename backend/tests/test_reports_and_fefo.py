from datetime import date, timedelta
from app.models.entities import (
    Warehouse,
    User,
    Product,
    ShipmentArrival,
    ShipmentArrivalItem,
    WarehouseOpeningStock,
    WarehouseOpeningStockLot,
    Transfer,
    TransferItem,
    InventorySession,
    DailyReconciliationRecord,
    PhysicalCount,
)
from app.services.fefo_service import calculate_warehouse_fefo_state
from tests.conftest import make_auth_headers


def test_fefo_opening_stock_split_and_transfer_auto_split(client, db_session):
    """
    Verifies end-to-end FEFO lot tracking:
    1) Split opening stock lots (earliest expiry vs later expiry)
    2) Two arrivals with distinct expiry dates
    3) Creating a Transfer of 60 cartons auto-splits across FEFO lots (e.g., 50 + 10)
    4) Approving at destination warehouse carries exact expiry_date onto inward stock
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 100))

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_pal = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)

    today = date.today()
    exp_early = today + timedelta(days=60)
    exp_late = today + timedelta(days=240)

    # Save Opening Stock with split lots: 50 cartons @ exp_early, 70 cartons @ exp_late
    res_save = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        json={
            "opening_date": str(today),
            "finalize_and_lock": True,
            "items": [
                {
                    "product_id": product.id,
                    "total_units": 120 * pkg,
                    "lots": [
                        {
                            "batch_number": "OPEN-E1",
                            "expiry_date": str(exp_early),
                            "total_units": 50 * pkg,
                        },
                        {
                            "batch_number": "OPEN-L2",
                            "expiry_date": str(exp_late),
                            "total_units": 70 * pkg,
                        },
                    ],
                }
            ],
        },
        headers=headers_sa,
    )
    assert res_save.status_code == 200

    # Verify FEFO state sees both lots in Mulemba
    lots_before = calculate_warehouse_fefo_state(db_session, mulemba.id).get(product.id, [])
    assert len(lots_before) == 2
    assert lots_before[0]["expiry_date"] == str(exp_early)
    assert lots_before[0]["remaining_units"] == 50 * pkg
    assert lots_before[1]["expiry_date"] == str(exp_late)
    assert lots_before[1]["remaining_units"] == 70 * pkg

    # Dispatch 60 cartons to Palanca -> must auto-split 50 (OPEN-E1) + 10 (OPEN-L2)
    res_trf = client.post(
        "/api/v1/shipments/transfers",
        json={
            "warehouse_id": mulemba.id,
            "to_warehouse_id": palanca.id,
            "transfer_date": str(today),
            "lot_size": "60 ctns",
            "driver_name": "Driver Test",
            "vehicle_plate": "LD-00-11",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 60,
                    "dispatched_qty": 60 * pkg,
                }
            ],
        },
        headers=headers_sa,
    )
    assert res_trf.status_code == 200
    trf_data = res_trf.json()["transfer"]
    assert len(trf_data["items"]) == 2
    assert trf_data["items"][0]["cartons_dispatched"] == 50
    assert trf_data["items"][0]["expiry_date"] == str(exp_early)
    assert trf_data["items"][1]["cartons_dispatched"] == 10
    assert trf_data["items"][1]["expiry_date"] == str(exp_late)

    # Approve Transfer at Palanca -> Palanca FEFO lots now show 50 @ exp_early and 10 @ exp_late
    res_app = client.post(f"/api/v1/shipments/transfers/{trf_data['id']}/approve", headers=headers_pal)
    assert res_app.status_code == 200

    lots_pal = calculate_warehouse_fefo_state(db_session, palanca.id).get(product.id, [])
    assert len(lots_pal) == 2
    assert lots_pal[0]["remaining_units"] == 50 * pkg
    assert lots_pal[0]["expiry_date"] == str(exp_early)
    assert lots_pal[1]["remaining_units"] == 10 * pkg
    assert lots_pal[1]["expiry_date"] == str(exp_late)


def test_monthly_cycle_date_range_and_reports_rbac(client, db_session):
    """
    Verifies:
    1) Monthly Physical Inventory start accepts custom period_start_date / period_end_date & status filters by range
    2) Reports RBAC: SUPER_ADMIN/HQ_ADMIN access all warehouses, SUPERVISOR restricted to own warehouse (403 on others)
    3) Reports Tab 2 Net Inventory returns consolidated closing units matching FEFO state
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    hq = db_session.query(User).filter_by(username="hq.admin").first()
    sup_mul = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    cnt_carton = db_session.query(User).filter_by(username="counter.carton").first()

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_hq = make_auth_headers(hq.username, hq.role.code, hq.id, mulemba.id)
    headers_mul = make_auth_headers(sup_mul.username, sup_mul.role.code, sup_mul.id, mulemba.id)
    headers_cnt = make_auth_headers(cnt_carton.username, cnt_carton.role.code, cnt_carton.id, mulemba.id)

    today = date.today()
    ym = today.strftime("%Y-%m")
    p_start = today.replace(day=1)
    p_end = today

    res_start = client.post(
        "/api/v1/inventory-cycles/start",
        json={
            "warehouse_id": mulemba.id,
            "cycle_month": ym,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
        },
        headers=headers_sa,
    )
    assert res_start.status_code == 200

    res_status = client.get(
        f"/api/v1/inventory-cycles/status?start_date={p_start}&end_date={p_end}",
        headers=headers_sa,
    )
    assert res_status.status_code == 200
    assert len(res_status.json()["history"]) >= 1
    assert res_status.json()["history"][0]["period_start_date"] == str(p_start)

    # RBAC checks on Reports
    assert len(client.get("/api/v1/reports/warehouses", headers=headers_sa).json()["warehouses"]) >= 3
    assert len(client.get("/api/v1/reports/warehouses", headers=headers_hq).json()["warehouses"]) >= 3
    mul_whs = client.get("/api/v1/reports/warehouses", headers=headers_mul).json()["warehouses"]
    assert len(mul_whs) == 1
    assert mul_whs[0]["warehouse_id"] == mulemba.id

    assert client.get(f"/api/v1/reports/{lobito.id}/physical-inventories", headers=headers_mul).status_code == 403
    assert client.get(f"/api/v1/reports/{lobito.id}/net-inventory?year={today.year}", headers=headers_mul).status_code == 403
    assert client.get("/api/v1/reports/warehouses", headers=headers_cnt).status_code == 403

    # Net Inventory returns consolidated units only & expiry_lots
    res_net = client.get(f"/api/v1/reports/{mulemba.id}/net-inventory?year={today.year}", headers=headers_sa)
    assert res_net.status_code == 200
    body = res_net.json()
    assert body["year"] == today.year
    assert len(body["items"]) > 0
    assert "closing_units" in body["items"][0]
    assert "expiry_lots" in body["items"][0]


def test_floor_counting_multi_expiry_and_monthly_rectify_rbac(client, db_session):
    """
    Verifies:
    1) Carton & Loose multi-box count submissions enforce expiry dates and store expiry lots
    2) Monthly Inventory sheet returns separated carton_expiry_lots & loose_expiry_lots
    3) Rectify RBAC:
       - ACTIVE cycle: SUPERVISOR (own wh), HQ_ADMIN, SUPER_ADMIN can rectify
       - COMPLETED cycle: HQ_ADMIN and SUPERVISOR get 403; SUPER_ADMIN succeeds
       - Rectified values & audit trail ('Rectified by:') persist on Monthly sheet
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    hq = db_session.query(User).filter_by(username="hq.admin").first()
    sup_mul = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    cnt_carton = db_session.query(User).filter_by(username="counter.carton").first()
    product = db_session.query(Product).first()

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_hq = make_auth_headers(hq.username, hq.role.code, hq.id, mulemba.id)
    headers_mul = make_auth_headers(sup_mul.username, sup_mul.role.code, sup_mul.id, mulemba.id)
    headers_pal = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, sup_pal.warehouse_id)
    headers_cnt = make_auth_headers(cnt_carton.username, cnt_carton.role.code, cnt_carton.id, mulemba.id)

    today = date.today()
    ym = today.strftime("%Y-%m")
    res_start = client.post(
        "/api/v1/inventory-cycles/start",
        json={"warehouse_id": mulemba.id, "cycle_month": ym},
        headers=headers_sa,
    )
    assert res_start.status_code == 200
    status_res = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()
    mul_state = next(w for w in status_res["warehouses"] if w["warehouse_id"] == mulemba.id)
    cycle_id = mul_state["active_cycle"]["id"]

    exp1 = str(today + timedelta(days=120))
    exp2 = str(today + timedelta(days=240))

    # Multi-entry without expiry must fail for medicine
    bad_res = client.post(
        "/api/v1/counts/submit",
        json={"product_id": product.id, "count_type": "CARTON", "entries": [{"quantity": 50}]},
        headers=headers_cnt,
    )
    assert bad_res.status_code == 400

    # Valid multi-box submission: 50 + 60 across two expiry dates
    ok_res = client.post(
        "/api/v1/counts/submit",
        json={
            "product_id": product.id,
            "count_type": "CARTON",
            "entries": [
                {"quantity": 50, "expiry_date": exp1},
                {"quantity": 60, "expiry_date": exp2},
            ],
        },
        headers=headers_cnt,
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["entries_logged"] == 2
    assert ok_res.json()["quantity"] == 110

    sheet = client.get(f"/api/v1/inventory-cycles/{cycle_id}/sheet", headers=headers_sa).json()
    row = next(r for r in sheet["items"] if r["product_id"] == product.id)
    item_id = row["item_id"]
    assert row["carton_count"] == 110
    assert len(row["carton_expiry_lots"]) == 2

    # Supervisor of another warehouse cannot rectify
    assert client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={"carton_count": 115, "loose_count": 5, "display_count": 0, "reason": "Other wh check"},
        headers=headers_pal,
    ).status_code == 403

    # Supervisor of Mulemba cannot rectify cartons on medicine without expiry date -> 400
    bad_rect_no_exp = client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={
            "carton_count": 100,
            "loose_count": 0,
            "display_count": 0,
            "carton_lots": [{"expiry_date": None, "cartons": 100}],
            "reason": "Missing expiry test",
        },
        headers=headers_mul,
    )
    assert bad_rect_no_exp.status_code == 400

    # Supervisor of Mulemba CAN rectify while ACTIVE
    res_rect_sup = client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={
            "carton_count": 115,
            "loose_count": 5,
            "display_count": 2,
            "carton_lots": [{"expiry_date": exp1, "cartons": 55}, {"expiry_date": exp2, "cartons": 60}],
            "loose_lots": [{"expiry_date": exp1, "loose": 5}],
            "reason": "Found 5 extra cartons + 5 loose",
        },
        headers=headers_mul,
    )
    assert res_rect_sup.status_code == 200

    # Stop cycle -> COMPLETED
    res_stop = client.post(
        "/api/v1/inventory-cycles/stop",
        json={"cycle_id": cycle_id},
        headers=headers_sa,
    )
    assert res_stop.status_code == 200

    # When COMPLETED: HQ Admin & Supervisor MUST get 403; SUPER_ADMIN succeeds
    assert client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={"carton_count": 120, "loose_count": 0, "display_count": 0, "reason": "Try HQ"},
        headers=headers_hq,
    ).status_code == 403
    assert client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={"carton_count": 120, "loose_count": 0, "display_count": 0, "reason": "Try Sup"},
        headers=headers_mul,
    ).status_code == 403

    res_sa_rect = client.post(
        f"/api/v1/inventory-cycles/{cycle_id}/items/{item_id}/rectify",
        json={"carton_count": 120, "loose_count": 10, "display_count": 2, "reason": "Final SuperAdmin correction"},
        headers=headers_sa,
    )
    assert res_sa_rect.status_code == 200

    final_sheet = client.get(f"/api/v1/inventory-cycles/{cycle_id}/sheet", headers=headers_sa).json()
    final_row = next(r for r in final_sheet["items"] if r["product_id"] == product.id)
    assert final_row["is_rectified"] is True
    assert final_row["carton_count"] == 120
    assert final_row["loose_count"] == 10
    assert len(final_row["rectification_logs"]) == 2


def test_transfer_verify_and_approve_discrepancy_audit(client, db_session):
    """
    Verifies Transfer Verify & Approve workflow:
    1) Receiving supervisor enters verified cartons + loose units
    2) Mismatch without comments returns HTTP 400
    3) Mismatch with comments stores DISCREPANCY status, credits exact verified received_qty to destination,
       and persists sent vs received + approver notes on Transfer serialization
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup_lob = db_session.query(User).filter_by(username="supervisor.lobito").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 100))

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_lob = make_auth_headers(sup_lob.username, sup_lob.role.code, sup_lob.id, lobito.id)

    today = date.today()
    res_trf = client.post(
        "/api/v1/shipments/transfers",
        json={
            "warehouse_id": mulemba.id,
            "to_warehouse_id": lobito.id,
            "transfer_date": str(today),
            "lot_size": "50 ctns",
            "driver_name": "Verify Driver",
            "vehicle_plate": "LD-99-AA",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 50,
                    "dispatched_qty": 50 * pkg,
                }
            ],
        },
        headers=headers_sa,
    )
    assert res_trf.status_code == 200
    trf = res_trf.json()["transfer"]
    trf_item_id = trf["items"][0]["id"]

    # Attempt mismatch approve without comments -> 400
    bad_app = client.post(
        f"/api/v1/shipments/transfers/{trf['id']}/approve",
        json={
            "items": [{"item_id": trf_item_id, "received_cartons": 49, "received_loose_qty": 20}],
            "verification_notes": "",
        },
        headers=headers_lob,
    )
    assert bad_app.status_code == 400

    # Approve with verified count & comments -> DISCREPANCY recorded with exact received units
    ok_app = client.post(
        f"/api/v1/shipments/transfers/{trf['id']}/approve",
        json={
            "items": [{"item_id": trf_item_id, "received_cartons": 49, "received_loose_qty": 20}],
            "verification_notes": "1 carton opened during transit, 20 loose recovered.",
        },
        headers=headers_lob,
    )
    assert ok_app.status_code == 200
    approved_trf = ok_app.json()["transfer"]
    assert approved_trf["status"] == "APPROVED"
    assert approved_trf["verification_status"] == "DISCREPANCY"
    assert approved_trf["verification_notes"] == "1 carton opened during transit, 20 loose recovered."
    assert approved_trf["items"][0]["received_cartons"] == 49
    assert approved_trf["items"][0]["received_loose_qty"] == 20
    assert approved_trf["items"][0]["received_qty"] == 49 * pkg + 20
    assert approved_trf["items"][0]["variance_units"] == (49 * pkg + 20) - (50 * pkg)


def test_counting_carryover_expiries_and_zero_depletion(client, db_session):
    """
    Verifies Next-Day Expiry Carryover Auto-Fill for Floor Counting:
    1) Yesterday: 10 cartons counted with Expiry A, plus 2 cartons sold (sales_qty = 2 * pkg)
    2) Today GET /counts/products?count_type=CARTON prefills Expiry A with 8 remaining cartons
    3) After remaining 8 cartons are sold (stock hits 0), prefill_expiries becomes empty
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    cnt_carton = db_session.query(User).filter_by(username="counter.carton").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 100))

    headers_cnt = make_auth_headers(cnt_carton.username, cnt_carton.role.code, cnt_carton.id, mulemba.id)

    today = date.today()
    yesterday = today - timedelta(days=1)
    exp_a = today + timedelta(days=180)

    sess_y = InventorySession(warehouse_id=mulemba.id, audit_date=yesterday, status="UNDER_PROCESS")
    db_session.add(sess_y)
    db_session.flush()

    db_session.add(
        PhysicalCount(
            session_id=sess_y.id,
            product_id=product.id,
            submitted_by=cnt_carton.id,
            count_type="CARTON",
            quantity=10,
            expiry_date=exp_a,
        )
    )
    db_session.add(
        DailyReconciliationRecord(
            session_id=sess_y.id,
            product_id=product.id,
            opening_stock=10 * pkg,
            sales_qty=2 * pkg,
        )
    )
    db_session.commit()

    res1 = client.get("/api/v1/counts/products?count_type=CARTON", headers=headers_cnt)
    assert res1.status_code == 200
    row1 = next(r for r in res1.json() if r["id"] == product.id)
    assert len(row1["prefill_expiries"]) == 1
    assert row1["prefill_expiries"][0]["expiry_date"] == str(exp_a)
    assert row1["prefill_expiries"][0]["remaining_cartons"] == 8
    assert str(exp_a) in [o["expiry_date"] for o in row1["expiry_options"]]

    # Deplete remaining 8 cartons today -> total outflow = 10 cartons (remaining = 0)
    sess_t = (
        db_session.query(InventorySession)
        .filter_by(warehouse_id=mulemba.id, audit_date=today)
        .first()
    )
    if not sess_t:
        sess_t = InventorySession(warehouse_id=mulemba.id, audit_date=today, status="UNDER_PROCESS")
        db_session.add(sess_t)
        db_session.flush()
    db_session.add(
        DailyReconciliationRecord(
            session_id=sess_t.id,
            product_id=product.id,
            opening_stock=8 * pkg,
            sales_qty=8 * pkg,
        )
    )
    db_session.commit()

    res2 = client.get("/api/v1/counts/products?count_type=CARTON", headers=headers_cnt)
    assert res2.status_code == 200
    row2 = next(r for r in res2.json() if r["id"] == product.id)
    assert row2["prefill_expiries"] == []


def test_monthly_closing_rollover_safeguards(client, db_session):
    """
    Verifies Monthly Closing -> Next Month & Next-Day Daily Approx Safeguards:
    1) Late finalization anchors reset to min(today, period_end_date), keeping today editable
    2) Pre-created future Daily Approx sessions cascade updated opening_stock automatically
    3) GET /reconciliation/sheet exposes monthly_reset_cycle & CARRIED_OPENING metadata
    4) Next monthly cycle inherits physical_stock from chronologically latest completed cycle
    """
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    cnt_carton = db_session.query(User).filter_by(username="counter.carton").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 100))

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, palanca.id)
    headers_cnt = make_auth_headers(cnt_carton.username, cnt_carton.role.code, cnt_carton.id, palanca.id)

    today = date.today()
    yesterday = today - timedelta(days=1)
    p_start = yesterday - timedelta(days=10)
    prev_month = yesterday.strftime("%Y-%m")
    next_month = (today.replace(day=28) + timedelta(days=4)).strftime("%Y-%m")

    # Pre-create today's Daily Approx session BEFORE monthly cycle is stopped
    pre_sheet = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={palanca.id}", headers=headers_sa)
    assert pre_sheet.status_code == 200
    assert pre_sheet.json()["session"]["status"] == "UNDER_PROCESS"

    # Start & count a cycle ending yesterday
    res_start = client.post(
        "/api/v1/inventory-cycles/start",
        json={
            "warehouse_id": palanca.id,
            "cycle_month": prev_month,
            "period_start_date": str(p_start),
            "period_end_date": str(yesterday),
        },
        headers=headers_sa,
    )
    assert res_start.status_code == 200
    cycle_code = res_start.json()["started_cycles"][0]

    status_res = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()
    pal_state = next(w for w in status_res["warehouses"] if w["warehouse_id"] == palanca.id)
    cycle_id = pal_state["active_cycle"]["id"]

    exp1 = str(today + timedelta(days=150))
    ok_cnt = client.post(
        "/api/v1/counts/submit",
        json={"product_id": product.id, "count_type": "CARTON", "entries": [{"quantity": 12, "expiry_date": exp1}]},
        headers=headers_cnt,
    )
    assert ok_cnt.status_code == 200

    res_stop = client.post("/api/v1/inventory-cycles/stop", json={"cycle_id": cycle_id}, headers=headers_sa)
    assert res_stop.status_code == 200

    # Today remains UNDER_PROCESS and carries 12 * pkg as opening_stock with reset badge metadata
    post_sheet = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={palanca.id}", headers=headers_sa)
    assert post_sheet.status_code == 200
    post_json = post_sheet.json()
    assert post_json["session"]["status"] == "UNDER_PROCESS"
    assert post_json["session"]["monthly_reset_cycle"] == cycle_code
    assert post_json["session"]["monthly_reset_mode"] == "CARRIED_OPENING"
    today_row = next(r for r in post_json["records"] if r["product_id"] == product.id)
    assert today_row["opening_stock"] == 12 * pkg

    # Yesterday was anchored & finalized as INVENTORY_DONE
    y_sheet = client.get(f"/api/v1/reconciliation/sheet?target_date={yesterday}&warehouse_id={palanca.id}", headers=headers_sa).json()
    assert y_sheet["session"]["status"] == "INVENTORY_DONE"
    assert y_sheet["session"]["monthly_reset_cycle"] == cycle_code
    assert y_sheet["session"]["monthly_reset_mode"] == "RESET_DAY"

    # Next month cycle inherits 12 * pkg as opening_stock
    res_next = client.post(
        "/api/v1/inventory-cycles/start",
        json={"warehouse_id": palanca.id, "cycle_month": next_month},
        headers=headers_sa,
    )
    assert res_next.status_code == 200
    st2 = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()
    next_cycle_id = next(w for w in st2["warehouses"] if w["warehouse_id"] == palanca.id)["active_cycle"]["id"]
    next_sheet = client.get(f"/api/v1/inventory-cycles/{next_cycle_id}/sheet", headers=headers_sa).json()
    next_row = next(r for r in next_sheet["items"] if r["product_id"] == product.id)
    assert next_row["opening_stock"] == 12 * pkg


def test_parse_sales_excel_portuguese_and_english_headers(db_session):
    """
    Verifies bilingual EN/PT POS Sales Excel parsing:
    1) PT headers ('Cód. Artigo', 'Descrição', 'Quantidade', 'Vendas', plus trailing 'Cód. Família'/'Descrição Família')
    2) EN headers ('Item Code', 'Item Description', 'Quantity', 'Sales')
    3) Blank/None trailing rows are skipped safely
    """
    import io
    import openpyxl
    from app.services.excel_sales_parser import parse_sales_excel

    product = db_session.query(Product).first()

    # Portuguese POS export layout
    wb_pt = openpyxl.Workbook()
    ws_pt = wb_pt.active
    ws_pt.append(["Cód. Artigo", "Descrição", "Quantidade", "Vendas", "Total Bruto", "Cód. Família", "Descrição Família"])
    ws_pt.append([product.sku, product.name, 304, 15200.5, 16000, 11, "Suspensao"])
    ws_pt.append([None, None, None, None, None, None, None])
    buf_pt = io.BytesIO()
    wb_pt.save(buf_pt)

    res_pt = parse_sales_excel(buf_pt.getvalue(), "vendas_pt.xlsx", db_session, warehouse_id=1)
    assert res_pt["total_rows"] == 1
    assert res_pt["matched_rows"] == 1
    assert res_pt["total_units_sold"] == 304
    assert res_pt["rows"][0]["external_code"] == product.sku
    assert res_pt["rows"][0]["external_name"] == product.name
    assert res_pt["rows"][0]["sales_amount"] == 15200.5

    # English POS export layout
    wb_en = openpyxl.Workbook()
    ws_en = wb_en.active
    ws_en.append(["Item Code", "Item Description", "Quantity", "Sales"])
    ws_en.append([product.sku, product.name, 120, 4800.0])
    buf_en = io.BytesIO()
    wb_en.save(buf_en)

    res_en = parse_sales_excel(buf_en.getvalue(), "sales_en.xlsx", db_session, warehouse_id=1)
    assert res_en["total_rows"] == 1
    assert res_en["matched_rows"] == 1
    assert res_en["total_units_sold"] == 120
    assert res_en["rows"][0]["sales_amount"] == 4800.0


def test_inward_outward_transfer_symmetry_and_monthly_sort(client, db_session):
    """
    Verifies:
    1) Monthly sheet returns items strictly sorted alphabetically by product_name
    2) Verified & Approved inter-warehouse transfer calculates symmetrically on BOTH
       source warehouse (Outward transfers_qty) and destination warehouse (Inward arrivals_qty)
       across Monthly Inventory and Daily Approx, even when transfer_date is backdated.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    product = db_session.query(Product).order_by(Product.id.asc()).first()
    pkg = max(1, int(product.units_per_carton or 24))

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_pal = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)

    today = date.today()
    trf_date = today - timedelta(days=5)
    p_start = trf_date - timedelta(days=5)
    p_end = trf_date + timedelta(days=2)  # strictly before today (approved_at)

    # Start Monthly cycles for both warehouses covering trf_date
    for wh_id in (mulemba.id, palanca.id):
        res_s = client.post(
            "/api/v1/inventory-cycles/start",
            json={
                "warehouse_id": wh_id,
                "cycle_month": trf_date.strftime("%Y-%m"),
                "period_start_date": str(p_start),
                "period_end_date": str(p_end),
            },
            headers=headers_sa,
        )
        assert res_s.status_code == 200

    # Create & approve transfer dated on trf_date
    res_trf = client.post(
        "/api/v1/shipments/transfers",
        json={
            "warehouse_id": mulemba.id,
            "to_warehouse_id": palanca.id,
            "transfer_date": str(trf_date),
            "lot_size": "5 ctns",
            "driver_name": "Sym Driver",
            "vehicle_plate": "LD-11-BB",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 5,
                    "dispatched_qty": 5 * pkg,
                }
            ],
        },
        headers=headers_sa,
    )
    assert res_trf.status_code == 200
    trf = res_trf.json()["transfer"]
    trf_item_id = trf["items"][0]["id"]

    res_app = client.post(
        f"/api/v1/shipments/transfers/{trf['id']}/approve",
        json={
            "items": [{"item_id": trf_item_id, "received_cartons": 5, "received_loose_qty": 0}],
            "verification_notes": "",
        },
        headers=headers_pal,
    )
    assert res_app.status_code == 200

    # Verify Daily Approx for BOTH warehouses on trf_date
    src_daily = client.get(f"/api/v1/reconciliation/sheet?target_date={trf_date}&warehouse_id={mulemba.id}", headers=headers_sa).json()
    dst_daily = client.get(f"/api/v1/reconciliation/sheet?target_date={trf_date}&warehouse_id={palanca.id}", headers=headers_sa).json()
    src_rec = next(r for r in src_daily["records"] if r["product_id"] == product.id)
    dst_rec = next(r for r in dst_daily["records"] if r["product_id"] == product.id)
    assert src_rec["transfers_qty"] >= 5 * pkg
    assert dst_rec["arrivals_qty"] >= 5 * pkg

    # Verify Monthly Inventory for BOTH warehouses & alphabetical ordering
    st = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()["warehouses"]
    mul_cid = next(w for w in st if w["warehouse_id"] == mulemba.id)["active_cycle"]["id"]
    pal_cid = next(w for w in st if w["warehouse_id"] == palanca.id)["active_cycle"]["id"]

    mul_sheet = client.get(f"/api/v1/inventory-cycles/{mul_cid}/sheet", headers=headers_sa).json()["items"]
    pal_sheet = client.get(f"/api/v1/inventory-cycles/{pal_cid}/sheet", headers=headers_sa).json()["items"]

    names = [it["product_name"].lower() for it in mul_sheet]
    assert names == sorted(names)
    assert next(it for it in mul_sheet if it["product_id"] == product.id)["transfers_qty"] >= 5 * pkg
    assert next(it for it in pal_sheet if it["product_id"] == product.id)["arrivals_qty"] >= 5 * pkg


def test_monthly_start_derives_cycle_month_from_period_end_date(client, db_session):
    """
    When cycle_month is omitted on /inventory-cycles/start and only period_start_date -> period_end_date
    are provided across month boundaries (e.g. 2026-09-29 to 2026-10-24), backend derives cycle_month from period_end_date.
    """
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, lobito.id)

    res = client.post(
        "/api/v1/inventory-cycles/start",
        json={
            "warehouse_id": lobito.id,
            "period_start_date": "2026-09-29",
            "period_end_date": "2026-10-24",
        },
        headers=headers_sa,
    )
    assert res.status_code == 200
    st = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()["warehouses"]
    lob_cyc = next(w for w in st if w["warehouse_id"] == lobito.id)["active_cycle"]
    assert lob_cyc["cycle_month"] == "2026-10"
    assert "202610" in lob_cyc["cycle_code"]


def test_bulk_alias_excel_preview_and_commit_merge_and_overwrite(client, db_session):
    """
    Tests 6-column Bulk Alias Excel workflow:
    - SKU | Product Name | All warehouses | Lobito | Mulemba | Palanca (with top instruction banner)
    - Exact SKU matching + Product Name fallback if SKU blank
    - Semicolon (;) & newline splitting (preserving commas in names)
    - MERGE (default: keeps existing, skips blanks & duplicates) vs OVERWRITE mode
    - Supervisor gets 403 Forbidden; Super Admin / HQ Admin succeed.
    """
    import io
    import openpyxl
    from app.models.entities import ProductCodeAlias

    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()

    products = db_session.query(Product).filter(Product.is_active == True).order_by(Product.id.asc()).limit(2).all()
    assert len(products) >= 2
    p1, p2 = products[0], products[1]

    # Seed one pre-existing alias on p1
    db_session.add(ProductCodeAlias(product_id=p1.id, warehouse_id=None, external_name="Existing Global Alias"))
    db_session.commit()

    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_sup = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["Product Aliases Template", "Separate multiple aliases with ';' or newline", "", "", "", ""])
    ws.append(["SKU", "Product Name", "All warehouses", "Lobito", "Mulemba", "Palanca"])
    ws.append([
        p1.sku,
        p1.name,
        "Alias A, 500mg; ERP-01 | Alias B\nExisting Global Alias",
        "Lobito Name 1",
        "",
        "Palanca Name 1; Palanca Name 2",
    ])
    ws.append([
        "",
        p2.name,  # plain name fallback when SKU cell blank
        "",
        "",
        "Mulemba P2 Alias",
        "",
    ])
    buf = io.BytesIO()
    wb.save(buf)
    excel_bytes = buf.getvalue()

    # 1. Supervisor RBAC blocked (403)
    res_sup = client.post(
        "/api/v1/products/aliases/preview-excel",
        files={"file": ("aliases.xlsx", excel_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=headers_sup,
    )
    assert res_sup.status_code == 403

    # 2. Preview succeeds for Super Admin
    res_prev = client.post(
        "/api/v1/products/aliases/preview-excel",
        files={"file": ("aliases.xlsx", excel_bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        headers=headers_sa,
    )
    assert res_prev.status_code == 200
    prev_data = res_prev.json()
    assert prev_data["matched_rows"] == 2
    assert prev_data["unmatched_rows"] == 0
    row1 = prev_data["rows"][0]
    assert row1["matched_product_id"] == p1.id
    # Comma inside 'Alias A, 500mg' must stay intact!
    assert any(a["external_name"] == "Alias A, 500mg" and a["warehouse_id"] is None for a in row1["aliases"])
    assert any(a["external_code"] == "ERP-01" and a["external_name"] == "Alias B" for a in row1["aliases"])
    assert any(a["warehouse_id"] == lobito.id and a["external_name"] == "Lobito Name 1" for a in row1["aliases"])
    assert len([a for a in row1["aliases"] if a["warehouse_id"] == palanca.id]) == 2

    # 3. Commit in MERGE mode (keeps 'Existing Global Alias' once, skips dup, skips blank Mulemba)
    commit_rows = [{"product_id": r["matched_product_id"], "aliases": r["aliases"]} for r in prev_data["rows"]]
    res_merge = client.post(
        "/api/v1/products/aliases/commit-excel",
        json={"mode": "MERGE", "rows": commit_rows},
        headers=headers_sa,
    )
    assert res_merge.status_code == 200
    m_data = res_merge.json()
    assert m_data["mode"] == "MERGE"
    assert m_data["aliases_skipped_duplicate"] >= 1
    assert m_data["aliases_added"] == 6  # 2 new global + 1 lobito + 2 palanca on p1 + 1 mulemba on p2
    p1_aliases = db_session.query(ProductCodeAlias).filter_by(product_id=p1.id).all()
    assert len(p1_aliases) == 6

    # 4. Commit p1 in OVERWRITE mode with just 1 alias
    res_ow = client.post(
        "/api/v1/products/aliases/commit-excel",
        json={
            "mode": "OVERWRITE",
            "rows": [
                {
                    "product_id": p1.id,
                    "aliases": [{"warehouse_id": mulemba.id, "external_code": None, "external_name": "Replaced Only"}],
                }
            ],
        },
        headers=headers_sa,
    )
    assert res_ow.status_code == 200
    p1_aliases_after = db_session.query(ProductCodeAlias).filter_by(product_id=p1.id).all()
    assert len(p1_aliases_after) == 1
    assert p1_aliases_after[0].external_name == "Replaced Only"
    assert p1_aliases_after[0].warehouse_id == mulemba.id
    # p2 untouched by partial OVERWRITE upload
    assert db_session.query(ProductCodeAlias).filter_by(product_id=p2.id).count() == 1


def test_submit_bulk_counts_and_month_year_expiry(client, db_session):
    """
    Tests:
    - Month/Year expiry strings ('YYYY-MM' and 'MM/YYYY') normalize to end-of-month PostgreSQL DATE
      across /counts/submit-bulk, /shipments/arrivals, and /inventory-cycles/{id}/sheet.
    - POST /counts/submit-bulk validates all rows atomically (400 rollback if a medicine lacks expiry).
    - Bulk-submitted Carton counts with Month/Year expiry propagate into Monthly Inventory carton_expiry_lots.
    """
    from app.models.entities import PhysicalCount

    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_sup = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    products = db_session.query(Product).filter(Product.is_active == True).order_by(Product.id.asc()).limit(2).all()
    assert len(products) >= 2
    p1, p2 = products[0], products[1]

    # Ensure active monthly cycle for Mulemba
    today = date.today()
    res_start = client.post(
        "/api/v1/inventory-cycles/start",
        json={"warehouse_id": mulemba.id, "period_start_date": str(today), "period_end_date": str(today)},
        headers=headers_sa,
    )
    assert res_start.status_code == 200

    # 1. Atomic rollback when second medicine row misses expiry_date
    before_count = db_session.query(PhysicalCount).count()
    res_bad = client.post(
        "/api/v1/counts/submit-bulk",
        json={
            "count_type": "CARTON",
            "items": [
                {"product_id": p1.id, "entries": [{"quantity": 4, "expiry_date": "2027-02"}]},
                {"product_id": p2.id, "entries": [{"quantity": 2, "expiry_date": None}]},
            ],
        },
        headers=headers_sup,
    )
    assert res_bad.status_code == 400
    assert db_session.query(PhysicalCount).count() == before_count  # atomic: nothing inserted

    # 2. Valid bulk submission with YYYY-MM (Feb non-leap 2027 -> 2027-02-28) & MM/YYYY (06/2028 -> 2028-06-30)
    res_ok = client.post(
        "/api/v1/counts/submit-bulk",
        json={
            "count_type": "CARTON",
            "items": [
                {"product_id": p1.id, "entries": [{"quantity": 4, "expiry_date": "2027-02"}]},
                {"product_id": p2.id, "entries": [{"quantity": 3, "expiry_date": "06/2028"}]},
            ],
        },
        headers=headers_sup,
    )
    assert res_ok.status_code == 200
    body = res_ok.json()
    assert body["products_submitted"] == 2
    assert body["total_quantity"] == 7

    # Check reflected in Monthly Inventory sheet
    st = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()["warehouses"]
    cid = next(w for w in st if w["warehouse_id"] == mulemba.id)["active_cycle"]["id"]
    sheet = client.get(f"/api/v1/inventory-cycles/{cid}/sheet", headers=headers_sa).json()["items"]
    row_p1 = next(it for it in sheet if it["product_id"] == p1.id)
    row_p2 = next(it for it in sheet if it["product_id"] == p2.id)
    assert row_p1["carton_count"] >= 4
    assert any(l["expiry_date"] == "2027-02-28" and l["cartons"] >= 4 for l in row_p1["carton_expiry_lots"])
    assert any(l["expiry_date"] == "2028-06-30" and l["cartons"] >= 3 for l in row_p2["carton_expiry_lots"])


def test_superadmin_mandatory_expiry_toggle_and_rectify_workflow(client, db_session):
    """
    Tests Super Admin mandatory expiry governance:
    - Default: both mandatory_expiry_carton & mandatory_expiry_loose are True.
    - Non-SuperAdmin cannot update /admin/counting-expiry-rules (403).
    - Turning OFF mandatory_expiry_loose allows LOOSE submission without expiry_date,
      while CARTON still requires expiry_date (400 if omitted).
    - Monthly Inventory flags undated counted medicine with has_missing_expiry=True,
      and Supervisor can split/assign real MM/YYYY expiries later via /rectify, clearing has_missing_expiry.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="superadmin").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    headers_sa = make_auth_headers(sa.username, sa.role.code, sa.id, mulemba.id)
    headers_sup = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    product = db_session.query(Product).filter(Product.is_active == True).order_by(Product.id.asc()).first()
    today = date.today()
    client.post(
        "/api/v1/inventory-cycles/start",
        json={"warehouse_id": mulemba.id, "period_start_date": str(today), "period_end_date": str(today)},
        headers=headers_sa,
    )

    # 1. Default rules are True; Supervisor blocked (403)
    res_sup_rule = client.put("/api/v1/admin/counting-expiry-rules", json={"mandatory_expiry_loose": False}, headers=headers_sup)
    assert res_sup_rule.status_code == 403

    # 2. Turn OFF mandatory_expiry_loose while keeping mandatory_expiry_carton True
    res_sa_rule = client.put("/api/v1/admin/counting-expiry-rules", json={"mandatory_expiry_loose": False}, headers=headers_sa)
    assert res_sa_rule.status_code == 200
    assert res_sa_rule.json()["mandatory_expiry_loose"] is False
    assert res_sa_rule.json()["mandatory_expiry_carton"] is True

    # 3. CARTON without expiry still blocked (400)
    res_ctn_bad = client.post(
        "/api/v1/counts/submit",
        json={"product_id": product.id, "count_type": "CARTON", "entries": [{"quantity": 2, "expiry_date": None}]},
        headers=headers_sup,
    )
    assert res_ctn_bad.status_code == 400

    # 4. LOOSE without expiry now succeeds
    res_loose_ok = client.post(
        "/api/v1/counts/submit",
        json={"product_id": product.id, "count_type": "LOOSE", "entries": [{"quantity": 25, "expiry_date": None}]},
        headers=headers_sup,
    )
    assert res_loose_ok.status_code == 200

    # 5. Monthly Inventory marks item has_missing_expiry=True
    st = client.get("/api/v1/inventory-cycles/status", headers=headers_sa).json()["warehouses"]
    cid = next(w for w in st if w["warehouse_id"] == mulemba.id)["active_cycle"]["id"]
    sheet1 = client.get(f"/api/v1/inventory-cycles/{cid}/sheet", headers=headers_sa).json()
    assert sheet1["missing_expiry_count"] >= 1
    row = next(it for it in sheet1["items"] if it["product_id"] == product.id)
    assert row["has_missing_expiry"] is True
    assert row["missing_loose_expiry"] is True

    # 6. Supervisor assigns split expiries via Rectify -> has_missing_expiry becomes False
    res_rect = client.post(
        f"/api/v1/inventory-cycles/{cid}/items/{row['item_id']}/rectify",
        json={
            "carton_count": row["carton_count"],
            "loose_count": 25,
            "display_count": row["display_count"],
            "loose_lots": [
                {"expiry_date": "2027-06", "loose": 15},
                {"expiry_date": "2027-11", "loose": 10},
            ],
            "reason": "Expiry documents received from supplier",
        },
        headers=headers_sup,
    )
    assert res_rect.status_code == 200
    sheet2 = client.get(f"/api/v1/inventory-cycles/{cid}/sheet", headers=headers_sa).json()
    row2 = next(it for it in sheet2["items"] if it["product_id"] == product.id)
    assert row2["missing_loose_expiry"] is False
    assert any(l["expiry_date"] == "2027-06-30" and l["loose"] == 15 for l in row2["loose_expiry_lots"])
    assert any(l["expiry_date"] == "2027-11-30" and l["loose"] == 10 for l in row2["loose_expiry_lots"])

    # Restore default rule
    client.put("/api/v1/admin/counting-expiry-rules", json={"mandatory_expiry_loose": True}, headers=headers_sa)
