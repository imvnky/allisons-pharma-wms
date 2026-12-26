from datetime import date, datetime, timedelta
import json

from app.api.v1.inventory_cycles import sync_monthly_cycle
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from app.db.cleanup_and_renumber_transfers import _build_plan, execute_transfer_cleanup
from app.models.entities import (
    ApiLog,
    DailyReconciliationRecord,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    Product,
    Transfer,
    TransferItem,
    User,
    Warehouse,
    WarehouseOpeningStock,
    WarehouseOpeningStockLot,
)
from app.services.fefo_service import calculate_warehouse_fefo_state
from tests.conftest import make_auth_headers


def test_cleanup_deletes_mistaken_transfers_renumbers_by_date_and_resyncs_ledgers(client, db_session):
    """
    Reproduces exact 7-transfer scenario:
      01/26 (2026-11-30) Mulemba -> Lobito  [KEEP]
      02/26 (2026-12-11) Mulemba -> Palanca [DELETE - mistaken APPROVED]
      03/26 (2026-12-22) Mulemba -> Palanca [DELETE - mistaken APPROVED]
      04/26 (2026-12-01) Lobito  -> Mulemba [KEEP]
      05/26 (2026-12-23) Lobito  -> Mulemba [KEEP]
      06/26 (2026-12-11) Mulemba -> Lobito  [RENAME -> 02/26]
      07/26 (2026-12-22) Mulemba -> Lobito  [RENAME -> 03/26]
    """
    sa = db_session.query(User).filter_by(username="admin.test").first()
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    lobito = db_session.query(Warehouse).filter_by(code="LOBITO").first()
    prod = db_session.query(Product).order_by(Product.id.asc()).first()

    d_open = date(2026, 11, 29)
    d_nov30 = date(2026, 11, 30)
    d_dec01 = date(2026, 12, 1)
    d_dec11 = date(2026, 12, 11)
    d_dec22 = date(2026, 12, 22)
    d_dec23 = date(2026, 12, 23)
    d_dec26 = date(2026, 12, 26)
    exp_d = date(2027, 8, 1)

    # Opening stock at Mulemba: 1000 units
    mulemba.opening_stock_locked = True
    mulemba.opening_stock_date = d_open
    db_session.add(
        WarehouseOpeningStock(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=d_open,
            total_units=1000,
            entered_by=sa.id,
        )
    )
    db_session.add(
        WarehouseOpeningStockLot(
            warehouse_id=mulemba.id,
            product_id=prod.id,
            opening_date=d_open,
            batch_number="BAT-OPEN",
            expiry_date=exp_d,
            total_units=1000,
        )
    )
    palanca.opening_stock_locked = True
    palanca.opening_stock_date = d_open
    db_session.add(
        WarehouseOpeningStock(
            warehouse_id=palanca.id,
            product_id=prod.id,
            opening_date=d_open,
            total_units=100,
            entered_by=sa.id,
        )
    )
    db_session.commit()

    def _add_trf(num, f_wh, t_wh, t_date, disp_dt, units):
        trf = Transfer(
            transfer_number=num,
            from_warehouse_id=f_wh.id,
            to_warehouse_id=t_wh.id,
            dispatched_by=sa.id,
            transfer_date=t_date,
            dispatched_at=disp_dt,
            status="APPROVED",
            approved_by=sa.id,
            approved_at=disp_dt,
            verified_by=sa.id,
            verified_at=disp_dt,
            verification_status="MATCHED",
        )
        db_session.add(trf)
        db_session.flush()
        db_session.add(
            TransferItem(
                transfer_id=trf.id,
                product_id=prod.id,
                item_category="MEDICINE",
                batch_number="BAT-OPEN",
                expiry_date=exp_d,
                carton_packing=10,
                cartons_dispatched=units // 10,
                dispatched_qty=units,
                received_cartons=units // 10,
                received_qty=units,
                variance_units=0,
                verification_status="MATCHED",
            )
        )

    _add_trf("01/26", mulemba, lobito, d_nov30, datetime(2026, 11, 30, 10, 0), 100)
    _add_trf("02/26", mulemba, palanca, d_dec11, datetime(2026, 12, 11, 10, 0), 50)
    _add_trf("03/26", mulemba, palanca, d_dec22, datetime(2026, 12, 22, 10, 0), 70)
    _add_trf("04/26", lobito, mulemba, d_dec01, datetime(2026, 12, 23, 9, 0), 40)
    _add_trf("05/26", lobito, mulemba, d_dec23, datetime(2026, 12, 24, 9, 0), 30)
    _add_trf("06/26", mulemba, lobito, d_dec11, datetime(2026, 12, 26, 11, 0), 50)
    _add_trf("07/26", mulemba, lobito, d_dec22, datetime(2026, 12, 26, 12, 0), 70)
    db_session.commit()

    # Seed daily sessions (including Dec 11, Dec 22, Dec 26) & an active Dec monthly cycle at Mulemba & Palanca
    for wh in (mulemba, palanca):
        for dt in (d_dec11, d_dec22, d_dec26):
            s = get_or_create_session(db_session, wh.id, dt)
            sync_session_calculations(db_session, s)

    m_cyc = MonthlyInventoryCycle(
        cycle_code="INV-MULEMBA-202612-01",
        warehouse_id=mulemba.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 12, 1),
        period_end_date=date(2026, 12, 31),
        status="ACTIVE",
        started_by=sa.id,
    )
    p_cyc = MonthlyInventoryCycle(
        cycle_code="INV-PALANCA-202612-01",
        warehouse_id=palanca.id,
        cycle_month="2026-12",
        period_start_date=date(2026, 12, 1),
        period_end_date=date(2026, 12, 31),
        status="ACTIVE",
        started_by=sa.id,
    )
    db_session.add_all([m_cyc, p_cyc])
    db_session.flush()
    db_session.add_all([
        MonthlyInventoryItem(cycle_id=m_cyc.id, product_id=prod.id, opening_stock=900, book_stock=900),
        MonthlyInventoryItem(cycle_id=p_cyc.id, product_id=prod.id, opening_stock=100, book_stock=100),
    ])
    db_session.commit()
    sync_monthly_cycle(db_session, m_cyc)
    sync_monthly_cycle(db_session, p_cyc)

    # Dry-run plan verification makes zero changes
    plan = _build_plan(db_session, ["02/26", "03/26"], ["06/26", "07/26"])
    assert [(src.transfer_number, target) for src, target in plan["rename_pairs"]] == [
        ("06/26", "02/26"),
        ("07/26", "03/26"),
    ]
    assert db_session.query(Transfer).count() == 7

    # Execute cleanup + renumber + resync
    res = execute_transfer_cleanup(db_session, ["02/26", "03/26"], ["06/26", "07/26"])
    db_session.commit()

    assert [d["transfer_number"] for d in res["deleted"]] == ["02/26", "03/26"]
    assert [(r["old_number"], r["new_number"]) for r in res["renamed"]] == [
        ("06/26", "02/26"),
        ("07/26", "03/26"),
    ]

    # Verify DB rows
    remaining = db_session.query(Transfer).all()
    assert len(remaining) == 5
    by_num = {t.transfer_number: t for t in remaining}
    assert set(by_num.keys()) == {"01/26", "02/26", "03/26", "04/26", "05/26"}
    assert by_num["02/26"].to_warehouse_id == lobito.id
    assert by_num["02/26"].transfer_date == d_dec11
    assert by_num["03/26"].to_warehouse_id == lobito.id
    assert by_num["03/26"].transfer_date == d_dec22

    # Verify Daily Book Stock on Dec 11, Dec 22, Dec 26 reversed mistakes cleanly
    rec_m_dec11 = (
        db_session.query(DailyReconciliationRecord)
        .join(DailyReconciliationRecord.session)
        .filter_by(warehouse_id=mulemba.id, audit_date=d_dec11)
        .filter(DailyReconciliationRecord.product_id == prod.id)
        .first()
    )
    assert rec_m_dec11.transfers_qty == 50  # was 100 before cleanup
    rec_p_dec11 = (
        db_session.query(DailyReconciliationRecord)
        .join(DailyReconciliationRecord.session)
        .filter_by(warehouse_id=palanca.id, audit_date=d_dec11)
        .filter(DailyReconciliationRecord.product_id == prod.id)
        .first()
    )
    assert rec_p_dec11.internal_arrivals_qty == 0
    assert rec_p_dec11.opening_stock == 100
    assert rec_p_dec11.required_stock == 100

    rec_p_dec26 = (
        db_session.query(DailyReconciliationRecord)
        .join(DailyReconciliationRecord.session)
        .filter_by(warehouse_id=palanca.id, audit_date=d_dec26)
        .filter(DailyReconciliationRecord.product_id == prod.id)
        .first()
    )
    assert rec_p_dec26.opening_stock == 100  # was 220 before cleanup
    assert rec_p_dec26.required_stock == 100

    # Verify Monthly Cycle ledger sync
    db_session.expire_all()
    m_item = db_session.query(MonthlyInventoryItem).filter_by(cycle_id=m_cyc.id, product_id=prod.id).first()
    p_item = db_session.query(MonthlyInventoryItem).filter_by(cycle_id=p_cyc.id, product_id=prod.id).first()
    assert m_item.transfers_qty == 50 + 70  # only real 02/26 + 03/26 remain
    assert p_item.internal_arrivals_qty == 0
    assert p_item.arrivals_qty == 0

    # Verify dynamic FEFO restoration: Mulemba started 1000, transferred 100 (01/26) + 50 + 70 + inward 40+30 = 850
    fefo_m = calculate_warehouse_fefo_state(db_session, mulemba.id)
    assert sum(l["remaining_units"] for l in fefo_m.get(prod.id, [])) == 1000 - 100 - 50 - 70 + 40 + 30
    fefo_p = calculate_warehouse_fefo_state(db_session, palanca.id)
    assert fefo_p.get(prod.id, []) == []

    # Verify ApiLog snapshot exists
    audit = db_session.query(ApiLog).filter_by(activity_title="Transfer Cleanup & Sequence Replacement").first()
    assert audit is not None
    payload = json.loads(audit.payload)
    assert len(payload["deleted"]) == 2
    assert len(payload["renamed"]) == 2

    # Verify API list_transfers sorts in exact No/26 order & next-number is 06/26
    sa_headers = make_auth_headers(sa.username, sa.role.code, sa.id, None)
    listed = client.get("/api/v1/shipments/transfers", headers=sa_headers).json()
    assert [row["transfer_number"] for row in listed] == ["01/26", "02/26", "03/26", "04/26", "05/26"]
    nxt = client.get(f"/api/v1/shipments/transfers/next-number?transfer_date={d_dec26}", headers=sa_headers).json()
    assert nxt["transfer_number"] == "06/26"
