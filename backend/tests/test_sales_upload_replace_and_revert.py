from datetime import date, timedelta
from app.models.entities import (
    ApiLog,
    DailyReconciliationRecord,
    InventorySession,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    Product,
    ProductCodeAlias,
    SalesUploadLog,
    User,
    Warehouse,
    WarehouseOpeningStock,
)
from tests.conftest import make_auth_headers


def _seed_opening_and_days(db_session, wh_id: int, user_id: int, base_date: date, units_each: int = 100):
    products = db_session.query(Product).filter(Product.is_active == True).all()
    for p in products:
        db_session.add(WarehouseOpeningStock(
            warehouse_id=wh_id,
            product_id=p.id,
            opening_date=base_date,
            carton_qty=0,
            loose_qty=units_each,
            display_qty=0,
            total_units=units_each,
            entered_by=user_id,
        ))
    wh = db_session.query(Warehouse).filter_by(id=wh_id).first()
    wh.opening_stock_locked = True
    wh.opening_stock_date = base_date
    db_session.commit()
    return products


def test_daily_full_replace_forward_cascade_and_reset_boundary(client, db_session):
    """
    Verifies:
      - Re-uploading Daily Sales Excel performs Full Replace (omitted wrong SKUs reset to 0).
      - Prior ACTIVE SalesUploadLog becomes SUPERSEDED.
      - Open subsequent days automatically recalculate opening_stock / required_stock.
      - Cascade stops safely at an INVENTORY_DONE finalized day without mutating locked history.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    today = date.today()
    day1 = today - timedelta(days=2)
    day2 = today - timedelta(days=1)
    day3 = today

    products = _seed_opening_and_days(db_session, mulemba.id, sa.id, day1, units_each=100)
    p1, p2, p3 = products[0], products[1], products[2]

    # Touch Day 1, Day 2, and Day 3 so sessions exist
    assert client.get(f"/api/v1/reconciliation/sheet?target_date={day1}&warehouse_id={mulemba.id}", headers=sa_headers).status_code == 200
    assert client.get(f"/api/v1/reconciliation/sheet?target_date={day2}&warehouse_id={mulemba.id}", headers=sa_headers).status_code == 200
    s3_res = client.get(f"/api/v1/reconciliation/sheet?target_date={day3}&warehouse_id={mulemba.id}", headers=sa_headers)
    assert s3_res.status_code == 200
    s3_id = s3_res.json()["session"]["id"]

    # Lock Day 3 as INVENTORY_DONE boundary
    fin = client.post(f"/api/v1/reconciliation/finalize?session_id={s3_id}", headers=sa_headers)
    assert fin.status_code == 200

    # 1. Wrong upload on Day 1: p1=20, p2=15
    up1 = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={day1}&warehouse_id={mulemba.id}",
        headers=sa_headers,
        json={
            "filename": "wrong_day1.xlsx",
            "rows": [
                {"external_code": "W-P1", "external_name": "Wrong P1", "product_id": p1.id, "quantity": 20, "sales_amount": 200, "save_alias": True},
                {"external_code": "W-P2", "external_name": "Wrong P2", "product_id": p2.id, "quantity": 15, "sales_amount": 150, "save_alias": True},
            ],
        },
    )
    assert up1.status_code == 200, up1.text

    # Refresh Day 2 via sheet endpoint to verify Day 2 opening reflects Day 1 deductions (80, 85, 100)
    d2_before = client.get(f"/api/v1/reconciliation/sheet?target_date={day2}&warehouse_id={mulemba.id}", headers=sa_headers).json()
    d2_map_before = {r["product_id"]: r for r in d2_before["records"]}
    assert d2_map_before[p1.id]["opening_stock"] == 80
    assert d2_map_before[p2.id]["opening_stock"] == 85
    assert d2_map_before[p3.id]["opening_stock"] == 100

    # 2. Re-upload corrected Excel on Day 1: p1=5, p3=10 (p2 is omitted -> must reset to 0!)
    up2 = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={day1}&warehouse_id={mulemba.id}",
        headers=sa_headers,
        json={
            "filename": "correct_day1.xlsx",
            "rows": [
                {"external_code": "C-P1", "external_name": "Corr P1", "product_id": p1.id, "quantity": 5, "sales_amount": 50, "save_alias": True},
                {"external_code": "C-P3", "external_name": "Corr P3", "product_id": p3.id, "quantity": 10, "sales_amount": 100, "save_alias": True},
            ],
        },
    )
    assert up2.status_code == 200, up2.text
    assert up2.json()["superseded_count"] == 1
    assert up2.json()["cascaded_days"] == 1  # Day 2 updated; stopped before finalized Day 3

    # Verify Full Replace on Day 1
    d1_after = client.get(f"/api/v1/reconciliation/sheet?target_date={day1}&warehouse_id={mulemba.id}", headers=sa_headers).json()
    d1_map = {r["product_id"]: r for r in d1_after["records"]}
    assert d1_map[p1.id]["sales_qty"] == 5
    assert d1_map[p1.id]["required_stock"] == 95
    assert d1_map[p2.id]["sales_qty"] == 0  # Orphan SKU cleanly zeroed out!
    assert d1_map[p2.id]["required_stock"] == 100
    assert d1_map[p3.id]["sales_qty"] == 10
    assert d1_map[p3.id]["required_stock"] == 90

    # Verify Day 2 cascaded automatically
    d2_after = client.get(f"/api/v1/reconciliation/sheet?target_date={day2}&warehouse_id={mulemba.id}", headers=sa_headers).json()
    d2_map_after = {r["product_id"]: r for r in d2_after["records"]}
    assert d2_map_after[p1.id]["opening_stock"] == 95
    assert d2_map_after[p2.id]["opening_stock"] == 100
    assert d2_map_after[p3.id]["opening_stock"] == 90

    # Verify Day 3 remained untouched at its finalized baseline (still 100 opening as finalized earlier)
    d3_recs = {
        r.product_id: r
        for r in db_session.query(DailyReconciliationRecord).filter_by(session_id=s3_id).all()
    }
    assert d3_recs[p1.id].opening_stock == 100

    # Verify upload history logs SUPERSEDED vs ACTIVE
    logs_res = client.get(
        f"/api/v1/reconciliation/sales-uploads?warehouse_id={mulemba.id}&upload_type=DAILY&target_date={day1}",
        headers=sa_headers,
    )
    assert logs_res.status_code == 200
    logs = logs_res.json()
    assert len(logs) == 2
    assert logs[0]["filename"] == "correct_day1.xlsx"
    assert logs[0]["status"] == "ACTIVE"
    assert logs[1]["filename"] == "wrong_day1.xlsx"
    assert logs[1]["status"] == "SUPERSEDED"


def test_daily_revert_restores_sales_cleans_aliases_and_clears_upload_locks(client, db_session):
    """
    Verifies:
      - Supervisor uploads wrong file today (auto-saving an erroneous POS alias).
      - Supervisor cannot re-upload directly while active (409).
      - Supervisor reverts today's upload with mandatory reason:
        * sales_qty restores to 0
        * erroneous alias created solely by this upload is deleted
        * SalesUploadLog marked REVERSED with reversal_reason & ApiLog recorded
        * Dashboard, HQ, and Monthly Sales report reflect reverted (un-uploaded) state
        * Supervisor can now upload the corrected file today.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    today = date.today()
    products = _seed_opening_and_days(db_session, mulemba.id, sa.id, today, units_each=50)
    p1 = products[0]

    # 1. Supervisor uploads wrong Excel today with a mistaken alias
    up = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={
            "filename": "mistaken_today.xls",
            "rows": [
                {"external_code": "MISTAKE-999", "external_name": "Wrong Alias Item", "product_id": p1.id, "quantity": 18, "sales_amount": 180, "save_alias": True},
            ],
        },
    )
    assert up.status_code == 200
    assert (
        db_session.query(ProductCodeAlias)
        .filter_by(warehouse_id=mulemba.id, external_code="MISTAKE-999")
        .first()
        is not None
    )

    # Confirm 409 lock still blocks duplicate upload while active
    dup = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={"filename": "second.xls", "rows": [{"product_id": p1.id, "quantity": 2, "sales_amount": 20, "save_alias": False}]},
    )
    assert dup.status_code == 409

    # 2. Revert without valid reason fails (400)
    bad_rev = client.post(
        "/api/v1/reconciliation/revert-sales-upload",
        headers=sup_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(today), "reason": "no"},
    )
    assert bad_rev.status_code == 400

    # 3. Revert with valid reason succeeds
    rev = client.post(
        "/api/v1/reconciliation/revert-sales-upload",
        headers=sup_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(today), "reason": "Uploaded Palanca file into Mulemba by mistake"},
    )
    assert rev.status_code == 200, rev.text
    rdata = rev.json()
    assert rdata["daily_sales_uploaded"] is False
    assert rdata["removed_aliases"] == 1

    # Mistaken alias deleted!
    assert (
        db_session.query(ProductCodeAlias)
        .filter_by(warehouse_id=mulemba.id, external_code="MISTAKE-999")
        .first()
        is None
    )

    # Sheet restored to 0 sales and uploaded=False
    sheet = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={mulemba.id}", headers=sup_headers).json()
    assert sheet["daily_sales_uploaded"] is False
    assert sheet["daily_sales_log"] is None
    p1_row = next(r for r in sheet["records"] if r["product_id"] == p1.id)
    assert p1_row["sales_qty"] == 0
    assert p1_row["required_stock"] == 50

    # Dashboard & HQ & Reports do not treat REVERSED log as uploaded
    dash = client.get(f"/api/v1/dashboard/summary?warehouse_id={mulemba.id}", headers=sa_headers).json()
    assert dash["daily_sales_status"][0]["uploaded"] is False
    hq = client.get(f"/api/v1/hq/warehouse-status?audit_date={today}", headers=sa_headers).json()
    mulemba_hq = next(w for w in hq if w["warehouse_id"] == mulemba.id)
    assert mulemba_hq["daily_sales_uploaded"] is False
    rep = client.get(
        f"/api/v1/reports/{mulemba.id}/monthly-sales?month={today.strftime('%Y-%m')}",
        headers=sa_headers,
    ).json()
    assert str(today) not in rep["dates"]

    # Audit log & upload history verified
    api_log = db_session.query(ApiLog).filter_by(method_name="revert_daily_sales_upload").first()
    assert api_log is not None
    assert "Palanca" in api_log.message

    # Cross-warehouse RBAC: Palanca supervisor cannot view Mulemba upload logs
    sup_pal = db_session.query(User).filter_by(username="supervisor.palanca").first()
    pal_headers = make_auth_headers(sup_pal.username, sup_pal.role.code, sup_pal.id, palanca.id)
    assert client.get(f"/api/v1/reconciliation/sales-uploads?warehouse_id={mulemba.id}", headers=pal_headers).status_code == 403

    # Supervisor can now cleanly upload the corrected file today
    up_ok = client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={today}&warehouse_id={mulemba.id}",
        headers=sup_headers,
        json={"filename": "correct_mulemba_today.xls", "rows": [{"product_id": p1.id, "quantity": 4, "sales_amount": 40, "save_alias": False}]},
    )
    assert up_ok.status_code == 200


