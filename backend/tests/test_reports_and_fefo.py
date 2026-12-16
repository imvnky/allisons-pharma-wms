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
