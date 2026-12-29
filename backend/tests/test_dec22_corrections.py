from datetime import date, timedelta
from app.db.init_db import ensure_feature_tiles
from app.models.entities import (
    DashboardTile,
    InventorySession,
    MonthlyInventoryCycle,
    Product,
    Role,
    ShipmentArrival,
    ShipmentArrivalItem,
    TileRolePermission,
    Transfer,
    TransferItem,
    User,
    Warehouse,
)
from tests.conftest import make_auth_headers


def test_daily_sales_date_lock_reupload_guard_and_history_tile_rbac(client, db_session):
    """
    Verifies Point 1:
      - DAILY_BOOK_HISTORY tile is seeded for SUPER_ADMIN only by default.
      - SUPERVISOR cannot upload daily sales for yesterday (403) or re-upload today (409).
      - SUPER_ADMIN can upload/re-upload today and past dates.
      - SUPERVISOR cannot view history_mode / past date (403) until granted DAILY_BOOK_HISTORY,
        after which read-only history returns full sheet + daily_sales_log details without
        creating phantom InventorySession rows on empty past dates.
    """
    ensure_feature_tiles(db_session)
    tile = db_session.query(DashboardTile).filter_by(tile_key="DAILY_BOOK_HISTORY").first()
    assert tile is not None

    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    product = db_session.query(Product).first()

    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    today = date.today()
    yesterday = today - timedelta(days=1)
    empty_old_day = today - timedelta(days=5)

    # 1. Supervisor blocked from viewing history before tile is granted
    hist_denied = client.get(
        f"/api/v1/reconciliation/sheet?target_date={yesterday}&warehouse_id={mulemba.id}&history_mode=true",
        headers=sup_headers,
    )
    assert hist_denied.status_code == 403

    # 2. Supervisor blocked from uploading yesterday's sales
    past_upload = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={yesterday}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={
            "filename": "yest.xls",
            "rows": [{"product_id": product.id, "quantity": 5, "sales_amount": 50.0, "save_alias": False}],
        },
    )
    assert past_upload.status_code == 403

    # 2b. HQ Admin also blocked from uploading yesterday's sales & re-uploading today's sales
    hq = db_session.query(User).filter_by(username="hq.test").first()
    hq_headers = make_auth_headers(hq.username, hq.role.code, hq.id, None)
    hq_past = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={yesterday}&warehouse_id={mulemba.id}",
        headers=hq_headers,
        json={
            "filename": "hq_yest.xls",
            "rows": [{"product_id": product.id, "quantity": 5, "sales_amount": 50.0, "save_alias": False}],
        },
    )
    assert hq_past.status_code == 403

    # 3. Supervisor can upload today's sales ONCE, then second upload today (even by HQ Admin) returns 409
    first_today = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={
            "filename": "today_1.xls",
            "rows": [{"product_id": product.id, "quantity": 8, "sales_amount": 80.0, "save_alias": False}],
        },
    )
    assert first_today.status_code == 200, first_today.text

    hq_reupload = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=hq_headers,
        json={
            "filename": "today_hq.xls",
            "rows": [{"product_id": product.id, "quantity": 10, "sales_amount": 100.0, "save_alias": False}],
        },
    )
    assert hq_reupload.status_code == 409

    second_today = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={
            "filename": "today_2.xls",
            "rows": [{"product_id": product.id, "quantity": 10, "sales_amount": 100.0, "save_alias": False}],
        },
    )
    assert second_today.status_code == 409

    # 4. Super Admin can re-upload today and upload yesterday
    sa_reupload = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sa_headers,
        json={
            "filename": "today_sa.xls",
            "rows": [{"product_id": product.id, "quantity": 9, "sales_amount": 90.0, "save_alias": False}],
        },
    )
    assert sa_reupload.status_code == 200

    sa_past = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={yesterday}&warehouse_id={mulemba.id}",
        headers=sa_headers,
        json={
            "filename": "yesterday_sa.xls",
            "rows": [{"product_id": product.id, "quantity": 12, "sales_amount": 120.0, "save_alias": False}],
        },
    )
    assert sa_past.status_code == 200

    # 5. Grant DAILY_BOOK_HISTORY tile to SUPERVISOR -> Supervisor can inspect yesterday read-only
    sup_role = db_session.query(Role).filter_by(code="SUPERVISOR").first()
    db_session.add(TileRolePermission(tile_id=tile.id, role_id=sup_role.id))
    db_session.commit()

    hist_ok = client.get(
        f"/api/v1/reconciliation/sheet?target_date={yesterday}&warehouse_id={mulemba.id}&history_mode=true",
        headers=sup_headers,
    )
    assert hist_ok.status_code == 200
    hdata = hist_ok.json()
    assert hdata["is_history_mode"] is True
    assert hdata["daily_sales_uploaded"] is True
    assert hdata["daily_sales_log"]["filename"] == "yesterday_sa.xls"
    assert hdata["daily_sales_log"]["total_units_sold"] == 12

    # 6. History check on empty old date does not insert phantom InventorySession
    empty_hist = client.get(
        f"/api/v1/reconciliation/sheet?target_date={empty_old_day}&warehouse_id={mulemba.id}&history_mode=true",
        headers=sa_headers,
    )
    assert empty_hist.status_code == 200
    assert empty_hist.json()["session"]["status"] == "NO_RECORD"
    assert (
        db_session.query(InventorySession)
        .filter_by(warehouse_id=mulemba.id, audit_date=empty_old_day)
        .first()
        is None
    )