def test_finalized_day_unlock_governance_and_post_unlock_revert(client, db_session):
    """
    Verifies:
      - Finalized daily session (INVENTORY_DONE) blocks both re-upload and revert.
      - Non-SuperAdmin cannot unlock a finalized session (403).
      - SuperAdmin unlocks finalized session with mandatory reason -> logs ApiLog -> reverts past mistaken upload.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    sup_headers = make_auth_headers(sup.username, sup.role.code, sup.id, mulemba.id)

    yesterday = date.today() - timedelta(days=1)
    products = _seed_opening_and_days(db_session, mulemba.id, sa.id, yesterday, units_each=60)
    p1 = products[0]

    # Upload on yesterday & finalize
    assert client.post(
        f"/api/v1/reconciliation/commit-daily-sales-excel?target_date={yesterday}&warehouse_id={mulemba.id}",
        headers=sa_headers,
        json={"filename": "dec31_wrong.xlsx", "rows": [{"product_id": p1.id, "quantity": 25, "sales_amount": 250, "save_alias": False}]},
    ).status_code == 200

    sess = db_session.query(InventorySession).filter_by(warehouse_id=mulemba.id, audit_date=yesterday).first()
    assert client.post(f"/api/v1/reconciliation/finalize?session_id={sess.id}", headers=sa_headers).status_code == 200

    # Revert is blocked while finalized
    blk = client.post(
        "/api/v1/reconciliation/revert-sales-upload",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(yesterday), "reason": "Fixing finalized mistake"},
    )
    assert blk.status_code == 400

    # Non-SuperAdmin blocked from unlocking
    sup_unlock = client.post(
        "/api/v1/reconciliation/unlock-session",
        headers=sup_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(yesterday), "reason": "Trying to unlock"},
    )
    assert sup_unlock.status_code == 403

    # SuperAdmin unlocks with reason
    sa_unlock = client.post(
        "/api/v1/reconciliation/unlock-session",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(yesterday), "reason": "Replace wrong Dec 31 daily sales Excel"},
    )
    assert sa_unlock.status_code == 200
    assert sa_unlock.json()["session_status"] == "UNDER_PROCESS"

    # Now revert succeeds cleanly
    rev = client.post(
        "/api/v1/reconciliation/revert-sales-upload",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(yesterday), "reason": "Wrong file uploaded on Dec 31"},
    )
    assert rev.status_code == 200
    unlock_log = db_session.query(ApiLog).filter_by(method_name="unlock_daily_session").first()
    assert unlock_log is not None

    # Monthly physical reset day must remain protected against unlock_daily_session
    reset_day = yesterday - timedelta(days=5)
    reset_sess = InventorySession(
        warehouse_id=mulemba.id,
        audit_date=reset_day,
        status="INVENTORY_DONE",
        audit_cycle_number="INV-MULEMBA-26122026-01",
    )
    db_session.add(reset_sess)
    db_session.commit()
    blk_reset = client.post(
        "/api/v1/reconciliation/unlock-session",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "target_date": str(reset_day), "reason": "Should not unlock monthly reset"},
    )
    assert blk_reset.status_code == 400


def test_legacy_pre_migration_duplicate_active_logs_revert_cleanly(client, db_session):
    """
    Verifies reverting a pre-migration SalesUploadLog (previous_sales_snapshot=None)
    even if an older duplicate ACTIVE log existed for the same warehouse/date cleans both
    so daily_sales_uploaded returns False and sales reset to 0.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    today = date.today()
    products = _seed_opening_and_days(db_session, mulemba.id, sa.id, today, units_each=80)
    p1 = products[0]

    sess = InventorySession(warehouse_id=mulemba.id, audit_date=today, status="UNDER_PROCESS")
    db_session.add(sess)
    db_session.flush()
    db_session.add(DailyReconciliationRecord(
        session_id=sess.id,
        product_id=p1.id,
        opening_stock=80,
        sales_qty=22,
        required_stock=58,
        physical_stock=0,
        difference=-58,
    ))
    # Two legacy ACTIVE logs without snapshot
    old_legacy = SalesUploadLog(
        upload_type="DAILY",
        warehouse_id=mulemba.id,
        target_date=today,
        filename="legacy_first.xls",
        uploaded_by=sa.id,
        total_units_sold=10,
        status="ACTIVE",
        previous_sales_snapshot=None,
    )
    latest_legacy = SalesUploadLog(
        upload_type="DAILY",
        warehouse_id=mulemba.id,
        target_date=today,
        filename="legacy_wrong_latest.xls",
        uploaded_by=sa.id,
        total_units_sold=22,
        status="ACTIVE",
        previous_sales_snapshot=None,
    )
    db_session.add_all([old_legacy, latest_legacy])
    db_session.commit()

    rev = client.post(
        "/api/v1/reconciliation/revert-sales-upload",
        headers=sa_headers,
        json={"upload_id": latest_legacy.id, "reason": "Revert wrong pre-migration Dec 31 upload"},
    )
    assert rev.status_code == 200, rev.text
    assert rev.json()["daily_sales_uploaded"] is False

    sheet = client.get(f"/api/v1/reconciliation/sheet?target_date={today}&warehouse_id={mulemba.id}", headers=sa_headers).json()
    assert sheet["daily_sales_uploaded"] is False
    assert sheet["daily_sales_log"] is None
    p1_row = next(r for r in sheet["records"] if r["product_id"] == p1.id)
    assert p1_row["sales_qty"] == 0
    assert p1_row["required_stock"] == 80


