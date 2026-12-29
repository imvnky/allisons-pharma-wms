from datetime import date

from tests.conftest import make_auth_headers
from app.db.fix_palanca_monthly_sale import execute_palanca_monthly_sale_fix, _build_plan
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
)


def _auth_header(db, username="admin.test"):
    user = db.query(User).filter(User.username == username).first()
    return make_auth_headers(user.username, user.role.code, user.id, user.warehouse_id)


def test_fix_palanca_monthly_sale_updates_only_target_item_and_preserves_everything_else(db_session, client):
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()

    # Create target product (ALIS-SIMBA-B-LSAMO) and sibling (ALIS-SIMBA-KOF-PASTILHAS)
    simba_balsamo = Product(
        sku="ALIS-SIMBA-B-LSAMO",
        name="SIMBA BÁLSAMO",
        category="Topicals",
        units_per_carton=360,
        unit_price=100.0,
    )
    simba_kof = Product(
        sku="ALIS-SIMBA-KOF-PASTILHAS",
        name="SIMBA KOF Pastilhas",
        category="Respiratory",
        units_per_carton=18,
        unit_price=50.0,
    )
    db_session.add_all([simba_balsamo, simba_kof])
    db_session.flush()

    # Optional mistaken alias on PALANCA (should remain untouched unless delete_alias_ids specified)
    good_alias = ProductCodeAlias(
        warehouse_id=palanca.id,
        external_code="SIMBA-BAL",
        external_name="SIMBA BALSAMO 20G",
        product_id=simba_balsamo.id,
    )
    db_session.add(good_alias)

    # Create COMPLETED Palanca 2026-12 cycle matching screenshot state
    pal_cycle = MonthlyInventoryCycle(
        warehouse_id=palanca.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 12, 1),
        period_end_date=date(2026, 12, 31),
        cycle_code="INV-PALANCA-202612-01",
        status="COMPLETED",
        started_by=sa.id,
        stopped_by=sa.id,
        monthly_sales_uploaded=True,
        monthly_sales_filename="palanca_dec_sales.xlsx",
    )
    # Unrelated Mulemba cycle with identical product/sales must stay untouched
    mul_cycle = MonthlyInventoryCycle(
        warehouse_id=mulemba.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 12, 1),
        period_end_date=date(2026, 12, 31),
        cycle_code="INV-MULEMBA-202612-01",
        status="COMPLETED",
        started_by=sa.id,
        stopped_by=sa.id,
    )
    db_session.add_all([pal_cycle, mul_cycle])
    db_session.flush()

    m_balsamo = MonthlyInventoryItem(
        cycle_id=pal_cycle.id,
        product_id=simba_balsamo.id,
        opening_stock=0,
        arrivals_qty=0,
        transfers_qty=0,
        sales_qty=307,
        carton_count=0,
        loose_count=0,
        display_count=0,
        book_stock=-307,
        physical_stock=0,
        variance=307,
    )
    m_kof = MonthlyInventoryItem(
        cycle_id=pal_cycle.id,
        product_id=simba_kof.id,
        opening_stock=86,
        arrivals_qty=360,
        internal_arrivals_qty=360,
        transfers_qty=0,
        sales_qty=307,
        carton_count=7,
        loose_count=13,
        display_count=0,
        book_stock=139,
        physical_stock=139,
        variance=0,
    )
    mul_balsamo = MonthlyInventoryItem(
        cycle_id=mul_cycle.id,
        product_id=simba_balsamo.id,
        opening_stock=500,
        arrivals_qty=0,
        transfers_qty=0,
        sales_qty=307,
        carton_count=0,
        loose_count=193,
        display_count=0,
        book_stock=193,
        physical_stock=193,
        variance=0,
    )
    db_session.add_all([m_balsamo, m_kof, mul_balsamo])

    # Create reset InventorySession linked to COMPLETED pal_cycle (like stop_monthly_inventory does)
    reset_sess = InventorySession(
        warehouse_id=palanca.id,
        audit_date=date(2026, 12, 27),
        audit_cycle_number="INV-PALANCA-202612-01",
        status="INVENTORY_DONE",
        finalized_by=sa.id,
    )
    db_session.add(reset_sess)
    db_session.flush()

    rec_balsamo = DailyReconciliationRecord(
        session_id=reset_sess.id,
        product_id=simba_balsamo.id,
        opening_stock=0,
        arrivals_qty=0,
        transfers_qty=0,
        sales_qty=307,
        carton_count=0,
        loose_count=0,
        display_count=0,
        required_stock=-307,
        physical_stock=0,
        difference=307,
        is_physical_reset=True,
    )
    rec_kof = DailyReconciliationRecord(
        session_id=reset_sess.id,
        product_id=simba_kof.id,
        opening_stock=86,
        arrivals_qty=360,
        transfers_qty=0,
        sales_qty=307,
        carton_count=7,
        loose_count=13,
        display_count=0,
        required_stock=139,
        physical_stock=139,
        difference=0,
        is_physical_reset=True,
    )
    db_session.add_all([rec_balsamo, rec_kof])

    ul = SalesUploadLog(
        upload_type="MONTHLY",
        warehouse_id=palanca.id,
        cycle_id=pal_cycle.id,
        filename="palanca_dec_sales.xlsx",
        uploaded_by=sa.id,
        total_rows=10,
        matched_rows=10,
        unmatched_rows=0,
        total_units_sold=614,
        total_sales_amount=46050.0,
    )
    db_session.add(ul)
    db_session.commit()

    # 1. Dry-run builds plan without mutating DB
    plan = _build_plan(db_session)
    assert plan["before_item"]["sales_qty"] == 307
    assert plan["after_item_preview"]["sales_qty"] == 0
    assert plan["after_item_preview"]["book_stock"] == 0
    assert plan["after_item_preview"]["variance"] == 0
    assert plan["other_items_count"] == 1
    assert len(plan["reset_records"]) == 1

    # 2. Execute scoped fix
    res = execute_palanca_monthly_sale_fix(db_session)
    db_session.commit()

    assert res["cycle_code"] == "INV-PALANCA-202612-01"
    db_session.refresh(m_balsamo)
    db_session.refresh(m_kof)
    db_session.refresh(mul_balsamo)
    db_session.refresh(rec_balsamo)
    db_session.refresh(rec_kof)
    db_session.refresh(ul)

    # Target monthly item corrected cleanly
    assert m_balsamo.sales_qty == 0
    assert m_balsamo.book_stock == 0
    assert m_balsamo.physical_stock == 0
    assert m_balsamo.variance == 0

    # Synced daily closing session corrected cleanly
    assert rec_balsamo.sales_qty == 0
    assert rec_balsamo.required_stock == 0
    assert rec_balsamo.physical_stock == 0
    assert rec_balsamo.difference == 0

    # SalesUploadLog adjusted cleanly
    assert ul.total_units_sold == 307
    assert float(ul.total_sales_amount) == 15350.0

    # Sibling product & other warehouse strictly untouched
    assert m_kof.sales_qty == 307
    assert m_kof.book_stock == 139
    assert m_kof.variance == 0
    assert rec_kof.sales_qty == 307
    assert rec_kof.difference == 0
    assert mul_balsamo.sales_qty == 307
    assert mul_balsamo.book_stock == 193

    # Good alias untouched unless requested
    assert db_session.query(ProductCodeAlias).filter(ProductCodeAlias.id == good_alias.id).first() is not None

    # Audit log snapshot created
    log_row = db_session.query(ApiLog).filter(ApiLog.file_name == "fix_palanca_monthly_sale.py").first()
    assert log_row is not None
    assert log_row.payload["before"]["monthly_item_before"]["sales_qty"] == 307
    assert log_row.payload["after"]["monthly_item_after"]["sales_qty"] == 0

    # API verification: Monthly report & Product Differences report reflect 0 discrepancy
    headers = _auth_header(db_session)
    diff_resp = client.get(f"/api/v1/alerts/differences?warehouse_id={palanca.id}", headers=headers)
    assert diff_resp.status_code == 200
    assert diff_resp.json()["total_discrepancies"] == 0

    sheet_resp = client.get(f"/api/v1/inventory-cycles/{pal_cycle.id}/sheet", headers=headers)
    assert sheet_resp.status_code == 200
    sheet_items = {it["sku"]: it for it in sheet_resp.json()["items"]}
    assert sheet_items["ALIS-SIMBA-B-LSAMO"]["sales_qty"] == 0
    assert sheet_items["ALIS-SIMBA-B-LSAMO"]["book_stock"] == 0
    assert sheet_items["ALIS-SIMBA-B-LSAMO"]["variance"] == 0
    assert sheet_items["ALIS-SIMBA-KOF-PASTILHAS"]["sales_qty"] == 307

    # 3. Re-running fails safely because sales_qty is already 0 != 307 (idempotency guard)
    try:
        execute_palanca_monthly_sale_fix(db_session)
        assert False, "Expected ValueError when re-running after fix"
    except ValueError as ve:
        assert "No item matched expected_sales=307" in str(ve)
