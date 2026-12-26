from datetime import date, timedelta
from fastapi.testclient import TestClient

from app.core.database import get_db
from app.db.reset_production_catalog_only import (
    DEFAULT_SA_EMAIL,
    DEFAULT_SA_PASSWORD,
    DEFAULT_SA_USERNAME,
    execute_production_catalog_reset,
)
from app.main import app
from app.models.entities import Product, Role, Warehouse
from tests.conftest import TestingSessionLocal


def test_full_end_to_end_system_uat_with_per_request_sessions():
    """
    Full-system End-to-End UAT using true production-style per-request sessions
    (each HTTP request creates a fresh Session and calls db.close() on teardown,
    immediately catching any missing db.commit(), detached-instance error,
    or zero-state crash across EVERY module in the application).
    """
    # Step 0: Start from a clean post-reset production database (catalog + 3 warehouses + viren.j)
    setup_db = TestingSessionLocal()
    try:
        execute_production_catalog_reset(setup_db)
        setup_db.commit()
        mulemba_id = setup_db.query(Warehouse).filter_by(code="MULEMBA").first().id
        palanca_id = setup_db.query(Warehouse).filter_by(code="PALANCA").first().id
        lobito_id = setup_db.query(Warehouse).filter_by(code="LOBITO").first().id
        roles = {r.code: r.id for r in setup_db.query(Role).all()}
        prod1 = setup_db.query(Product).order_by(Product.id.asc()).first()
        prod1_id = prod1.id
        prod1_sku = prod1.sku
        prod1_pack = int(prod1.units_per_carton or 24)
        total_active_skus = setup_db.query(Product).filter(Product.is_active == True).count()
    finally:
        setup_db.close()

    def production_style_get_db():
        req_db = TestingSessionLocal()
        try:
            yield req_db
        finally:
            req_db.close()

    app.dependency_overrides[get_db] = production_style_get_db
    try:
        with TestClient(app) as client:
            today = date.today()
            exp_near = today + timedelta(days=60)
            exp_mid = today + timedelta(days=240)

            # -----------------------------------------------------------------
            # 1. AUTHENTICATION & CLEAN ZERO-STATE GET AUDIT (ALL ENDPOINTS)
            # -----------------------------------------------------------------
            login_sa = client.post(
                "/api/v1/auth/login",
                json={"username": DEFAULT_SA_EMAIL, "password": DEFAULT_SA_PASSWORD},
            )
            assert login_sa.status_code == 200, login_sa.text
            sa_token = login_sa.json()["access_token"]
            sa_headers = {"Authorization": f"Bearer {sa_token}"}

            for url in [
                "/api/v1/dashboard/summary?warehouse_id=ALL",
                "/api/v1/dashboard/near-expiry?months=8&warehouse_id=ALL",
                "/api/v1/dashboard/discrepancies?warehouse_id=ALL",
                "/api/v1/dashboard/stock-runway?warehouse_id=ALL",
                "/api/v1/dashboard/categories?warehouse_id=ALL",
                "/api/v1/dashboard/top-products?warehouse_id=ALL",
                "/api/v1/dashboard/logistics-inflow?warehouse_id=ALL",
                "/api/v1/dashboard/live-stream?warehouse_id=ALL",
                "/api/v1/opening-stock/status",
                f"/api/v1/opening-stock/{mulemba_id}",
                "/api/v1/inventory-cycles/status",
                f"/api/v1/counts/cycle-status?warehouse_id={mulemba_id}",
                f"/api/v1/counts/products?count_type=CARTON&warehouse_id={mulemba_id}",
                f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id=ALL",
                f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={mulemba_id}",
                "/api/v1/shipments/arrivals",
                "/api/v1/shipments/transfers",
                "/api/v1/alerts/differences?warehouse_id=ALL",
                "/api/v1/alerts/near-expiry?months=8&warehouse_id=ALL",
                "/api/v1/hq/warehouse-status",
                "/api/v1/hq/master-inventory",
                "/api/v1/reports/warehouses",
                "/api/v1/reports/ALL/physical-inventories",
                f"/api/v1/reports/{mulemba_id}/net-inventory?year={today.year}",
                f"/api/v1/reports/ALL/net-inventory?year={today.year}",
                "/api/v1/admin/users",
                "/api/v1/admin/roles",
                "/api/v1/admin/tiles",
                "/api/v1/admin/lookups",
                "/api/v1/admin/counting-expiry-rules",
                "/api/v1/admin/logs?limit=20",
                f"/api/v1/tracking/inspect?q={prod1_sku}",
            ]:
                r = client.get(url, headers=sa_headers)
                assert r.status_code == 200, f"Clean-DB GET {url} failed: {r.status_code} {r.text}"

            # -----------------------------------------------------------------
            # 2. USERS, EMERGENCY PASSWORD RESET, DISABLE/ENABLE & LOOKUPS
            # -----------------------------------------------------------------
            sup_m_res = client.post(
                "/api/v1/admin/users",
                headers=sa_headers,
                json={
                    "username": "sup.mulemba",
                    "full_name": "Mulemba Supervisor",
                    "email": "sup.mulemba@allisons.co.ao",
                    "password": "PassUser@123",
                    "role_id": roles["SUPERVISOR"],
                    "warehouse_id": mulemba_id,
                },
            )
            assert sup_m_res.status_code == 200, sup_m_res.text
            sup_m_id = sup_m_res.json()["user_id"]

            sup_l_res = client.post(
                "/api/v1/admin/users",
                headers=sa_headers,
                json={
                    "username": "sup.lobito",
                    "full_name": "Lobito Supervisor",
                    "email": "sup.lobito@allisons.co.ao",
                    "password": "PassUser@123",
                    "role_id": roles["SUPERVISOR"],
                    "warehouse_id": lobito_id,
                },
            )
            assert sup_l_res.status_code == 200, sup_l_res.text

            # Counting staff with NO email & NO full_name
            for uname, role_code in [
                ("staff.carton", "CARTON_STAFF"),
                ("staff.loose", "LOOSE_STAFF"),
                ("staff.display", "DISPLAY_STAFF"),
            ]:
                sr = client.post(
                    "/api/v1/admin/users",
                    headers=sa_headers,
                    json={
                        "username": uname,
                        "password": "StaffUser@123",
                        "role_id": roles[role_code],
                        "warehouse_id": mulemba_id,
                    },
                )
                assert sr.status_code == 200, sr.text

            # Fresh GET /admin/users reflects persisted users
            users_list = client.get("/api/v1/admin/users", headers=sa_headers).json()
            assert {u["username"] for u in users_list} >= {
                DEFAULT_SA_USERNAME, "sup.mulemba", "sup.lobito", "staff.carton", "staff.loose", "staff.display"
            }

            # Disable -> rejected -> Re-enable -> accepted
            assert client.patch(
                f"/api/v1/admin/users/{sup_m_id}/status",
                headers=sa_headers,
                json={"is_active": False, "reason": "UAT disable check"},
            ).status_code == 200
            assert client.post(
                "/api/v1/auth/login",
                json={"username": "sup.mulemba", "password": "PassUser@123"},
            ).status_code in (400, 403)
            assert client.patch(
                f"/api/v1/admin/users/{sup_m_id}/status",
                headers=sa_headers,
                json={"is_active": True},
            ).status_code == 200

            # Lookup value create + toggle + delete commits cleanly
            lookups_all = client.get("/api/v1/admin/lookups", headers=sa_headers).json()
            first_type_code = lookups_all[0]["type_code"]
            lv = client.post(
                "/api/v1/admin/lookups/values",
                headers=sa_headers,
                json={"lookup_type_code": first_type_code, "key": "UAT_TEST_KEY", "label": "UAT Reason", "sort_order": 99},
            )
            assert lv.status_code == 200, lv.text
            lv_id = lv.json()["id"]
            assert client.patch(f"/api/v1/admin/lookups/values/{lv_id}/toggle", headers=sa_headers).status_code == 200
            assert client.delete(f"/api/v1/admin/lookups/values/{lv_id}", headers=sa_headers).status_code == 200

            sup_m_headers = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'username': 'sup.mulemba', 'password': 'PassUser@123'}).json()['access_token']}"}
            sup_l_headers = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'username': 'sup.lobito', 'password': 'PassUser@123'}).json()['access_token']}"}
            carton_headers = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'username': 'staff.carton', 'password': 'StaffUser@123'}).json()['access_token']}"}
            loose_headers = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'username': 'staff.loose', 'password': 'StaffUser@123'}).json()['access_token']}"}
            display_headers = {"Authorization": f"Bearer {client.post('/api/v1/auth/login', json={'username': 'staff.display', 'password': 'StaffUser@123'}).json()['access_token']}"}

            # -----------------------------------------------------------------
            # 3. PRODUCT CATALOG & BULK ALIAS COMMIT PERSISTENCE
            # -----------------------------------------------------------------
            new_prod = client.post(
                "/api/v1/products",
                headers=sa_headers,
                json={
                    "sku": "SKU-UAT-001",
                    "name": "UAT Cefixime 200mg",
                    "category": "Antibiotics",
                    "units_per_carton": 20,
                    "unit_of_measure": "Box",
                    "unit_price": 15.5,
                },
            )
            assert new_prod.status_code == 201, new_prod.text
            uat_prod_id = new_prod.json()["id"]
            assert client.put(
                f"/api/v1/products/{uat_prod_id}",
                headers=sa_headers,
                json={"unit_price": 18.0},
            ).status_code == 200
            assert client.patch(
                f"/api/v1/products/{uat_prod_id}/status?is_active=false",
                headers=sa_headers,
            ).status_code == 200
            assert client.patch(
                f"/api/v1/products/{uat_prod_id}/status?is_active=true",
                headers=sa_headers,
            ).status_code == 200

            # -----------------------------------------------------------------
            # 4. INITIAL OPENING STOCK (DRAFT -> LOCK -> UNLOCK -> RECOMMIT)
            # -----------------------------------------------------------------
            draft = client.post(
                f"/api/v1/opening-stock/{mulemba_id}/save",
                headers=sa_headers,
                json={
                    "opening_date": str(today),
                    "finalize_and_lock": False,
                    "items": [{"product_id": prod1_id, "total_units": 5 * prod1_pack}],
                },
            )
            assert draft.status_code == 200 and draft.json()["locked"] is False

            lock_res = client.post(
                f"/api/v1/opening-stock/{mulemba_id}/save",
                headers=sa_headers,
                json={
                    "opening_date": str(today),
                    "finalize_and_lock": True,
                    "items": [
                        {
                            "product_id": prod1_id,
                            "lots": [
                                {"batch_number": "UAT-B1", "expiry_date": str(exp_near), "total_units": 4 * prod1_pack},
                                {"batch_number": "UAT-B2", "expiry_date": str(exp_mid), "total_units": 6 * prod1_pack},
                            ],
                        }
                    ],
                },
            )
            assert lock_res.status_code == 200 and lock_res.json()["locked"] is True

            # Verify Daily Book Stock opening reflects committed 10 cartons in fresh request
            rec_m = client.get(
                f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={mulemba_id}",
                headers=sa_headers,
            ).json()
            p1_rec = next(r for r in rec_m["records"] if r["product_id"] == prod1_id)
            assert p1_rec["opening_stock"] == 10 * prod1_pack

            # Unlock + amend + recommit
            assert client.post(
                f"/api/v1/opening-stock/{mulemba_id}/unlock",
                headers=sa_headers,
                json={"reason": "UAT opening correction"},
            ).status_code == 200
            re_lock = client.post(
                f"/api/v1/opening-stock/{mulemba_id}/save",
                headers=sa_headers,
                json={
                    "opening_date": str(today),
                    "finalize_and_lock": True,
                    "amendment_reason": "UAT amended",
                    "items": [
                        {
                            "product_id": prod1_id,
                            "lots": [
                                {"batch_number": "UAT-B1", "expiry_date": str(exp_near), "total_units": 5 * prod1_pack},
                                {"batch_number": "UAT-B2", "expiry_date": str(exp_mid), "total_units": 6 * prod1_pack},
                            ],
                        }
                    ],
                },
            )
            assert re_lock.status_code == 200 and re_lock.json()["locked"] is True

            # -----------------------------------------------------------------
            # 5. ARRIVALS (SEA/AIR, EDIT) & TRANSFERS (IN_TRANSIT EDIT + APPROVE)
            # -----------------------------------------------------------------
            sea_arr = client.post(
                "/api/v1/shipments/arrivals",
                headers=sup_m_headers,
                json={
                    "warehouse_id": mulemba_id,
                    "freight_type": "CONTAINER",
                    "arrival_type": "SEA_SHIPMENT",
                    "received_date": str(today),
                    "supplier_name": "UAT Pharma Export",
                    "items": [{"product_id": prod1_id, "total_cartons": 2, "cartons_received": 2, "batch_number": "UAT-SEA-1", "expiry_date": str(exp_mid)}],
                },
            )
            assert sea_arr.status_code == 200, sea_arr.text
            sea_id = sea_arr.json()["arrival_id"]

            air_arr = client.post(
                "/api/v1/shipments/arrivals",
                headers=sup_m_headers,
                json={
                    "warehouse_id": mulemba_id,
                    "freight_type": "AIRLOT",
                    "arrival_type": "AIR_FREIGHT",
                    "received_date": str(today),
                    "supplier_name": "UAT Air Express",
                    "items": [{"product_id": prod1_id, "total_cartons": 1, "cartons_received": 1, "batch_number": "UAT-AIR-1", "expiry_date": str(exp_mid)}],
                },
            )
            assert air_arr.status_code == 200, air_arr.text

            # Super Admin edits sea arrival
            edit_arr = client.put(
                f"/api/v1/shipments/arrivals/{sea_id}",
                headers=sa_headers,
                json={
                    "edit_reason": "UAT container count adjustment",
                    "items": [{"product_id": prod1_id, "total_cartons": 3, "cartons_received": 3, "batch_number": "UAT-SEA-1", "expiry_date": str(exp_mid)}],
                },
            )
            assert edit_arr.status_code == 200, edit_arr.text

            # Dispatch Transfer Mulemba -> Lobito
            trf = client.post(
                "/api/v1/shipments/transfers",
                headers=sup_m_headers,
                json={
                    "warehouse_id": mulemba_id,
                    "to_warehouse_id": lobito_id,
                    "transfer_date": str(today),
                    "driver_name": "Carlos Driver",
                    "vehicle_plate": "LD-01-UA",
                    "items": [{"product_id": prod1_id, "item_category": "MEDICINE", "cartons_dispatched": 2}],
                },
            )
            assert trf.status_code == 200, trf.text
            trf_id = trf.json()["transfer_id"]
            trf_num = trf.json()["transfer_number"]

            # Initiating supervisor edits IN_TRANSIT transfer (1 carton instead of 2)
            trf_upd = client.put(
                f"/api/v1/shipments/transfers/{trf_id}",
                headers=sup_m_headers,
                json={
                    "to_warehouse_id": lobito_id,
                    "transfer_date": str(today),
                    "items": [{"product_id": prod1_id, "item_category": "MEDICINE", "cartons_dispatched": 1}],
                },
            )
            assert trf_upd.status_code == 200, trf_upd.text

            # Verify transfer shows incoming for Lobito, approve it
            lob_trfs = client.get("/api/v1/shipments/transfers", headers=sup_l_headers).json()
            lob_t = next(t for t in lob_trfs if t["id"] == trf_id)
            assert lob_t["is_incoming"] is True and lob_t["total_units"] == prod1_pack
            item_id_trf = lob_t["items"][0]["id"]

            appr = client.post(
                f"/api/v1/shipments/transfers/{trf_id}/approve",
                headers=sup_l_headers,
                json={"items": [{"item_id": item_id_trf, "received_cartons": 1, "received_loose_qty": 0}]},
            )
            assert appr.status_code == 200, appr.text

            # Locked against further edits after APPROVED
            assert client.put(
                f"/api/v1/shipments/transfers/{trf_id}",
                headers=sup_m_headers,
                json={
                    "to_warehouse_id": lobito_id,
                    "transfer_date": str(today),
                    "items": [{"product_id": prod1_id, "item_category": "MEDICINE", "cartons_dispatched": 1}],
                },
            ).status_code == 400

            # -----------------------------------------------------------------
            # 6. MONTHLY INVENTORY (START -> FLOOR COUNT -> SALES -> RECTIFY -> STOP)
            # -----------------------------------------------------------------
            s_lob = client.post(
                "/api/v1/inventory-cycles/start",
                headers=sa_headers,
                json={"warehouse_id": lobito_id, "period_start_date": str(today.replace(day=1)), "period_end_date": str(today)},
            )
            assert s_lob.status_code == 200, s_lob.text
            st1 = client.get("/api/v1/inventory-cycles/status", headers=sa_headers).json()
            assert {w["warehouse_id"]: w["is_active"] for w in st1["warehouses"]}[lobito_id] is True
            assert {w["warehouse_id"]: w["is_active"] for w in st1["warehouses"]}[mulemba_id] is False

            # Start all remaining warehouses
            s_all = client.post(
                "/api/v1/inventory-cycles/start",
                headers=sa_headers,
                json={"warehouse_id": None, "period_start_date": str(today.replace(day=1)), "period_end_date": str(today)},
            )
            assert s_all.status_code == 200 and len(s_all.json()["started_cycles"]) == 2
            st_all = client.get("/api/v1/inventory-cycles/status", headers=sa_headers).json()
            mulemba_cycle_id = next(w["active_cycle"]["id"] for w in st_all["warehouses"] if w["warehouse_id"] == mulemba_id)

            # Counting staff submit Carton (single + bulk), Loose, Display + edit + delete
            c_sub = client.post(
                "/api/v1/counts/submit",
                headers=carton_headers,
                json={"product_id": prod1_id, "count_type": "CARTON", "quantity": 12, "expiry_date": str(exp_mid)},
            )
            assert c_sub.status_code == 200, c_sub.text
            c_id = c_sub.json()["count_id"]
            assert client.put(
                f"/api/v1/counts/{c_id}",
                headers=carton_headers,
                json={"product_id": prod1_id, "count_type": "CARTON", "quantity": 13, "expiry_date": str(exp_mid)},
            ).status_code == 200
            assert client.post(
                "/api/v1/counts/submit-bulk",
                headers=loose_headers,
                json={
                    "count_type": "LOOSE",
                    "items": [{"product_id": prod1_id, "quantity": 5, "expiry_date": str(exp_near)}],
                },
            ).status_code == 200
            d_sub = client.post(
                "/api/v1/counts/submit",
                headers=display_headers,
                json={"product_id": prod1_id, "count_type": "DISPLAY", "quantity": 2},
            )
            assert d_sub.status_code == 200, d_sub.text

            # Verify persisted submissions
            assert len(client.get("/api/v1/counts/my-submissions?count_type=CARTON", headers=carton_headers).json()) == 1

            # Toggle expiry rule & revert cleanly
            assert client.put(
                "/api/v1/admin/counting-expiry-rules",
                headers=sa_headers,
                json={"mandatory_expiry_carton": False},
            ).json()["mandatory_expiry_carton"] is False
            assert client.put(
                "/api/v1/admin/counting-expiry-rules",
                headers=sa_headers,
                json={"mandatory_expiry_carton": True},
            ).json()["mandatory_expiry_carton"] is True

            # Monthly sheet + Sales Excel commit + Rectify
            m_sheet = client.get(f"/api/v1/inventory-cycles/{mulemba_cycle_id}/sheet", headers=sa_headers).json()
            assert len(m_sheet["items"]) == total_active_skus + 1  # +1 newly created UAT product
            p1_m = next(it for it in m_sheet["items"] if it["product_id"] == prod1_id)
            assert p1_m["sea_arrivals_qty"] == 3 * prod1_pack
            assert p1_m["air_arrivals_qty"] == prod1_pack
            assert p1_m["transfers_qty"] == prod1_pack

            assert client.post(
                f"/api/v1/inventory-cycles/{mulemba_cycle_id}/commit-sales-excel",
                headers=sa_headers,
                json={
                    "filename": "uat_monthly_sales.xlsx",
                    "rows": [{"product_id": prod1_id, "quantity": 10, "sales_amount": 100.0}],
                },
            ).status_code == 200

            assert client.post(
                f"/api/v1/inventory-cycles/{mulemba_cycle_id}/items/{p1_m['item_id']}/rectify",
                headers=sa_headers,
                json={
                    "carton_count": 14,
                    "loose_count": 5,
                    "display_count": 2,
                    "carton_lots": [{"expiry_date": str(exp_mid), "cartons": 14}],
                    "loose_lots": [{"expiry_date": str(exp_near), "loose": 5}],
                    "reason": "UAT supervisor recount adjustment",
                },
            ).status_code == 200

            # Stop all cycles -> commits COMPLETED status & resets Daily Book Stock session
            stop_all = client.post("/api/v1/inventory-cycles/stop", headers=sa_headers, json={"stop_all": True})
            assert stop_all.status_code == 200, stop_all.text
            assert client.get("/api/v1/inventory-cycles/status", headers=sa_headers).json()["any_active"] is False
            assert client.get(f"/api/v1/counts/cycle-status?warehouse_id={mulemba_id}", headers=sa_headers).json()["is_open"] is False

            # -----------------------------------------------------------------
            # 7. DAILY BOOK STOCK SALES UPLOAD, LOCKING & FINALIZE (LOBITO/PALANCA)
            # -----------------------------------------------------------------
            # Use Lobito (Wait: Lobito was reset via stop_all too! Check Lobito sheet first, or finalize Palanca which has an open session if not reset or start fresh day; wait: stop_all marks today's Daily session INVENTORY_DONE!)
            # Start tomorrow's session or upload daily sales to Lobito via Super Admin before finalizing? Let's test Supervisor on tomorrow or test Palanca sheet status:
            tomorrow = today + timedelta(days=1)
            daily_commit = client.post(
                f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={tomorrow}&warehouse_id={mulemba_id}",
                headers=sa_headers,
                json={
                    "filename": "uat_daily_sales.xlsx",
                    "rows": [{"product_id": prod1_id, "quantity": 6, "sales_amount": 60.0, "save_alias": True, "external_code": "UAT-EXT-1", "external_name": "UAT Alias"}],
                },
            )
            assert daily_commit.status_code == 200, daily_commit.text

            sh_tom = client.get(
                f"/api/v1/reconciliation/sheet?target_date={tomorrow}&warehouse_id={mulemba_id}",
                headers=sa_headers,
            ).json()
            assert sh_tom["daily_sales_uploaded"] is True
            tom_rec = next(r for r in sh_tom["records"] if r["product_id"] == prod1_id)
            assert tom_rec["sales_qty"] == 6

            assert client.put(
                "/api/v1/reconciliation/remarks",
                headers=sa_headers,
                json={"record_id": tom_rec["record_id"], "remarks": "UAT verified remark"},
            ).status_code == 200

            assert client.post(
                f"/api/v1/reconciliation/finalize?session_id={sh_tom['session']['id']}",
                headers=sa_headers,
            ).status_code == 200

            # Immutability lock verified in fresh request
            assert client.put(
                "/api/v1/reconciliation/sales",
                headers=sa_headers,
                json={"record_id": tom_rec["record_id"], "sales_qty": 99},
            ).status_code == 400

            # -----------------------------------------------------------------
            # 8. DASHBOARD, REPORTS, ALERTS, HQ MASTER & TRACKING POPULATED CHECK
            # -----------------------------------------------------------------
            assert client.get(f"/api/v1/dashboard/summary?warehouse_id=ALL&target_date={tomorrow}", headers=sa_headers).json()["sales_uploaded_count"] >= 1
            assert client.get(f"/api/v1/dashboard/stock-runway?warehouse_id=ALL&target_date={tomorrow}", headers=sa_headers).status_code == 200
            assert client.get("/api/v1/reports/ALL/physical-inventories", headers=sa_headers).json()["cycles"]
            rep_all = client.get(f"/api/v1/reports/ALL/net-inventory?year={today.year}", headers=sa_headers).json()
            assert rep_all["total_closing_units"] > 0
            trk = client.get(f"/api/v1/tracking/inspect?q={trf_num}", headers=sa_headers).json()
            assert any(r["reference_id"] == trf_num for r in trk["results"])
    finally:
        app.dependency_overrides.clear()