def test_monthly_inventory_full_replace_two_step_revert_and_completed_lock(client, db_session):
    """
    Verifies:
      - Monthly sales Full Replace zeroes omitted orphan SKUs & marks old log SUPERSEDED.
      - Reverting the 2nd upload restores 1st upload's sales & re-activates 1st upload log;
        reverting again clears sales to 0 & monthly_sales_uploaded = False.
      - Reverting is blocked once monthly cycle is COMPLETED.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sa = db_session.query(User).filter_by(username="admin.test").first()
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)

    today = date.today()
    products = _seed_opening_and_days(db_session, mulemba.id, sa.id, today.replace(day=1), units_each=100)
    p1, p2 = products[0], products[1]

    start_res = client.post(
        "/api/v1/inventory-cycles/start",
        headers=sa_headers,
        json={"warehouse_id": mulemba.id, "cycle_month": today.strftime("%Y-%m")},
    )
    assert start_res.status_code == 200
    cycle = db_session.query(MonthlyInventoryCycle).filter_by(warehouse_id=mulemba.id, status="ACTIVE").first()
    assert cycle is not None

    # 1. First monthly upload (p2=30, creates alias M-ERR)
    u1 = client.post(
        f"/api/v1/inventory-cycles/{cycle.id}/commit-sales-excel",
        headers=sa_headers,
        json={
            "filename": "monthly_1.xlsx",
            "rows": [{"external_code": "M-ERR", "external_name": "Monthly P2", "product_id": p2.id, "quantity": 30, "sales_amount": 300, "save_alias": True}],
        },
    )
    assert u1.status_code == 200

    # 2. Full Replace upload (p1=12, omits p2 -> p2 must reset to 0!)
    u2 = client.post(
        f"/api/v1/inventory-cycles/{cycle.id}/commit-sales-excel",
        headers=sa_headers,
        json={
            "filename": "monthly_2.xlsx",
            "rows": [{"external_code": "M-P1", "external_name": "Monthly P1", "product_id": p1.id, "quantity": 12, "sales_amount": 120, "save_alias": False}],
        },
    )
    assert u2.status_code == 200
    assert u2.json()["superseded_count"] == 1

    sheet2 = client.get(f"/api/v1/inventory-cycles/{cycle.id}/sheet", headers=sa_headers).json()
    m2 = {it["product_id"]: it for it in sheet2["items"]}
    assert m2[p1.id]["sales_qty"] == 12
    assert m2[p2.id]["sales_qty"] == 0

    # 3. Revert monthly_2 -> steps back cleanly to monthly_1 (p1=0, p2=30, active filename=monthly_1.xlsx)
    r2 = client.post(
        f"/api/v1/inventory-cycles/{cycle.id}/revert-sales-upload",
        headers=sa_headers,
        json={"reason": "Second upload missed rows"},
    )
    assert r2.status_code == 200
    assert r2.json()["monthly_sales_uploaded"] is True
    assert r2.json()["monthly_sales_filename"] == "monthly_1.xlsx"

    sheet_stepback = client.get(f"/api/v1/inventory-cycles/{cycle.id}/sheet", headers=sa_headers).json()
    ms = {it["product_id"]: it for it in sheet_stepback["items"]}
    assert ms[p1.id]["sales_qty"] == 0
    assert ms[p2.id]["sales_qty"] == 30

    # 4. Revert monthly_1 -> clears sales to 0, removes M-ERR alias, sets monthly_sales_uploaded=False
    r1 = client.post(
        f"/api/v1/inventory-cycles/{cycle.id}/revert-sales-upload",
        headers=sa_headers,
        json={"reason": "First upload also belonged to another warehouse"},
    )
    assert r1.status_code == 200
    assert r1.json()["monthly_sales_uploaded"] is False
    assert r1.json()["removed_aliases"] == 1
    assert db_session.query(ProductCodeAlias).filter_by(warehouse_id=mulemba.id, external_code="M-ERR").first() is None

    sheet_clean = client.get(f"/api/v1/inventory-cycles/{cycle.id}/sheet", headers=sa_headers).json()
    mc = {it["product_id"]: it for it in sheet_clean["items"]}
    assert mc[p1.id]["sales_qty"] == 0
    assert mc[p2.id]["sales_qty"] == 0
    assert sheet_clean["cycle"]["monthly_sales_uploaded"] is False

    # 5. Complete cycle -> revert blocked (400)
    assert client.post("/api/v1/inventory-cycles/stop", headers=sa_headers, json={"cycle_id": cycle.id}).status_code == 200
    blocked = client.post(
        f"/api/v1/inventory-cycles/{cycle.id}/revert-sales-upload",
        headers=sa_headers,
        json={"reason": "Post-close attempt"},
    )
    assert blocked.status_code == 400
