"""
Safe transfer cleanup & sequence replacement script.

Default usage (READ-ONLY dry run — makes ZERO database changes):
    cd backend
    ./venv/bin/python app/db/cleanup_and_renumber_transfers.py

Execute inside a single atomic transaction (ONLY after inspecting dry-run output & taking pg_dump):
    cd backend
    ./venv/bin/python app/db/cleanup_and_renumber_transfers.py --confirm
"""

from __future__ import annotations

import argparse
from datetime import date, datetime
import json
import os
import sys
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.abspath(os.path.join(CURRENT_DIR, "..", ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.api.v1.inventory_cycles import (  # noqa: E402
    _cycle_date_bounds,
    _recalc_monthly_item,
    sync_monthly_cycle,
)
from app.api.v1.reconciliation import recalculate_record  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.entities import (  # noqa: E402
    ApiLog,
    DailyReconciliationRecord,
    InventorySession,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    Transfer,
    TransferItem,
    Warehouse,
    WarehouseOpeningStock,
)
from app.services.fefo_service import get_separated_arrivals_maps  # noqa: E402

DEFAULT_DELETE_REFS = ["02/26", "03/26"]
DEFAULT_REPLACE_FROM_REFS = ["06/26", "07/26"]


def _seq_sort_key(ref: str):
    parts = (ref or "").strip().split("/")
    if len(parts) == 2 and parts[0].strip().isdigit() and parts[1].strip().isdigit():
        return (0, int(parts[1].strip()), int(parts[0].strip()))
    return (1, 9999, 999999)


def _effective_transfer_date(t: Transfer) -> date:
    if getattr(t, "transfer_date", None):
        return t.transfer_date
    if getattr(t, "dispatched_at", None):
        return t.dispatched_at.date()
    return date.today()


def _serialize_transfer_snapshot(t: Transfer) -> Dict:
    return {
        "id": t.id,
        "transfer_number": t.transfer_number,
        "from_warehouse": t.from_warehouse.code if t.from_warehouse else t.from_warehouse_id,
        "to_warehouse": t.to_warehouse.code if t.to_warehouse else t.to_warehouse_id,
        "transfer_date": str(_effective_transfer_date(t)),
        "dispatched_at": str(t.dispatched_at) if t.dispatched_at else None,
        "lot_size": t.lot_size,
        "driver_name": t.driver_name,
        "vehicle_plate": t.vehicle_plate,
        "status": t.status,
        "approved_at": str(t.approved_at) if t.approved_at else None,
        "items": [
            {
                "id": it.id,
                "product_id": it.product_id,
                "sku": it.product.sku if it.product else None,
                "product_name": it.product.name if it.product else it.custom_item_name,
                "item_category": it.item_category,
                "batch_number": it.batch_number,
                "expiry_date": str(it.expiry_date) if it.expiry_date else None,
                "cartons_dispatched": it.cartons_dispatched,
                "dispatched_qty": it.dispatched_qty,
                "received_qty": it.received_qty,
                "verification_status": it.verification_status,
            }
            for it in t.items
        ],
    }


def _build_plan(
    db,
    delete_refs: List[str],
    replace_from_refs: List[str],
) -> Dict:
    all_transfers = sorted(
        db.query(Transfer).all(),
        key=lambda t: (_seq_sort_key(t.transfer_number), _effective_transfer_date(t), t.id),
    )
    by_ref: Dict[str, Transfer] = {t.transfer_number.strip(): t for t in all_transfers}

    missing_del = [r for r in delete_refs if r not in by_ref]
    if missing_del:
        raise ValueError(f"Delete transfer ref(s) not found in DB: {', '.join(missing_del)}")

    missing_src = [r for r in replace_from_refs if r not in by_ref]
    if missing_src:
        raise ValueError(f"Replacement source transfer ref(s) not found in DB: {', '.join(missing_src)}")

    if len(delete_refs) != len(replace_from_refs):
        raise ValueError("Number of deleted transfer refs must match number of replacement transfer refs.")

    overlap = set(delete_refs) & set(replace_from_refs)
    if overlap:
        raise ValueError(f"Transfer ref(s) cannot be both deleted and renamed: {', '.join(sorted(overlap))}")

    del_objs = [by_ref[r] for r in delete_refs]
    # Order freed target numbers chronologically by their deleted transfer_date (then number)
    target_slots = [
        t.transfer_number.strip()
        for t in sorted(del_objs, key=lambda x: (_effective_transfer_date(x), _seq_sort_key(x.transfer_number), x.id))
    ]
    # Order replacement transfers by transfer_date ASC (then dispatched_at, id) so earlier date gets earlier No/26
    src_objs_sorted = sorted(
        [by_ref[r] for r in replace_from_refs],
        key=lambda x: (_effective_transfer_date(x), x.dispatched_at or datetime.min, x.id),
    )
    rename_pairs: List[Tuple[Transfer, str]] = list(zip(src_objs_sorted, target_slots))

    # Affected warehouses & earliest affected date
    affected_wh_ids = sorted({w_id for t in del_objs for w_id in (t.from_warehouse_id, t.to_warehouse_id)})
    min_affected_date = min(_effective_transfer_date(t) for t in del_objs)
    max_affected_date = max(_effective_transfer_date(t) for t in del_objs)

    affected_sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id.in_(affected_wh_ids),
            InventorySession.audit_date >= min_affected_date,
        )
        .order_by(InventorySession.warehouse_id.asc(), InventorySession.audit_date.asc())
        .all()
    )
    affected_cycles = []
    for cyc in (
        db.query(MonthlyInventoryCycle)
        .filter(MonthlyInventoryCycle.warehouse_id.in_(affected_wh_ids))
        .order_by(MonthlyInventoryCycle.warehouse_id.asc(), MonthlyInventoryCycle.id.asc())
        .all()
    ):
        p_start, p_end = _cycle_date_bounds(cyc)
        if not (p_end < min_affected_date or p_start > max_affected_date):
            affected_cycles.append(cyc)

    return {
        "all_transfers": all_transfers,
        "delete_objs": del_objs,
        "rename_pairs": rename_pairs,
        "affected_wh_ids": affected_wh_ids,
        "min_affected_date": min_affected_date,
        "affected_sessions": affected_sessions,
        "affected_cycles": affected_cycles,
    }


