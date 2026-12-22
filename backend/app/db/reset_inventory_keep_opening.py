"""
Safe Operational Data Reset CLI (Preserves Catalog, Initial Opening Stock & Users)

Clears all post-startup operational transactions to return the app to 1st-startup state:
  - Monthly Inventory Cycles, Monthly Items & Rectification Audit Logs
  - Physical Counts (Carton, Loose, Display submissions)
  - Daily Reconciliation Sessions & Daily Records
  - Shipment Arrivals, Arrival Items & Arrival Audit Logs
  - Inter-Warehouse Transfers & Transfer Items
  - Sales Upload Logs (Daily & Monthly)
  - API Observability Logs (unless `--keep-api-logs` is passed)

Strictly PRESERVES:
  - Product Catalog (`products`, prices, SKUs, categories) & Aliases (`product_code_aliases`)
  - Initial Opening Stock (`warehouse_opening_stocks`, `warehouse_opening_stock_lots`,
    `warehouse_opening_stock_audit_logs`) & Warehouse opening lock/date state (`warehouses`)
  - Users, Roles & RBAC Permissions (`users`, `roles`, `dashboard_tiles`, `tile_*`,
    `role_sub_permissions`)
  - Master Dropdowns (`lookup_types`, `lookup_values`) & System Settings (`system_settings`)

Usage:
  Dry run (shows preserved + purge counts only, modifies nothing):
    python app/db/reset_inventory_keep_opening.py
  Execute reset:
    python app/db/reset_inventory_keep_opening.py --confirm
  Execute reset while keeping API logs:
    python app/db/reset_inventory_keep_opening.py --confirm --keep-api-logs
"""

import argparse
import os
import sys
from typing import Any, Dict, List, Tuple

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.database import SessionLocal
from app.models.entities import (
    ApiLog,
    DailyReconciliationRecord,
    InventorySession,
    LookupType,
    LookupValue,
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
    SystemSetting,
    Transfer,
    TransferItem,
    User,
    Warehouse,
    WarehouseOpeningStock,
    WarehouseOpeningStockAuditLog,
    WarehouseOpeningStockLot,
)


# Strictly ordered child-before-parent to satisfy all FK constraints
PURGE_MODELS: List[Tuple[str, Any]] = [
    ("monthly_inventory_rectifications", MonthlyInventoryRectificationLog),
    ("physical_counts", PhysicalCount),
    ("sales_upload_logs", SalesUploadLog),
    ("monthly_inventory_items", MonthlyInventoryItem),
    ("monthly_inventory_cycles", MonthlyInventoryCycle),
    ("daily_reconciliation_records", DailyReconciliationRecord),
    ("inventory_sessions", InventorySession),
    ("shipment_arrival_audit_logs", ShipmentArrivalAuditLog),
    ("shipment_arrival_items", ShipmentArrivalItem),
    ("shipment_arrivals", ShipmentArrival),
    ("transfer_items", TransferItem),
    ("transfers", Transfer),
    ("api_logs", ApiLog),
]


def get_models_to_purge(keep_api_logs: bool = False) -> List[Tuple[str, Any]]:
    """Returns ordered (table_name, model) pairs to delete."""
    return [
        (tbl, mdl)
        for tbl, mdl in PURGE_MODELS
        if not (keep_api_logs and tbl == "api_logs")
    ]


