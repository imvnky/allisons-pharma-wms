"""
Safe, scoped correction script for Palanca Monthly Inventory Sales mismatch.

Specifically adjusts ONE mistaken MonthlyInventoryItem (default: PALANCA,
product ALIS-SIMBA-B-LSAMO / SIMBA BÁLSAMO, cycle 2026-12, sales 307 -> 0) and
recomputes every dependent ledger field cleanly without altering any other
product, warehouse, physical count, arrival, transfer, or downstream opening stock.

Default usage (READ-ONLY dry run — makes ZERO database changes):
    cd backend
    ./venv/bin/python app/db/fix_palanca_monthly_sale.py

Execute inside a single atomic transaction (ONLY after inspecting dry-run output & taking pg_dump):
    cd backend
    ./venv/bin/python app/db/fix_palanca_monthly_sale.py --confirm
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
import os
import sys
from typing import Any, Dict, List, Optional

from sqlalchemy import func

CURRENT_DIR = os.path.dirname(os.path.abspath(__file__))
BACKEND_DIR = os.path.abspath(os.path.join(CURRENT_DIR, "..", ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from app.api.v1.inventory_cycles import _recalc_monthly_item  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.entities import (  # noqa: E402
    ApiLog,
    DailyReconciliationRecord,
    InventorySession,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    Product,
    ProductCodeAlias,
    SalesUploadLog,
    Warehouse,
)


def _serialize_monthly_item(it: MonthlyInventoryItem) -> Dict[str, Any]:
    return {
        "id": it.id,
        "cycle_id": it.cycle_id,
        "product_id": it.product_id,
        "sku": it.product.sku if it.product else None,
        "product_name": it.product.name if it.product else None,
        "opening_stock": int(it.opening_stock or 0),
        "arrivals_qty": int(it.arrivals_qty or 0),
        "sea_arrivals_qty": int(getattr(it, "sea_arrivals_qty", 0) or 0),
        "air_arrivals_qty": int(getattr(it, "air_arrivals_qty", 0) or 0),
        "internal_arrivals_qty": int(getattr(it, "internal_arrivals_qty", 0) or 0),
        "transfers_qty": int(it.transfers_qty or 0),
        "sales_qty": int(it.sales_qty or 0),
        "carton_count": int(it.carton_count or 0),
        "loose_count": int(it.loose_count or 0),
        "display_count": int(it.display_count or 0),
        "book_stock": int(it.book_stock or 0),
        "physical_stock": int(it.physical_stock or 0),
        "variance": int(it.variance or 0),
    }


def _serialize_daily_record(rec: Optional[DailyReconciliationRecord]) -> Optional[Dict[str, Any]]:
    if not rec:
        return None
    return {
        "id": rec.id,
        "session_id": rec.session_id,
        "audit_date": str(rec.session.audit_date) if rec.session else None,
        "audit_cycle_number": rec.session.audit_cycle_number if rec.session else None,
        "status": rec.session.status if rec.session else None,
        "opening_stock": int(rec.opening_stock or 0),
        "arrivals_qty": int(rec.arrivals_qty or 0),
        "transfers_qty": int(rec.transfers_qty or 0),
        "sales_qty": int(rec.sales_qty or 0),
        "required_stock": int(rec.required_stock or 0),
        "physical_stock": int(rec.physical_stock or 0),
        "difference": int(rec.difference or 0),
        "is_physical_reset": bool(rec.is_physical_reset),
    }


def _build_plan(
    db,
    warehouse_code: str = "PALANCA",
    sku: str = "ALIS-SIMBA-B-LSAMO",
    cycle_month: str = "2026-12",
    expected_sales: int = 307,
    new_sales: int = 0,
    delete_alias_ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    wh = db.query(Warehouse).filter(func.upper(Warehouse.code) == warehouse_code.strip().upper()).first()
    if not wh:
        raise ValueError(f"Warehouse '{warehouse_code}' not found.")

    prod = db.query(Product).filter(func.upper(Product.sku) == sku.strip().upper()).first()
    if not prod:
        raise ValueError(f"Product SKU '{sku}' not found.")

    cycles = (
        db.query(MonthlyInventoryCycle)
        .filter(
            MonthlyInventoryCycle.warehouse_id == wh.id,
            MonthlyInventoryCycle.cycle_month == cycle_month.strip(),
        )
        .order_by(MonthlyInventoryCycle.id.asc())
        .all()
    )
    if not cycles:
        raise ValueError(f"No MonthlyInventoryCycle found for {wh.code} in cycle_month={cycle_month}.")

    matching_pairs = []
    for c in cycles:
        it = (
            db.query(MonthlyInventoryItem)
            .filter(
                MonthlyInventoryItem.cycle_id == c.id,
                MonthlyInventoryItem.product_id == prod.id,
            )
            .first()
        )
        if it and int(it.sales_qty or 0) == expected_sales:
            matching_pairs.append((c, it))

    if len(matching_pairs) == 0:
        # Show current values for diagnostic clarity
        diag = []
        for c in cycles:
            it = (
                db.query(MonthlyInventoryItem)
                .filter(MonthlyInventoryItem.cycle_id == c.id, MonthlyInventoryItem.product_id == prod.id)
                .first()
            )
            diag.append(f"{c.cycle_code}({c.status}): sales_qty={it.sales_qty if it else 'MISSING'}")
        raise ValueError(
            f"No item matched expected_sales={expected_sales} for {prod.sku} in {wh.code} {cycle_month}. "
            f"Found: {', '.join(diag)}"
        )
    if len(matching_pairs) > 1:
        raise ValueError(
            f"Multiple cycles matched expected_sales={expected_sales}: "
            f"{[c.cycle_code for c, _ in matching_pairs]}. Inspect manually."
        )

    cycle, target_item = matching_pairs[0]
    if new_sales < 0:
        raise ValueError("new_sales cannot be negative.")

    pack = max(1, int(prod.units_per_carton or 1))
    before_item = _serialize_monthly_item(target_item)
    expected_new_book = (
        int(target_item.opening_stock or 0)
        + int(target_item.arrivals_qty or 0)
        - int(target_item.transfers_qty or 0)
        - int(new_sales)
    )
    expected_new_physical = (
        (int(target_item.carton_count or 0) * pack)
        + int(target_item.loose_count or 0)
        + int(target_item.display_count or 0)
    )
    expected_new_variance = expected_new_physical - expected_new_book
    sales_delta = int(target_item.sales_qty or 0) - int(new_sales)

    # Closing reset InventorySession synced when cycle was COMPLETED
    reset_sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == wh.id,
            InventorySession.audit_cycle_number == cycle.cycle_code,
        )
        .order_by(InventorySession.audit_date.asc(), InventorySession.id.asc())
        .all()
    )
    reset_records = []
    for rs in reset_sessions:
        rec = (
            db.query(DailyReconciliationRecord)
            .filter(
                DailyReconciliationRecord.session_id == rs.id,
                DailyReconciliationRecord.product_id == prod.id,
            )
            .first()
        )
        if rec:
            has_daily_upload = (
                db.query(SalesUploadLog)
                .filter(
                    SalesUploadLog.warehouse_id == wh.id,
                    SalesUploadLog.upload_type == "DAILY",
                    SalesUploadLog.target_date == rs.audit_date,
                )
                .first()
                is not None
            )
            # Only zero rec.sales_qty if it equals expected_sales AND came from stop_monthly_inventory
            # (i.e. not from a separate DAILY sales sheet upload on reset_date)
            adjust_rec_sales = (int(rec.sales_qty or 0) == expected_sales) and (not has_daily_upload)
            reset_records.append({
                "session": rs,
                "record": rec,
                "before": _serialize_daily_record(rec),
                "has_daily_upload_on_date": has_daily_upload,
                "will_adjust_daily_sales_qty": adjust_rec_sales,
                "after_required_stock": expected_new_book,
                "after_difference": expected_new_physical - expected_new_book,
                "after_sales_qty": new_sales if adjust_rec_sales else int(rec.sales_qty or 0),
            })

    # Monthly SalesUploadLog(s) attached to this cycle
    upload_logs = (
        db.query(SalesUploadLog)
        .filter(
            SalesUploadLog.cycle_id == cycle.id,
            SalesUploadLog.upload_type == "MONTHLY",
        )
        .order_by(SalesUploadLog.id.desc())
        .all()
    )
    target_upload_log = None
    for ul in upload_logs:
        if int(ul.total_units_sold or 0) >= sales_delta:
            target_upload_log = ul
            break

    # Cycle totals (all other items checksum)
    all_cycle_items = (
        db.query(MonthlyInventoryItem)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .all()
    )
    other_items = [x for x in all_cycle_items if x.id != target_item.id]
    cycle_sales_before = sum(int(x.sales_qty or 0) for x in all_cycle_items)
    cycle_book_before = sum(int(x.book_stock or 0) for x in all_cycle_items)
    cycle_phys_before = sum(int(x.physical_stock or 0) for x in all_cycle_items)
    cycle_var_before = sum(int(x.variance or 0) for x in all_cycle_items)

    # Aliases pointing to SIMBA BÁLSAMO in Palanca or All Warehouses (read-only unless IDs specified)
    aliases = (
        db.query(ProductCodeAlias)
        .filter(
            ProductCodeAlias.product_id == prod.id,
            (ProductCodeAlias.warehouse_id == wh.id) | (ProductCodeAlias.warehouse_id.is_(None)),
        )
        .order_by(ProductCodeAlias.id.asc())
        .all()
    )
    del_alias_objs = []
    if delete_alias_ids:
        alias_by_id = {a.id: a for a in aliases}
        for aid in delete_alias_ids:
            if aid not in alias_by_id:
                raise ValueError(
                    f"Alias id={aid} does not belong to {prod.sku} in {wh.code}/All-WH. Aborting."
                )
            del_alias_objs.append(alias_by_id[aid])

    return {
        "warehouse": wh,
        "product": prod,
        "cycle": cycle,
        "target_item": target_item,
        "before_item": before_item,
        "after_item_preview": {
            **before_item,
            "sales_qty": int(new_sales),
            "book_stock": expected_new_book,
            "physical_stock": expected_new_physical,
            "variance": expected_new_variance,
        },
        "sales_delta": sales_delta,
        "new_sales": int(new_sales),
        "reset_records": reset_records,
        "upload_logs": upload_logs,
        "target_upload_log": target_upload_log,
        "other_items_count": len(other_items),
        "cycle_totals_before": {
            "total_sales": cycle_sales_before,
            "total_book_stock": cycle_book_before,
            "total_physical_stock": cycle_phys_before,
            "total_variance": cycle_var_before,
        },
        "cycle_totals_after": {
            "total_sales": cycle_sales_before - sales_delta,
            "total_book_stock": cycle_book_before + sales_delta,
            "total_physical_stock": cycle_phys_before,
            "total_variance": cycle_var_before - sales_delta,
        },
        "aliases": aliases,
        "delete_alias_objs": del_alias_objs,
    }


def execute_palanca_monthly_sale_fix(
    db,
    warehouse_code: str = "PALANCA",
    sku: str = "ALIS-SIMBA-B-LSAMO",
    cycle_month: str = "2026-12",
    expected_sales: int = 307,
    new_sales: int = 0,
    delete_alias_ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    plan = _build_plan(
        db,
        warehouse_code=warehouse_code,
        sku=sku,
        cycle_month=cycle_month,
        expected_sales=expected_sales,
        new_sales=new_sales,
        delete_alias_ids=delete_alias_ids,
    )

    wh = plan["warehouse"]
    prod = plan["product"]
    cycle = plan["cycle"]
    target_item: MonthlyInventoryItem = plan["target_item"]
    price = float(prod.unit_price or 0.0)
    sales_delta = plan["sales_delta"]

    snapshot_before = {
        "cycle": {
            "id": cycle.id,
            "cycle_code": cycle.cycle_code,
            "status": cycle.status,
            "warehouse_code": wh.code,
        },
        "monthly_item_before": plan["before_item"],
        "reset_daily_records_before": [rr["before"] for rr in plan["reset_records"]],
        "upload_log_before": (
            {
                "id": plan["target_upload_log"].id,
                "filename": plan["target_upload_log"].filename,
                "total_units_sold": int(plan["target_upload_log"].total_units_sold or 0),
                "total_sales_amount": float(plan["target_upload_log"].total_sales_amount or 0.0),
            }
            if plan["target_upload_log"]
            else None
        ),
        "deleted_aliases": [
            {
                "id": a.id,
                "warehouse_id": a.warehouse_id,
                "external_code": a.external_code,
                "external_name": a.external_name,
                "product_id": a.product_id,
            }
            for a in plan["delete_alias_objs"]
        ],
    }

    # 1. Update ONLY the target MonthlyInventoryItem and recalculate its ledger fields
    target_item.sales_qty = int(new_sales)
    _recalc_monthly_item(target_item, prod)

    # 2. Sync ONLY the matching DailyReconciliationRecord row(s) on closing reset session(s)
    updated_daily_records = []
    for rr in plan["reset_records"]:
        rec: DailyReconciliationRecord = rr["record"]
        rec.required_stock = int(target_item.book_stock or 0)
        rec.physical_stock = int(target_item.physical_stock or 0)
        rec.difference = int(target_item.variance or 0)
        if rr["will_adjust_daily_sales_qty"]:
            rec.sales_qty = int(new_sales)
        updated_daily_records.append(_serialize_daily_record(rec))

    # 3. Adjust SalesUploadLog total_units_sold & total_sales_amount
    ul = plan["target_upload_log"]
    if ul:
        ul.total_units_sold = max(0, int(ul.total_units_sold or 0) - sales_delta)
        ul.total_sales_amount = max(0.0, float(ul.total_sales_amount or 0.0) - (sales_delta * price))

    # 4. Delete explicitly requested erroneous ProductCodeAlias rows (none by default)
    deleted_alias_ids = []
    for a in plan["delete_alias_objs"]:
        deleted_alias_ids.append(a.id)
        db.delete(a)

    # 5. Record full audit backup snapshot into ApiLog
    snapshot_after = {
        "monthly_item_after": _serialize_monthly_item(target_item),
        "reset_daily_records_after": updated_daily_records,
        "upload_log_after": (
            {
                "id": ul.id,
                "total_units_sold": int(ul.total_units_sold or 0),
                "total_sales_amount": float(ul.total_sales_amount or 0.0),
            }
            if ul
            else None
        ),
    }

    db.add(
        ApiLog(
            request_id=f"FIX-SALE-{wh.code}-{cycle.cycle_month}-{datetime.now().strftime('%Y%m%d%H%M%S')}",
            level="WARN",
            username="system-maintenance",
            warehouse_id=wh.id,
            module_name="inventory_cycles",
            file_name="fix_palanca_monthly_sale.py",
            method_name="execute_palanca_monthly_sale_fix",
            activity_title="Scoped Monthly Sale Correction",
            message=f"Fixed mistaken monthly_sales_qty ({expected_sales} -> {new_sales}) for {prod.sku} in {cycle.cycle_code}",
            payload={"before": snapshot_before, "after": snapshot_after},
            status_code=200,
            latency_ms=0.0,
        )
    )
    db.flush()

    return {
        "cycle_code": cycle.cycle_code,
        "monthly_item_after": _serialize_monthly_item(target_item),
        "reset_daily_records_updated": len(updated_daily_records),
        "upload_log_updated_id": ul.id if ul else None,
        "deleted_alias_ids": deleted_alias_ids,
    }


def _print_plan(plan: Dict[str, Any]) -> None:
    wh = plan["warehouse"]
    prod = plan["product"]
    cycle = plan["cycle"]
    b = plan["before_item"]
    a = plan["after_item_preview"]

    print("=" * 84)
    print("  ALISONS WMS - SCOPED MONTHLY SALE CORRECTION PLAN")
    print("=" * 84)
    print(f"\n[TARGET SCOPE]")
    print(f"  Warehouse : {wh.code} ({wh.name}, id={wh.id})")
    print(f"  Product   : {prod.sku} | {prod.name} (id={prod.id}, pack={prod.units_per_carton})")
    print(f"  Cycle     : {cycle.cycle_code} (id={cycle.id}, month={cycle.cycle_month}, status={cycle.status})")
    print(f"  Untouched : {plan['other_items_count']} other products in cycle + all other warehouses")

    print(f"\n[MONTHLY INVENTORY ITEM CHANGE (id={b['id']})]")
    print(
        f"  BEFORE : open={b['opening_stock']} arr={b['arrivals_qty']} trf={b['transfers_qty']} "
        f"| sales={b['sales_qty']} | book={b['book_stock']} | phys={b['physical_stock']} | var={b['variance']}"
    )
    print(
        f"  AFTER  : open={a['opening_stock']} arr={a['arrivals_qty']} trf={a['transfers_qty']} "
        f"| sales={a['sales_qty']} | book={a['book_stock']} | phys={a['physical_stock']} | var={a['variance']}"
    )

    print(f"\n[SYNCED CLOSING RESET DAILY SESSION RECORDS ({len(plan['reset_records'])})]")
    if not plan["reset_records"]:
        print("  (None — no reset InventorySession linked to this cycle_code)")
    for rr in plan["reset_records"]:
        rb = rr["before"]
        print(
            f"  - session_id={rb['session_id']} date={rb['audit_date']} status={rb['status']} "
            f"| daily_upload_on_date={rr['has_daily_upload_on_date']}"
        )
        print(
            f"      BEFORE: sales={rb['sales_qty']} req={rb['required_stock']} phys={rb['physical_stock']} diff={rb['difference']}"
        )
        print(
            f"      AFTER : sales={rr['after_sales_qty']} req={rr['after_required_stock']} phys={rb['physical_stock']} diff={rr['after_difference']}"
        )

    print(f"\n[MONTHLY SALES UPLOAD LOG]")
    ul = plan["target_upload_log"]
    if ul:
        new_units = max(0, int(ul.total_units_sold or 0) - plan["sales_delta"])
        print(
            f"  - log_id={ul.id} file={ul.filename} "
            f"| total_units_sold: {ul.total_units_sold} -> {new_units}"
        )
    else:
        print("  (No matching MONTHLY SalesUploadLog found to adjust)")

    print(f"\n[CYCLE AGGREGATE CHECKSUM]")
    tb = plan["cycle_totals_before"]
    ta = plan["cycle_totals_after"]
    print(
        f"  BEFORE : sales={tb['total_sales']} book={tb['total_book_stock']} "
        f"phys={tb['total_physical_stock']} var={tb['total_variance']}"
    )
    print(
        f"  AFTER  : sales={ta['total_sales']} book={ta['total_book_stock']} "
        f"phys={ta['total_physical_stock']} var={ta['total_variance']}"
    )

    print(f"\n[PRODUCT CODE ALIASES FOR {prod.sku} IN {wh.code} / ALL-WH]")
    if not plan["aliases"]:
        print("  (None)")
    for al in plan["aliases"]:
        mark = " [WILL DELETE]" if al in plan["delete_alias_objs"] else " [KEEP - READ ONLY]"
        print(
            f"  - alias_id={al.id} wh_id={al.warehouse_id} "
            f"ext_code={al.external_code!r} ext_name={al.external_name!r}{mark}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Safely set mistaken monthly_sales_qty to 0 for a single MonthlyInventoryItem and resync dependent records."
    )
    parser.add_argument("--warehouse-code", default="PALANCA")
    parser.add_argument("--sku", default="ALIS-SIMBA-B-LSAMO")
    parser.add_argument("--cycle-month", default="2026-12")
    parser.add_argument("--expected-sales", type=int, default=307)
    parser.add_argument("--new-sales", type=int, default=0)
    parser.add_argument(
        "--delete-alias-ids",
        default="",
        help="Optional comma-separated ProductCodeAlias IDs to remove after inspecting dry-run output",
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Execute changes atomically. Without --confirm, runs read-only DRY-RUN.",
    )
    args = parser.parse_args()

    del_alias_ids = [int(x.strip()) for x in args.delete_alias_ids.split(",") if x.strip()]

    db = SessionLocal()
    try:
        plan = _build_plan(
            db,
            warehouse_code=args.warehouse_code,
            sku=args.sku,
            cycle_month=args.cycle_month,
            expected_sales=args.expected_sales,
            new_sales=args.new_sales,
            delete_alias_ids=del_alias_ids,
        )
        _print_plan(plan)

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` after taking pg_dump to execute.")
            return 0

        print("\n[EXECUTING SCOPED CORRECTION]...")
        result = execute_palanca_monthly_sale_fix(
            db,
            warehouse_code=args.warehouse_code,
            sku=args.sku,
            cycle_month=args.cycle_month,
            expected_sales=args.expected_sales,
            new_sales=args.new_sales,
            delete_alias_ids=del_alias_ids,
        )
        db.commit()
        print(f"\n[DONE] Committed cleanly: {json.dumps(result)}")
        return 0
    except Exception as exc:
        db.rollback()
        print(f"\n[ERROR - ROLLED BACK] {exc}", file=sys.stderr)
        return 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