def _resync_warehouse_sessions_chronologically(
    db, warehouse_id: int, from_date: date
) -> int:
    """
    Recomputes arrivals_qty, transfers_qty, and chronological opening_stock /
    required_stock / difference across all InventorySessions >= from_date for warehouse_id.
    Preserves baseline opening_stock on opening_stock_date and across physical resets.
    """
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first()
    sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date >= from_date,
        )
        .order_by(InventorySession.audit_date.asc(), InventorySession.id.asc())
        .all()
    )
    if not sessions:
        return 0

    prev_sess = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date < from_date,
        )
        .order_by(InventorySession.audit_date.desc(), InventorySession.id.desc())
        .first()
    )
    locked_opening_map: Dict[int, int] = {}
    if wh and getattr(wh, "opening_stock_locked", False):
        locked_opening_map = {
            r.product_id: int(r.total_units or 0)
            for r in db.query(WarehouseOpeningStock).filter(
                WarehouseOpeningStock.warehouse_id == warehouse_id
            ).all()
        }

    updated_sessions = 0
    for sess in sessions:
        t_date = sess.audit_date
        sea_map, air_map, in_trf_map = get_separated_arrivals_maps(db, warehouse_id, t_date)
        out_trf_map = dict(
            db.query(TransferItem.product_id, func.coalesce(func.sum(TransferItem.dispatched_qty), 0))
            .join(Transfer, TransferItem.transfer_id == Transfer.id)
            .filter(
                Transfer.from_warehouse_id == warehouse_id,
                func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) == t_date,
                TransferItem.product_id.isnot(None),
            )
            .group_by(TransferItem.product_id)
            .all()
        )

        prev_recs_map: Dict[int, DailyReconciliationRecord] = {}
        if prev_sess:
            prev_recs_map = {
                pr.product_id: pr
                for pr in db.query(DailyReconciliationRecord).filter(
                    DailyReconciliationRecord.session_id == prev_sess.id
                ).all()
            }

        recs = (
            db.query(DailyReconciliationRecord)
            .filter(DailyReconciliationRecord.session_id == sess.id)
            .all()
        )
        is_exact_opening_day = bool(
            wh
            and getattr(wh, "opening_stock_locked", False)
            and wh.opening_stock_date is not None
            and t_date == wh.opening_stock_date
        )

        for r in recs:
            pid = r.product_id
            if is_exact_opening_day:
                r.opening_stock = locked_opening_map.get(pid, r.opening_stock)
            elif prev_sess and pid in prev_recs_map:
                pr = prev_recs_map[pid]
                has_phys = bool(pr.physical_stock > 0 or pr.carton_count > 0 or pr.loose_count > 0)
                use_phys = bool(
                    pr.is_physical_reset or (prev_sess.status == "INVENTORY_DONE" and has_phys)
                )
                r.opening_stock = pr.physical_stock if use_phys else pr.required_stock

            new_sea = int(sea_map.get(pid, 0) or 0)
            new_air = int(air_map.get(pid, 0) or 0)
            new_internal = int(in_trf_map.get(pid, 0) or 0)
            r.sea_arrivals_qty = new_sea
            r.air_arrivals_qty = new_air
            r.internal_arrivals_qty = new_internal
            r.arrivals_qty = new_sea + new_air + new_internal
            r.transfers_qty = int(out_trf_map.get(pid, 0) or 0)
            recalculate_record(r, r.product)

        prev_sess = sess
        updated_sessions += 1

    return updated_sessions