def collect_reset_preview(db: Session, keep_api_logs: bool = False) -> Dict[str, Any]:
    """Collects preserved master/baseline counts and operational purge counts."""
    warehouses = db.query(Warehouse).order_by(Warehouse.id.asc()).all()
    wh_opening = []
    for wh in warehouses:
        sku_count = (
            db.query(WarehouseOpeningStock)
            .filter(WarehouseOpeningStock.warehouse_id == wh.id)
            .count()
        )
        total_units = int(
            db.query(func.coalesce(func.sum(WarehouseOpeningStock.total_units), 0))
            .filter(WarehouseOpeningStock.warehouse_id == wh.id)
            .scalar()
            or 0
        )
        lot_count = (
            db.query(WarehouseOpeningStockLot)
            .filter(WarehouseOpeningStockLot.warehouse_id == wh.id)
            .count()
        )
        wh_opening.append({
            "warehouse_id": wh.id,
            "code": wh.code,
            "name": wh.name,
            "opening_stock_locked": bool(wh.opening_stock_locked),
            "opening_stock_date": str(wh.opening_stock_date) if wh.opening_stock_date else None,
            "opening_skus": sku_count,
            "opening_total_units": total_units,
            "opening_lots": lot_count,
        })

    preserved = {
        "products": db.query(Product).count(),
        "product_code_aliases": db.query(ProductCodeAlias).count(),
        "warehouses": len(warehouses),
        "users": db.query(User).count(),
        "roles": db.query(Role).count(),
        "warehouse_opening_stocks": db.query(WarehouseOpeningStock).count(),
        "warehouse_opening_stock_lots": db.query(WarehouseOpeningStockLot).count(),
        "warehouse_opening_stock_audit_logs": db.query(WarehouseOpeningStockAuditLog).count(),
        "lookup_types": db.query(LookupType).count(),
        "lookup_values": db.query(LookupValue).count(),
        "system_settings": db.query(SystemSetting).count(),
    }
    purge_counts = {
        tbl: db.query(mdl).count()
        for tbl, mdl in get_models_to_purge(keep_api_logs=keep_api_logs)
    }
    return {
        "preserved": preserved,
        "warehouse_opening": wh_opening,
        "purge_counts": purge_counts,
    }


def execute_reset(db: Session, keep_api_logs: bool = False) -> Dict[str, int]:
    """Deletes all operational rows in FK-safe order while keeping Catalog, Opening Stock & Users."""
    deleted_summary: Dict[str, int] = {}
    for tbl, mdl in get_models_to_purge(keep_api_logs=keep_api_logs):
        deleted_summary[tbl] = db.query(mdl).delete(synchronize_session=False)
    db.commit()
    return deleted_summary


def main():
    parser = argparse.ArgumentParser(
        description="Reset operational/counting data while preserving Catalog, Opening Stock & Users."
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Execute the operational reset (without this flag, runs a read-only dry run).",
    )
    parser.add_argument(
        "--keep-api-logs",
        action="store_true",
        help="Preserve api_logs entries instead of clearing them.",
    )
    args = parser.parse_args()

    db: Session = SessionLocal()
    try:
        print("=" * 72)
        print("  ALISONS WMS - CLEAN OPERATIONAL RESET (OPENING STOCK PRESERVED)")
        print("=" * 72)

        preview = collect_reset_preview(db, keep_api_logs=args.keep_api_logs)
        pres = preview["preserved"]
        print("\n[PRESERVED MASTER & BASELINE COUNTS]")
        print(f"  products                         : {pres['products']}")
        print(f"  product_code_aliases             : {pres['product_code_aliases']}")
        print(f"  users / roles                    : {pres['users']} / {pres['roles']}")
        print(f"  warehouse_opening_stocks         : {pres['warehouse_opening_stocks']}")
        print(f"  warehouse_opening_stock_lots     : {pres['warehouse_opening_stock_lots']}")
        print(f"  warehouse_opening_stock_audits   : {pres['warehouse_opening_stock_audit_logs']}")
        print(f"  system_settings / lookup_values  : {pres['system_settings']} / {pres['lookup_values']}")

        print("\n[PRESERVED OPENING STOCK PER WAREHOUSE]")
        for wh in preview["warehouse_opening"]:
            lock_label = "LOCKED" if wh["opening_stock_locked"] else "UNLOCKED"
            print(
                f"  {wh['code']:8s} | {lock_label:8s} | date={wh['opening_stock_date'] or 'None':10s} "
                f"| skus={wh['opening_skus']:4d} | total_units={wh['opening_total_units']:8d} "
                f"| lots={wh['opening_lots']:4d}"
            )

        print("\n[OPERATIONAL ROWS TO PURGE]")
        for tbl, cnt in preview["purge_counts"].items():
            print(f"  {tbl:36s}: {cnt}")

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` to execute the reset.")
            return

        print("\n[EXECUTING PURGE]...")
        deleted_summary = execute_reset(db, keep_api_logs=args.keep_api_logs)
        print("\n[DONE] Operational data cleared:")
        for tbl, cnt in deleted_summary.items():
            print(f"  deleted {cnt:6d} rows from {tbl}")
        print(
            "\n  Preserved: Product Catalog, Aliases, Initial Opening Stock (quantities, lots & locks), "
            "Users, Roles, Lookups, and System Settings."
        )
        print("=" * 72)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
