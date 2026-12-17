"""
Safe Transactional Data Reset Script (Preserves Catalog, Aliases, Warehouses & RBAC)

Clears all operational/testing transactions:
  - Shipment Arrivals, Arrival Items & Arrival Audit Logs
  - Inter-Warehouse Transfers & Transfer Items
  - Physical Counts, Daily Reconciliation Sessions/Records & Sales Upload Logs
  - Monthly Inventory Cycles, Monthly Items & Rectification Logs
  - Warehouse Opening Stocks, Expiry Lots & Unlock Audit Logs
  - API Observability Logs

Strictly PRESERVES:
  - Product Catalog (`products`) & Product Code Aliases (`product_code_aliases`)
  - Warehouses (`warehouses`, resetting `opening_stock_locked=False` & `opening_stock_date=None`)
  - Users, Roles, Permissions (`roles`, `users`, `dashboard_tiles`, `tile_*`, `role_sub_permissions`)
  - Master Dropdowns (`lookup_types`, `lookup_values`)

Usage:
  Dry run (shows counts only, modifies nothing):
    python app/db/reset_transactions_preserve_catalog.py
  Execute reset:
    python app/db/reset_transactions_preserve_catalog.py --confirm
"""

import argparse
import os
import sys

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from sqlalchemy.orm import Session
from app.core.database import SessionLocal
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


PURGE_MODELS = [
    ("monthly_inventory_rectifications", MonthlyInventoryRectificationLog),
    ("physical_counts", PhysicalCount),
    ("monthly_inventory_items", MonthlyInventoryItem),
    ("monthly_inventory_cycles", MonthlyInventoryCycle),
    ("daily_reconciliation_records", DailyReconciliationRecord),
    ("inventory_sessions", InventorySession),
    ("shipment_arrival_audit_logs", ShipmentArrivalAuditLog),
    ("shipment_arrival_items", ShipmentArrivalItem),
    ("shipment_arrivals", ShipmentArrival),
    ("transfer_items", TransferItem),
    ("transfers", Transfer),
    ("sales_upload_logs", SalesUploadLog),
    ("warehouse_opening_stock_lots", WarehouseOpeningStockLot),
    ("warehouse_opening_stock_audit_logs", WarehouseOpeningStockAuditLog),
    ("warehouse_opening_stocks", WarehouseOpeningStock),
    ("api_logs", ApiLog),
]


def main():
    parser = argparse.ArgumentParser(description="Reset transactional data while preserving Product Catalog & RBAC.")
    parser.add_argument("--confirm", action="store_true", help="Actually delete transactional rows and unlock warehouses.")
    parser.add_argument("--keep-api-logs", action="store_true", help="Preserve api_logs table entries.")
    args = parser.parse_args()

    db: Session = SessionLocal()
    try:
        print("=" * 68)
        print("  ALISONS WMS — CLEAN OPERATIONAL DATA RESET (CATALOG PRESERVED)")
        print("=" * 68)

        print("\n[PRESERVED MASTER DATA COUNTS]")
        print(f"  products            : {db.query(Product).count()}")
        print(f"  product_code_aliases: {db.query(ProductCodeAlias).count()}")
        print(f"  warehouses          : {db.query(Warehouse).count()}")
        print(f"  users / roles       : {db.query(User).count()} / {db.query(Role).count()}")

        print("\n[TRANSACTIONAL ROWS TO PURGE]")
        models_to_purge = [
            (tbl, mdl)
            for tbl, mdl in PURGE_MODELS
            if not (args.keep_api_logs and tbl == "api_logs")
        ]
        for tbl, mdl in models_to_purge:
            print(f"  {tbl:36s}: {db.query(mdl).count()}")

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` to execute the reset.")
            return

        print("\n[EXECUTING PURGE]...")
        deleted_summary = {}
        for tbl, mdl in models_to_purge:
            deleted_summary[tbl] = db.query(mdl).delete(synchronize_session=False)

        # Unlock opening stock flags on all warehouses so clean baseline can be entered
        warehouses = db.query(Warehouse).all()
        for wh in warehouses:
            wh.opening_stock_locked = False
            wh.opening_stock_date = None

        db.commit()
        print("\n[DONE] Operational data cleared:")
        for tbl, cnt in deleted_summary.items():
            if cnt > 0:
                print(f"  deleted {cnt:6d} rows from {tbl}")
        print(f"  unlocked {len(warehouses)} warehouse(s) for fresh Opening Stock entry.")
        print("  Product Catalog, Aliases, Users, Roles, and Lookups remain intact.")
        print("=" * 68)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