def _resync_monthly_cycle_any_status(db, cycle: MonthlyInventoryCycle) -> None:
    """Resyncs a MonthlyInventoryCycle even if already COMPLETED after mistaken transfer removal."""
    if cycle.status == "ACTIVE":
        sync_monthly_cycle(db, cycle)
        return

    first_day, last_day = _cycle_date_bounds(cycle)
    wh_id = cycle.warehouse_id
    sea_map, air_map, in_trf_map = get_separated_arrivals_maps(db, wh_id, first_day, last_day)
    out_trf_map = dict(
        db.query(TransferItem.product_id, func.coalesce(func.sum(TransferItem.dispatched_qty), 0))
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.from_warehouse_id == wh_id,
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) >= first_day,
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) <= last_day,
            TransferItem.product_id.isnot(None),
        )
        .group_by(TransferItem.product_id)
        .all()
    )

    items = (
        db.query(MonthlyInventoryItem)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .all()
    )
    for it in items:
        pid = it.product_id
        new_sea = int(sea_map.get(pid, 0) or 0)
        new_air = int(air_map.get(pid, 0) or 0)
        new_internal = int(in_trf_map.get(pid, 0) or 0)
        it.sea_arrivals_qty = new_sea
        it.air_arrivals_qty = new_air
        it.internal_arrivals_qty = new_internal
        it.arrivals_qty = new_sea + new_air + new_internal
        it.transfers_qty = int(out_trf_map.get(pid, 0) or 0)
        _recalc_monthly_item(it, it.product)


def execute_transfer_cleanup(
    db,
    delete_refs: List[str] = None,
    replace_from_refs: List[str] = None,
) -> Dict:
    del_refs = delete_refs or list(DEFAULT_DELETE_REFS)
    src_refs = replace_from_refs or list(DEFAULT_REPLACE_FROM_REFS)
    plan = _build_plan(db, del_refs, src_refs)

    deleted_snapshots = [_serialize_transfer_snapshot(t) for t in plan["delete_objs"]]
    rename_audit = [
        {
            "id": src_t.id,
            "old_number": src_t.transfer_number,
            "new_number": new_num,
            "transfer_date": str(_effective_transfer_date(src_t)),
            "route": f"{src_t.from_warehouse.code} -> {src_t.to_warehouse.code}",
        }
        for src_t, new_num in plan["rename_pairs"]
    ]

    db.add(
        ApiLog(
            username="system-maintenance",
            level="WARN",
            module_name="shipments",
            file_name="cleanup_and_renumber_transfers.py",
            method_name="execute_transfer_cleanup",
            activity_title="Transfer Cleanup & Sequence Replacement",
            message=(
                f"Deleted mistaken transfers {del_refs} and renumbered replacement transfers "
                + ", ".join(f"{r['old_number']}->{r['new_number']}" for r in rename_audit)
            ),
            payload=json.dumps({"deleted": deleted_snapshots, "renamed": rename_audit}, default=str),
            status_code=200,
        )
    )

    # 1. Delete mistaken transfers (cascades transfer_items) and flush to free unique transfer_numbers
    for t in plan["delete_objs"]:
        db.delete(t)
    db.flush()

    # 2. Assign freed numbers chronologically by transfer_date to replacement transfers
    for src_t, new_num in plan["rename_pairs"]:
        src_t.transfer_number = new_num
    db.flush()

    # 3. Resync Daily Book Stock sessions chronologically & Monthly Inventory cycles for affected warehouses
    sessions_resynced = 0
    for wh_id in plan["affected_wh_ids"]:
        sessions_resynced += _resync_warehouse_sessions_chronologically(
            db, wh_id, plan["min_affected_date"]
        )

    cycles_resynced = 0
    for cyc in plan["affected_cycles"]:
        _resync_monthly_cycle_any_status(db, cyc)
        cycles_resynced += 1

    db.flush()

    remaining = sorted(
        db.query(Transfer).all(),
        key=lambda t: (_seq_sort_key(t.transfer_number), t.id),
    )
    return {
        "deleted": deleted_snapshots,
        "renamed": rename_audit,
        "sessions_resynced": sessions_resynced,
        "cycles_resynced": cycles_resynced,
        "remaining_transfers": [
            {
                "id": t.id,
                "transfer_number": t.transfer_number,
                "transfer_date": str(_effective_transfer_date(t)),
                "route": f"{t.from_warehouse.name} -> {t.to_warehouse.name}",
                "status": t.status,
                "units": sum(int(i.dispatched_qty or 0) for i in t.items),
            }
            for t in remaining
        ],
    }


