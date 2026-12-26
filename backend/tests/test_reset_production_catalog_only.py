from datetime import date, timedelta
from app.db.reset_production_catalog_only import (
    DEFAULT_SA_EMAIL,
    DEFAULT_SA_NAME,
    DEFAULT_SA_PASSWORD,
    DEFAULT_SA_USERNAME,
    collect_production_reset_preview,
    execute_production_catalog_reset,
)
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


def test_production_reset_preserves_catalog_aliases_and_seeds_viren_superadmin(client, db_session):
    """
    Verifies post-demo go-live reset:
      1) Clears ALL operational data, quantities, inventory cycles, arrivals, transfers,
         opening stocks, opening stock locks/dates, API logs, and dummy users.
      2) Strictly preserves ALL Products (all fields/prices/packaging) and ProductCodeAliases.
      3) Seeds ONLY default Super Admin (viren.j / Viren Joshi / virenjoshi956@gmail.com / Superadmin@1234).
      4) Allows fresh login, fresh Opening Stock setup, Daily Book Stock, and Counting Staff creation (no email).
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    old_sa = db_session.query(User).filter_by(username="admin.test").first()
    old_counter = db_session.query(User).filter_by(username="counter.carton").first()
    products = db_session.query(Product).order_by(Product.id.asc()).all()
    p1 = products[0]

    # Attach product aliases + set distinct product details to confirm 100% preservation
    db_session.add(ProductCodeAlias(
        product_id=p1.id,
        warehouse_id=None,
        external_code="POS-001",
        external_name="Amoxil POS All WH",
    ))
    db_session.add(ProductCodeAlias(
        product_id=p1.id,
        warehouse_id=mulemba.id,
        external_code="MUL-001",
        external_name="Amoxil Mulemba POS",
    ))
    db_session.flush()

    snapshot_products = [
        (p.id, p.sku, p.name, p.product_type, p.product_packaging, p.category, p.units_per_carton, p.unit_of_measure, float(p.unit_price or 0), p.is_active)
        for p in db_session.query(Product).order_by(Product.id.asc()).all()
    ]
    snapshot_aliases = [
        (a.id, a.warehouse_id, a.external_code, a.external_name, a.product_id)
        for a in db_session.query(ProductCodeAlias).order_by(ProductCodeAlias.id.asc()).all()
    ]

    # Populate opening stock + locks + arrivals + transfers + sessions + counts + monthly cycles
    today = date.today()
    for wh in (mulemba, palanca, lobito):
        wh.opening_stock_locked = True
        wh.opening_stock_date = today - timedelta(days=5)
        wh.opening_stock_locked_by = old_sa.id
        wh.opening_stock_amended = True
        wh.opening_stock_edit_count = 2
        wh.opening_stock_last_unlocked_by = old_sa.id
        wh.opening_stock_last_unlock_reason = "Demo adjustment"

    db_session.add(WarehouseOpeningStock(
        warehouse_id=mulemba.id,
        product_id=p1.id,
        opening_date=today - timedelta(days=5),
        total_units=2400,
        entered_by=old_sa.id,
    ))
    db_session.add(WarehouseOpeningStockLot(
        warehouse_id=mulemba.id,
        product_id=p1.id,
        opening_date=today - timedelta(days=5),
        expiry_date=today + timedelta(days=180),
        total_units=2400,
    ))
    db_session.add(WarehouseOpeningStockAuditLog(
        warehouse_id=mulemba.id,
        action="COMMIT_LOCK",
        performed_by=old_sa.id,
        reason="Demo seed",
    ))

    sess = InventorySession(warehouse_id=mulemba.id, audit_date=today, status="UNDER_PROCESS")
    db_session.add(sess)
    db_session.flush()
    db_session.add(DailyReconciliationRecord(
        session_id=sess.id,
        product_id=p1.id,
        opening_stock=2400,
        physical_stock=2400,
        required_stock=2400,
    ))
    db_session.add(PhysicalCount(
        session_id=sess.id,
        product_id=p1.id,
        count_type="CARTON",
        quantity=100,
        submitted_by=old_counter.id,
    ))

    arr = ShipmentArrival(
        shipment_number="SHP-01/26",
        warehouse_id=mulemba.id,
        arrival_type="SEA_SHIPMENT",
        tracking_bl_number="BL-DEMO-1",
        received_date=today,
        received_by=old_sa.id,
    )
    db_session.add(arr)
    db_session.flush()
    db_session.add(ShipmentArrivalItem(
        arrival_id=arr.id,
        product_id=p1.id,
        total_cartons=10,
        total_units=240,
        cartons_received=10,
        units_received=240,
    ))
    db_session.add(ShipmentArrivalAuditLog(
        arrival_id=arr.id,
        action="EDIT",
        performed_by=old_sa.id,
        reason="Demo edit",
    ))

    trf = Transfer(
        transfer_number="01/26",
        from_warehouse_id=mulemba.id,
        to_warehouse_id=palanca.id,
        status="IN_TRANSIT",
        dispatched_by=old_sa.id,
    )
    db_session.add(trf)
    db_session.flush()
    db_session.add(TransferItem(
        transfer_id=trf.id,
        product_id=p1.id,
        carton_packing=24,
        cartons_dispatched=2,
        dispatched_qty=48,
    ))

    cycle = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month=today.strftime("%Y-%m"),
        period_start_date=today.replace(day=1),
        period_end_date=today,
        cycle_code="INV-MULEMBA-202612-01",
        status="ACTIVE",
        started_by=old_sa.id,
    )
    db_session.add(cycle)
    db_session.flush()
    m_item = MonthlyInventoryItem(cycle_id=cycle.id, product_id=p1.id, opening_stock=2400)
    db_session.add(m_item)
    db_session.flush()
    db_session.add(MonthlyInventoryRectificationLog(
        cycle_id=cycle.id,
        monthly_item_id=m_item.id,
        product_id=p1.id,
        performed_by=old_sa.id,
        reason="Demo rectify",
    ))
    db_session.add(SalesUploadLog(
        upload_type="DAILY",
        warehouse_id=mulemba.id,
        target_date=today,
        filename="demo_sales.xlsx",
        uploaded_by=old_sa.id,
    ))
    db_session.add(ApiLog(username=old_sa.username, level="INFO", message="Demo API call"))
    db_session.commit()

    # Dry-run preview must NOT mutate anything
    preview = collect_production_reset_preview(db_session)
    assert preview["preserved"]["products"] == len(snapshot_products)
    assert preview["preserved"]["product_code_aliases"] == len(snapshot_aliases)
    assert len(preview["existing_users"]) == 7
    assert preview["purge_counts"]["warehouse_opening_stocks"] == 1
    assert preview["purge_counts"]["shipment_arrivals"] == 1
    assert preview["purge_counts"]["transfers"] == 1

    # Execute clean production reset
    summary = execute_production_catalog_reset(db_session)
    assert summary["preserved_products"] == len(snapshot_products)
    assert summary["preserved_aliases"] == len(snapshot_aliases)
    assert summary["unlocked_warehouses"] == 3

    # 1) Product Catalog + Aliases 100% preserved field-for-field
    after_products = [
        (p.id, p.sku, p.name, p.product_type, p.product_packaging, p.category, p.units_per_carton, p.unit_of_measure, float(p.unit_price or 0), p.is_active)
        for p in db_session.query(Product).order_by(Product.id.asc()).all()
    ]
    after_aliases = [
        (a.id, a.warehouse_id, a.external_code, a.external_name, a.product_id)
        for a in db_session.query(ProductCodeAlias).order_by(ProductCodeAlias.id.asc()).all()
    ]
    assert after_products == snapshot_products
    assert after_aliases == snapshot_aliases

    # 2) All transactions, opening stock, and logs are zero
    for mdl in (
        MonthlyInventoryRectificationLog,
        PhysicalCount,
        SalesUploadLog,
        MonthlyInventoryItem,
        MonthlyInventoryCycle,
        DailyReconciliationRecord,
        InventorySession,
        ShipmentArrivalAuditLog,
        ShipmentArrivalItem,
        ShipmentArrival,
        TransferItem,
        Transfer,
        WarehouseOpeningStockLot,
        WarehouseOpeningStockAuditLog,
        WarehouseOpeningStock,
        ApiLog,
    ):
        assert db_session.query(mdl).count() == 0

    # 3) Warehouses unlocked with clean opening stock state
    for wh in db_session.query(Warehouse).all():
        assert wh.opening_stock_locked is False
        assert wh.opening_stock_date is None
        assert wh.opening_stock_locked_by is None
        assert wh.opening_stock_amended is False
        assert wh.opening_stock_edit_count == 0

    # 4) Sole remaining user is Viren Joshi (viren.j)
    users = db_session.query(User).all()
    assert len(users) == 1
    sa = users[0]
    assert sa.username == DEFAULT_SA_USERNAME
    assert sa.full_name == DEFAULT_SA_NAME
    assert sa.email == DEFAULT_SA_EMAIL
    assert sa.role.code == "SUPER_ADMIN"

    # 5) Login works via username AND email with Superadmin@1234; old users fail
    old_login = client.post("/api/v1/auth/login", json={"username": "admin.test", "password": "testpass123"})
    assert old_login.status_code == 401

    login_u = client.post("/api/v1/auth/login", json={"username": DEFAULT_SA_USERNAME, "password": DEFAULT_SA_PASSWORD})
    assert login_u.status_code == 200
    assert login_u.json()["user"]["full_name"] == DEFAULT_SA_NAME

    login_e = client.post("/api/v1/auth/login", json={"username": DEFAULT_SA_EMAIL, "password": DEFAULT_SA_PASSWORD})
    assert login_e.status_code == 200

    # 6) Post-reset workflow check: create counting staff with no email & lock opening stock
    sa_headers = {"Authorization": f"Bearer {login_u.json()['access_token']}"}
    carton_role = db_session.query(Role).filter_by(code="CARTON_STAFF").first()
    staff_res = client.post(
        "/api/v1/admin/users",
        headers=sa_headers,
        json={
            "username": "new.counter",
            "password": "CounterPass@123",
            "role_id": carton_role.id,
            "warehouse_id": mulemba.id,
        },
    )
    assert staff_res.status_code == 200

    # Confirm catalog still loads cleanly on /products and /opening-stock
    prods_res = client.get("/api/v1/products", headers=sa_headers)
    assert prods_res.status_code == 200
    assert len(prods_res.json()) == len(snapshot_products)

    open_save = client.post(
        f"/api/v1/opening-stock/{mulemba.id}/save",
        headers=sa_headers,
        json={
            "opening_date": str(today),
            "finalize_and_lock": True,
            "items": [{"product_id": p1.id, "total_units": 500}],
        },
    )
    assert open_save.status_code == 200


def test_post_reset_zero_state_all_endpoints_and_all_counting_roles_uat(client, db_session):
    """
    Production Go-Live UAT on clean post-reset state:
      1) Verifies every page endpoint across ALL modules returns HTTP 200 on empty operations.
      2) Creates Carton, Loose, and Display Staff with username + password only (no email/full_name).
      3) Updates counting staff cleanly without email, and verifies each staff can log in and load terminal.
    """
    execute_production_catalog_reset(db_session)

    # 1. Login as Viren Joshi
    login_res = client.post(
        "/api/v1/auth/login",
        json={"username": DEFAULT_SA_USERNAME, "password": DEFAULT_SA_PASSWORD},
    )
    assert login_res.status_code == 200
    sa_headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()

    # 2. Verify every page API endpoint handles empty operational state cleanly
    zero_state_endpoints = [
        "/api/v1/auth/me",
        "/api/v1/products",
        "/api/v1/opening-stock/status",
        f"/api/v1/opening-stock/{mulemba.id}",
        "/api/v1/dashboard/summary?warehouse_id=ALL",
        f"/api/v1/dashboard/summary?warehouse_id={mulemba.id}",
        "/api/v1/dashboard/stock-runway?warehouse_id=ALL",
        "/api/v1/dashboard/near-expiry?warehouse_id=ALL",
        "/api/v1/dashboard/discrepancies?warehouse_id=ALL",
        "/api/v1/dashboard/logistics-inflow?warehouse_id=ALL",
        "/api/v1/dashboard/live-stream?warehouse_id=ALL",
        "/api/v1/hq/warehouse-status",
        "/api/v1/hq/master-inventory",
        f"/api/v1/reconciliation/sheet?warehouse_id={mulemba.id}",
        f"/api/v1/reconciliation/sales-uploads?warehouse_id={mulemba.id}",
        "/api/v1/inventory-cycles/status",
        "/api/v1/reports/warehouses",
        f"/api/v1/reports/{mulemba.id}/physical-inventories",
        f"/api/v1/reports/{mulemba.id}/net-inventory",
        f"/api/v1/shipments/arrivals?warehouse_id={mulemba.id}",
        "/api/v1/shipments/arrivals/next-number",
        f"/api/v1/shipments/transfers?warehouse_id={mulemba.id}",
        "/api/v1/shipments/transfers/next-number",
        f"/api/v1/shipments/warehouse-lots?warehouse_id={mulemba.id}",
        "/api/v1/tracking/inspect?q=ALIS",
        "/api/v1/alerts/differences?warehouse_id=ALL",
        "/api/v1/alerts/near-expiry?months=8&warehouse_id=ALL",
        "/api/v1/admin/users",
        "/api/v1/admin/tiles",
        "/api/v1/admin/lookups",
        "/api/v1/admin/counting-expiry-rules",
        "/api/v1/admin/logs?limit=25",
    ]
    for url in zero_state_endpoints:
        resp = client.get(url, headers=sa_headers)
        assert resp.status_code == 200, f"GET {url} returned {resp.status_code}: {resp.text}"

    # 3. Create all 3 Counting Staff roles with ONLY username & password
    roles = {r.code: r for r in db_session.query(Role).all()}
    staff_specs = [
        ("carton.only", "PassCarton@123", "CARTON_STAFF", "CARTON"),
        ("loose.only", "PassLoose@123", "LOOSE_STAFF", "LOOSE"),
        ("display.only", "PassDisplay@123", "DISPLAY_STAFF", "DISPLAY"),
    ]
    for uname, pwd, role_code, count_type in staff_specs:
        c_res = client.post(
            "/api/v1/admin/users",
            headers=sa_headers,
            json={
                "username": uname,
                "password": pwd,
                "role_id": roles[role_code].id,
                "warehouse_id": mulemba.id,
            },
        )
        assert c_res.status_code == 200, c_res.text
        created_uid = c_res.json()["user_id"]
        assert c_res.json()["email"] is None
        assert c_res.json()["full_name"] == uname

        # Edit profile while keeping email & full_name omitted
        u_res = client.put(
            f"/api/v1/admin/users/{created_uid}",
            headers=sa_headers,
            json={
                "role_id": roles[role_code].id,
                "warehouse_id": mulemba.id,
            },
        )
        assert u_res.status_code == 200, u_res.text

        # Staff logs in and loads counting terminal cleanly
        st_login = client.post("/api/v1/auth/login", json={"username": uname, "password": pwd})
        assert st_login.status_code == 200
        st_headers = {"Authorization": f"Bearer {st_login.json()['access_token']}"}
        cyc = client.get(f"/api/v1/counts/cycle-status?warehouse_id={mulemba.id}", headers=st_headers)
        assert cyc.status_code == 200
        assert cyc.json()["is_open"] is False
        pr = client.get(f"/api/v1/counts/products?count_type={count_type}&warehouse_id={mulemba.id}", headers=st_headers)
        assert pr.status_code == 200
        subs = client.get(f"/api/v1/counts/my-submissions?count_type={count_type}", headers=st_headers)
        assert subs.status_code == 200
        assert subs.json() == []


def test_start_monthly_inventory_commits_on_clean_db_with_per_request_sessions():
    """
    Regression test for production clean-start blocker:
    On a zero-transaction clean DB (0 arrivals, 0 transfers, 0 counts),
    sync_monthly_cycle() finishes with changed=False and does NOT call db.commit().
    start_monthly_inventory() MUST commit unconditionally before returning so that
    subsequent fresh-session requests see ACTIVE cycles and OPEN floor counting.
    """
    from fastapi.testclient import TestClient
    from app.core.database import get_db
    from app.main import app
    from tests.conftest import TestingSessionLocal

    # 1. Reset test DB cleanly and commit so fresh per-request sessions see it
    setup_db = TestingSessionLocal()
    try:
        execute_production_catalog_reset(setup_db)
        setup_db.commit()
        mulemba_id = setup_db.query(Warehouse).filter_by(code="MULEMBA").first().id
        palanca_id = setup_db.query(Warehouse).filter_by(code="PALANCA").first().id
        lobito_id = setup_db.query(Warehouse).filter_by(code="LOBITO").first().id
        expected_product_count = setup_db.query(Product).count()
    finally:
        setup_db.close()

    # 2. Override get_db with true per-request session lifecycle (close = rollback if uncommitted)
    def production_style_get_db():
        req_db = TestingSessionLocal()
        try:
            yield req_db
        finally:
            req_db.close()

    app.dependency_overrides[get_db] = production_style_get_db
    try:
        with TestClient(app) as per_req_client:
            login_res = per_req_client.post(
                "/api/v1/auth/login",
                json={"username": DEFAULT_SA_USERNAME, "password": DEFAULT_SA_PASSWORD},
            )
            assert login_res.status_code == 200, login_res.text
            headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

            # Start Monthly Inventory for Lobito ONLY on an empty operational DB
            start_lobito = per_req_client.post(
                "/api/v1/inventory-cycles/start",
                headers=headers,
                json={
                    "warehouse_id": lobito_id,
                    "period_start_date": "2026-12-01",
                    "period_end_date": "2026-12-31",
                },
            )
            assert start_lobito.status_code == 200, start_lobito.text
            lobito_code = start_lobito.json()["started_cycles"][0]
            assert lobito_code.startswith("INV-LOBITO-")

            # Fresh HTTP request MUST see Lobito ACTIVE / OPEN in /inventory-cycles/status
            status_res = per_req_client.get("/api/v1/inventory-cycles/status", headers=headers)
            assert status_res.status_code == 200, status_res.text
            status_data = status_res.json()
            assert status_data["any_active"] is True
            wh_map = {w["warehouse_id"]: w for w in status_data["warehouses"]}
            assert wh_map[lobito_id]["is_active"] is True
            assert wh_map[lobito_id]["active_cycle"]["cycle_code"] == lobito_code
            assert wh_map[mulemba_id]["is_active"] is False
            assert wh_map[palanca_id]["is_active"] is False
            assert any(h["cycle_code"] == lobito_code for h in status_data["history"])

            # Floor counting status: Lobito OPEN, Mulemba still CLOSED
            lobito_count_st = per_req_client.get(
                f"/api/v1/counts/cycle-status?warehouse_id={lobito_id}", headers=headers
            )
            assert lobito_count_st.status_code == 200
            assert lobito_count_st.json()["is_open"] is True
            assert lobito_count_st.json()["cycle_code"] == lobito_code

            mulemba_count_st = per_req_client.get(
                f"/api/v1/counts/cycle-status?warehouse_id={mulemba_id}", headers=headers
            )
            assert mulemba_count_st.status_code == 200
            assert mulemba_count_st.json()["is_open"] is False

            # Cycle sheet should load cleanly with all catalog SKUs
            lobito_cycle_id = wh_map[lobito_id]["active_cycle"]["id"]
            sheet_res = per_req_client.get(
                f"/api/v1/inventory-cycles/{lobito_cycle_id}/sheet", headers=headers
            )
            assert sheet_res.status_code == 200
            assert len(sheet_res.json()["items"]) == expected_product_count

            # Start All remaining warehouses (Mulemba + Palanca)
            start_all = per_req_client.post(
                "/api/v1/inventory-cycles/start",
                headers=headers,
                json={
                    "warehouse_id": None,
                    "period_start_date": "2026-12-01",
                    "period_end_date": "2026-12-31",
                },
            )
            assert start_all.status_code == 200, start_all.text
            assert len(start_all.json()["started_cycles"]) == 2

            status_all = per_req_client.get("/api/v1/inventory-cycles/status", headers=headers).json()
            assert all(w["is_active"] is True for w in status_all["warehouses"])
            assert per_req_client.get(
                f"/api/v1/counts/cycle-status?warehouse_id={mulemba_id}", headers=headers
            ).json()["is_open"] is True

            # Stopping Lobito commits cleanly too
            stop_lobito = per_req_client.post(
                "/api/v1/inventory-cycles/stop",
                headers=headers,
                json={"warehouse_id": lobito_id},
            )
            assert stop_lobito.status_code == 200, stop_lobito.text
            after_stop = {
                w["warehouse_id"]: w["is_active"]
                for w in per_req_client.get("/api/v1/inventory-cycles/status", headers=headers).json()["warehouses"]
            }
            assert after_stop[lobito_id] is False
            assert after_stop[mulemba_id] is True
            assert after_stop[palanca_id] is True
    finally:
        app.dependency_overrides.clear()