def test_separated_sea_air_internal_arrivals_across_daily_monthly_and_reports(client, db_session):
    """
    Verifies Point 4:
      Sea Arrival, Air Arrival, and Internal WH Arrivals are tracked separately
      in Daily Book Stock, Monthly Physical Inventory, and Reports, while summing
      to total arrivals_qty without breaking book stock calculations.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 1))
    today = date.today()

    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    pal_headers = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)

    # 1. Sea Arrival to Palanca: 2 cartons
    sea_arr = ShipmentArrival(
        warehouse_id=palanca.id,
        shipment_number="SEA-01/26",
        freight_type="CONTAINER",
        arrival_type="SEA_SHIPMENT",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(sea_arr)
    db_session.flush()
    db_session.add(
        ShipmentArrivalItem(
            arrival_id=sea_arr.id,
            product_id=product.id,
            total_cartons=2,
            total_units=2 * pkg,
            cartons_received=2,
            units_received=2 * pkg,
        )
    )

    # 2. Air Arrival to Palanca: 1 carton
    air_arr = ShipmentArrival(
        warehouse_id=palanca.id,
        shipment_number="AIR-02/26",
        freight_type="AIRLOT",
        arrival_type="AIR_FREIGHT",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(air_arr)
    db_session.flush()
    db_session.add(
        ShipmentArrivalItem(
            arrival_id=air_arr.id,
            product_id=product.id,
            total_cartons=1,
            total_units=1 * pkg,
            cartons_received=1,
            units_received=1 * pkg,
        )
    )

    # 3. Internal WH Arrival (Approved transfer Mulemba -> Palanca): 3 cartons
    trf = Transfer(
        transfer_number="TRF-IN-01",
        from_warehouse_id=mulemba.id,
        to_warehouse_id=palanca.id,
        dispatched_by=sa.id,
        transfer_date=today,
        status="IN_TRANSIT",
    )
    db_session.add(trf)
    db_session.flush()
    trf_item = TransferItem(
        transfer_id=trf.id,
        product_id=product.id,
        item_category="MEDICINE",
        carton_packing=pkg,
        cartons_dispatched=3,
        dispatched_qty=3 * pkg,
    )
    db_session.add(trf_item)
    db_session.commit()

    app_res = client.post(
        f"/api/v1/shipments/transfers/{trf.id}/approve",
        headers=pal_headers,
        json={"items": [{"item_id": trf_item.id, "received_cartons": 3, "received_loose_qty": 0}]},
    )
    assert app_res.status_code == 200, app_res.text

    # 4. Verify Daily Book Stock separates Sea / Air / Internal
    daily_res = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={palanca.id}", headers=sa_headers)
    assert daily_res.status_code == 200
    row = next(r for r in daily_res.json()["records"] if r["product_id"] == product.id)
    assert row["sea_arrivals_qty"] == 2 * pkg
    assert row["air_arrivals_qty"] == 1 * pkg
    assert row["internal_arrivals_qty"] == 3 * pkg
    assert row["arrivals_qty"] == 6 * pkg
    assert row["required_stock"] == 6 * pkg

    # 5. Verify Monthly Physical Inventory + Reports expose all 3 separated arrival columns
    start_res = client.post(
        "/api/v1/inventory-cycles/start",
        headers=sa_headers,
        json={"warehouse_id": palanca.id, "cycle_month": today.strftime("%Y-%m")},
    )
    assert start_res.status_code == 200, start_res.text
    cycle = db_session.query(MonthlyInventoryCycle).filter_by(warehouse_id=palanca.id, status="ACTIVE").first()

    m_sheet = client.get(f"/api/v1/inventory-cycles/{cycle.id}/sheet", headers=sa_headers)
    assert m_sheet.status_code == 200
    m_row = next(i for i in m_sheet.json()["items"] if i["product_id"] == product.id)
    assert m_row["sea_arrivals_qty"] == 2 * pkg
    assert m_row["air_arrivals_qty"] == 1 * pkg
    assert m_row["internal_arrivals_qty"] == 3 * pkg
    assert m_row["arrivals_qty"] == 6 * pkg

    rep_res = client.get(f"/api/v1/reports/{palanca.id}/physical-inventories", headers=sa_headers)
    assert rep_res.status_code == 200
    c_rep = rep_res.json()["cycles"][0]
    assert c_rep["total_sea_in"] == 2 * pkg
    assert c_rep["total_air_in"] == 1 * pkg
    assert c_rep["total_internal_in"] == 3 * pkg
    assert c_rep["total_in"] == 6 * pkg

    cons_sheet = client.get(
        f"/api/v1/reports/ALL/physical-inventories/{today.strftime('%Y-%m')}/sheet",
        headers=sa_headers,
    )
    assert cons_sheet.status_code == 200
    cons_row = next(i for i in cons_sheet.json()["items"] if i["product_id"] == product.id)
    assert cons_row["sea_arrivals_qty"] == 2 * pkg
    assert cons_row["air_arrivals_qty"] == 1 * pkg
    assert cons_row["internal_arrivals_qty"] == 3 * pkg
    assert cons_row["arrivals_qty"] == 6 * pkg


def test_initiating_manager_can_edit_in_transit_transfer_and_locked_when_approved(client, db_session):
    """
    Verifies Point 7:
      - Initiating warehouse SUPERVISOR can edit IN_TRANSIT transfer (qty, driver, gifts).
      - Destination warehouse SUPERVISOR cannot edit (403).
      - FEFO re-allocation frees old items before splitting so stock isn't double-counted.
      - Once APPROVED by destination warehouse, transfer edit returns 400 (locked).
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    sup_mul = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    product = db_session.query(Product).first()
    pkg = max(1, int(product.units_per_carton or 1))
    today = date.today()

    # Give Mulemba exactly 5 cartons of product in one expiry lot
    arr = ShipmentArrival(
        warehouse_id=mulemba.id,
        shipment_number="SEA-TRF-EDIT",
        freight_type="CONTAINER",
        arrival_type="SEA_SHIPMENT",
        received_by=sup_mul.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(arr)
    db_session.flush()
    db_session.add(
        ShipmentArrivalItem(
            arrival_id=arr.id,
            product_id=product.id,
            batch_number="BAT-01",
            expiry_date=today + timedelta(days=180),
            total_cartons=5,
            total_units=5 * pkg,
            cartons_received=5,
            units_received=5 * pkg,
        )
    )
    db_session.commit()

    mul_headers = make_auth_headers(sup_mul.username, sup_mul.role.code, sup_mul.id, mulemba.id)
    pal_headers = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)

    # 1. Mulemba initiates transfer of 4 cartons -> Palanca
    create_res = client.post(
        "/api/v1/shipments/transfers",
        headers=mul_headers,
        json={
            "to_warehouse_id": palanca.id,
            "transfer_date": str(today),
            "lot_size": "4 Cartons",
            "driver_name": "Pedro",
            "vehicle_plate": "LD-01-AA",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 4,
                    "dispatched_qty": 4 * pkg,
                }
            ],
        },
    )
    assert create_res.status_code == 200, create_res.text
    trf_id = create_res.json()["transfer_id"]

    # 2. Destination manager (Palanca) cannot edit
    denied_edit = client.put(
        f"/api/v1/shipments/transfers/{trf_id}",
        headers=pal_headers,
        json={
            "to_warehouse_id": palanca.id,
            "driver_name": "Hacked",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 2,
                    "dispatched_qty": 2 * pkg,
                }
            ],
        },
    )
    assert denied_edit.status_code == 403

    # 3. Initiating manager (Mulemba) edits IN_TRANSIT transfer to 5 cartons (uses full 5-ctn lot without double-counting old 4 ctns!) + route to Lobito/Palanca + adds gift item
    edit_res = client.put(
        f"/api/v1/shipments/transfers/{trf_id}",
        headers=mul_headers,
        json={
            "to_warehouse_id": palanca.id,
            "transfer_date": str(today),
            "lot_size": "5 Cartons + 2 Gifts",
            "driver_name": "Eduardo",
            "vehicle_plate": "LD-99-ZZ",
            "notes": "Updated manifest",
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 5,
                    "dispatched_qty": 5 * pkg,
                },
                {
                    "product_id": None,
                    "item_category": "GIFT_ARTICLE",
                    "custom_item_name": "Calendario",
                    "cartons_dispatched": 2,
                    "dispatched_qty": 2,
                },
            ],
        },
    )
    assert edit_res.status_code == 200, edit_res.text
    updated_trf = edit_res.json()["transfer"]
    assert updated_trf["driver_name"] == "Eduardo"
    assert updated_trf["total_units"] == 5 * pkg
    assert len(updated_trf["gift_items"]) == 1

    # 4. Daily Book Stock for Mulemba reflects updated outward transfer of 5 cartons
    daily_mul = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={mulemba.id}", headers=mul_headers)
    assert daily_mul.status_code == 200
    mul_row = next(r for r in daily_mul.json()["records"] if r["product_id"] == product.id)
    assert mul_row["transfers_qty"] == 5 * pkg

    # 5. Approve at Palanca -> subsequent edit by Mulemba must be rejected (400 locked)
    med_item_id = updated_trf["items"][0]["id"]
    gift_item_id = updated_trf["gift_items"][0]["id"]
    app_res = client.post(
        f"/api/v1/shipments/transfers/{trf_id}/approve",
        headers=pal_headers,
        json={
            "items": [
                {"item_id": med_item_id, "received_cartons": 5, "received_loose_qty": 0},
                {"item_id": gift_item_id, "received_cartons": 2, "received_loose_qty": 0},
            ]
        },
    )
    assert app_res.status_code == 200, app_res.text

    locked_edit = client.put(
        f"/api/v1/shipments/transfers/{trf_id}",
        headers=mul_headers,
        json={
            "to_warehouse_id": lobito.id,
            "items": [
                {
                    "product_id": product.id,
                    "item_category": "MEDICINE",
                    "carton_packing": pkg,
                    "cartons_dispatched": 1,
                    "dispatched_qty": 1 * pkg,
                }
            ],
        },
    )
    assert locked_edit.status_code == 400