def _print_plan(plan: Dict) -> None:
    print("=" * 84)
    print("  ALISONS WMS - TRANSFER CLEANUP & DATE-ORDERED SEQUENCE REPLACEMENT")
    print("=" * 84)
    print("\n[CURRENT TRANSFERS IN DATABASE]")
    for t in plan["all_transfers"]:
        units = sum(int(i.dispatched_qty or 0) for i in t.items)
        ctns = sum(int(i.cartons_dispatched or 0) for i in t.items)
        print(
            f"  id={t.id:<3} | {t.transfer_number:<7} | date={_effective_transfer_date(t)} "
            f"| {t.from_warehouse.code:<7} -> {t.to_warehouse.code:<7} "
            f"| {ctns:>3} ctns ({units:>6} u) | {t.status}"
        )

    print("\n[TO DELETE (PERMANENT, WITH APILOG BACKUP SNAPSHOT)]")
    for t in plan["delete_objs"]:
        units = sum(int(i.dispatched_qty or 0) for i in t.items)
        print(
            f"  - DELETE id={t.id} ref={t.transfer_number} date={_effective_transfer_date(t)} "
            f"route={t.from_warehouse.code}->{t.to_warehouse.code} items={len(t.items)} units={units}"
        )

    print("\n[TO RENUMBER (BY TRANSFER DATE ASC)]")
    for src_t, new_num in plan["rename_pairs"]:
        units = sum(int(i.dispatched_qty or 0) for i in src_t.items)
        print(
            f"  - RENAME id={src_t.id} {src_t.transfer_number} -> {new_num} "
            f"(date={_effective_transfer_date(src_t)}, route={src_t.from_warehouse.code}->{src_t.to_warehouse.code}, units={units})"
        )

    print("\n[AFFECTED WAREHOUSE LEDGERS TO RESYNC]")
    wh_names = {
        w.id: w.code
        for w in [getattr(t, "from_warehouse", None) for t in plan["delete_objs"]]
        + [getattr(t, "to_warehouse", None) for t in plan["delete_objs"]]
        if w is not None
    }
    print(f"  Warehouses          : {', '.join(wh_names.get(wid, str(wid)) for wid in plan['affected_wh_ids'])}")
    print(f"  From earliest date  : {plan['min_affected_date']}")
    print(f"  Daily sessions      : {len(plan['affected_sessions'])}")
    print(f"  Monthly cycles      : {len(plan['affected_cycles'])}")
    for c in plan["affected_cycles"]:
        print(f"    * {c.cycle_code} (status={c.status})")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Safely delete mistaken approved transfers and assign their sequence numbers by date."
    )
    parser.add_argument(
        "--delete-refs",
        default=",".join(DEFAULT_DELETE_REFS),
        help="Comma-separated transfer_number values to delete (default: 02/26,03/26)",
    )
    parser.add_argument(
        "--replace-from",
        default=",".join(DEFAULT_REPLACE_FROM_REFS),
        help="Comma-separated replacement transfer_number values to renumber chronologically (default: 06/26,07/26)",
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Commit the cleanup atomically. Without --confirm, runs in read-only DRY-RUN mode.",
    )
    args = parser.parse_args()

    del_refs = [x.strip() for x in args.delete_refs.split(",") if x.strip()]
    src_refs = [x.strip() for x in args.replace_from.split(",") if x.strip()]

    db = SessionLocal()
    try:
        plan = _build_plan(db, del_refs, src_refs)
        _print_plan(plan)

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` after taking pg_dump to execute.")
            return 0

        print("\n[EXECUTING CLEANUP & RESYNC]...")
        result = execute_transfer_cleanup(db, del_refs, src_refs)
        db.commit()

        print("\n[DONE] Committed cleanly:")
        print(f"  Deleted transfers   : {[d['transfer_number'] for d in result['deleted']]}")
        print(f"  Renamed transfers   : {[f'{r['old_number']}->{r['new_number']}' for r in result['renamed']]}")
        print(f"  Daily sessions sync : {result['sessions_resynced']}")
        print(f"  Monthly cycles sync : {result['cycles_resynced']}")
        print("\n[FINAL TRANSFER SEQUENCE]")
        for row in result["remaining_transfers"]:
            print(
                f"  id={row['id']:<3} | {row['transfer_number']:<7} | {row['transfer_date']} "
                f"| {row['route']} | {row['units']:>6} u | {row['status']}"
            )
        return 0
    except Exception as exc:
        db.rollback()
        print(f"\n[ERROR - ROLLED BACK] {exc}", file=sys.stderr)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
