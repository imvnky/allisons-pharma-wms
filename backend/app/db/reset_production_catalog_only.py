"""
Production Go-Live Clean Reset CLI (Preserves ONLY Product Catalog, Aliases & System Config)

Clears ALL demo/post-demo operational & opening data + dummy users:
  - Monthly Inventory Cycles, Monthly Items & Rectification Audit Logs
  - Physical Counts (Carton, Loose, Display submissions)
  - Sales Upload Logs (Daily & Monthly)
  - Daily Reconciliation Sessions & Daily Book Stock Records
  - Shipment Arrivals, Arrival Items & Arrival Audit Logs
  - Inter-Warehouse Transfers & Transfer Items
  - Warehouse Opening Stocks, Opening Stock Lots & Opening Stock Audit Logs
  - API Observability Logs
  - Unlocks all Warehouses (resets opening_stock_locked=False, opening_stock_date=None,
    counters & user FK fields) and clears system_settings.updated_by
  - Removes all existing/dummy Users and seeds ONLY the default Super Admin:
      username  : viren.j
      full_name : Viren Joshi
      email     : virenjoshi956@gmail.com
      password  : Superadmin@1234

Strictly PRESERVES (never deletes or modifies):
  - Product Catalog (`products`: SKUs, names, types, packaging, categories, carton ratios,
    units of measure, prices, active flags)
  - Product Aliases (`product_code_aliases`: all warehouse/all-warehouse POS mappings)
  - Master Warehouses (`warehouses`: MULEMBA, PALANCA, LOBITO records)
  - RBAC Structure (`roles`, `dashboard_tiles`, `tile_role_permissions`,
    `tile_sub_permissions`, `role_sub_permissions`)
  - Lookup Dictionaries (`lookup_types`, `lookup_values`) & `system_settings` values

Usage:
  Dry run (read-only preview; modifies nothing):
    python app/db/reset_production_catalog_only.py
  Execute reset:
    python app/db/reset_production_catalog_only.py --confirm
"""

import argparse
import os
import sys
from typing import Any, Dict, List, Tuple

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from sqlalchemy.orm import Session
from app.core.database import SessionLocal
from app.core.security import hash_password
from app.models.entities import (
    ApiLog,
    DailyReconciliationRecord,
    DashboardTile,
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

DEFAULT_SA_USERNAME = "viren.j"
DEFAULT_SA_NAME = "Viren Joshi"
DEFAULT_SA_EMAIL = "virenjoshi956@gmail.com"
DEFAULT_SA_PASSWORD = "Superadmin@1234"

# Strictly ordered child-before-parent so every user FK reference is gone before User delete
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
    ("warehouse_opening_stock_lots", WarehouseOpeningStockLot),
    ("warehouse_opening_stock_audit_logs", WarehouseOpeningStockAuditLog),
    ("warehouse_opening_stocks", WarehouseOpeningStock),
    ("api_logs", ApiLog),
]


def collect_production_reset_preview(db: Session) -> Dict[str, Any]:
    """Collects preserved catalog/config counts and operational/user rows to purge."""
    preserved = {
        "products": db.query(Product).count(),
        "product_code_aliases": db.query(ProductCodeAlias).count(),
        "warehouses": db.query(Warehouse).count(),
        "roles": db.query(Role).count(),
        "dashboard_tiles": db.query(DashboardTile).count(),
        "lookup_types": db.query(LookupType).count(),
        "lookup_values": db.query(LookupValue).count(),
        "system_settings": db.query(SystemSetting).count(),
    }
    purge_counts = {tbl: db.query(mdl).count() for tbl, mdl in PURGE_MODELS}
    existing_users = [
        {
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "email": u.email,
            "role_code": u.role.code if u.role else None,
        }
        for u in db.query(User).order_by(User.id.asc()).all()
    ]
    return {
        "preserved": preserved,
        "purge_counts": purge_counts,
        "existing_users": existing_users,
    }


def execute_production_catalog_reset(db: Session) -> Dict[str, Any]:
    """
    Atomically wipes all transactional data, opening stocks, and dummy users,
    unlocks warehouses, seeds Viren Joshi (viren.j) as the sole Super Admin,
    and asserts Product Catalog + Aliases are 100% untouched.
    """
    pre_products = db.query(Product).count()
    pre_aliases = db.query(ProductCodeAlias).count()

    role_sa = db.query(Role).filter(Role.code == "SUPER_ADMIN").first()
    if not role_sa:
        raise RuntimeError("SUPER_ADMIN role not found in database; aborting reset.")

    role_sa_id = role_sa.id

    deleted_summary: Dict[str, int] = {}
    for tbl, mdl in PURGE_MODELS:
        deleted_summary[tbl] = db.query(mdl).delete(synchronize_session=False)

    # Clear user FK columns on preserved configuration/warehouse tables before deleting users
    warehouses = db.query(Warehouse).all()
    for wh in warehouses:
        wh.opening_stock_locked = False
        wh.opening_stock_date = None
        wh.opening_stock_locked_by = None
        wh.opening_stock_locked_at = None
        wh.opening_stock_amended = False
        wh.opening_stock_edit_count = 0
        wh.opening_stock_last_unlocked_by = None
        wh.opening_stock_last_unlocked_at = None
        wh.opening_stock_last_unlock_reason = None

    for setting in db.query(SystemSetting).all():
        setting.updated_by = None

    db.flush()

    deleted_summary["users"] = db.query(User).delete(synchronize_session=False)
    db.flush()
    db.expire_all()

    super_admin = User(
        username=DEFAULT_SA_USERNAME,
        email=DEFAULT_SA_EMAIL,
        full_name=DEFAULT_SA_NAME,
        hashed_password=hash_password(DEFAULT_SA_PASSWORD),
        must_change_password=False,
        token_version=1,
        role_id=role_sa_id,
        warehouse_id=None,
        is_active=True,
    )
    db.add(super_admin)
    db.flush()

    # Safety assertion: Product Catalog & Aliases must be completely intact
    post_products = db.query(Product).count()
    post_aliases = db.query(ProductCodeAlias).count()
    if post_products != pre_products or post_aliases != pre_aliases:
        raise RuntimeError(
            f"Catalog preservation check failed: products {pre_products}->{post_products}, "
            f"aliases {pre_aliases}->{post_aliases}. Rolling back."
        )

    db.commit()
    return {
        "deleted": deleted_summary,
        "unlocked_warehouses": len(warehouses),
        "preserved_products": post_products,
        "preserved_aliases": post_aliases,
        "seeded_superadmin": {
            "username": super_admin.username,
            "full_name": super_admin.full_name,
            "email": super_admin.email,
        },
    }


def main():
    parser = argparse.ArgumentParser(
        description="Reset all operational data, opening stock, and dummy users while preserving Product Catalog."
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Execute the reset (without this flag, runs a read-only dry-run preview).",
    )
    args = parser.parse_args()

    db: Session = SessionLocal()
    try:
        print("=" * 74)
        print("  ALISONS WMS - PRODUCTION RESET (KEEP ONLY PRODUCT CATALOG & CONFIG)")
        print("=" * 74)

        preview = collect_production_reset_preview(db)
        pres = preview["preserved"]
        print("\n[STRICTLY PRESERVED CATALOG & SYSTEM CONFIG]")
        print(f"  products                         : {pres['products']}")
        print(f"  product_code_aliases             : {pres['product_code_aliases']}")
        print(f"  warehouses (unlocked cleanly)    : {pres['warehouses']}")
        print(f"  roles / dashboard_tiles          : {pres['roles']} / {pres['dashboard_tiles']}")
        print(f"  lookup_types / lookup_values     : {pres['lookup_types']} / {pres['lookup_values']}")
        print(f"  system_settings                  : {pres['system_settings']}")

        print("\n[OPERATIONAL & OPENING STOCK ROWS TO PURGE]")
        for tbl, cnt in preview["purge_counts"].items():
            print(f"  {tbl:36s}: {cnt}")

        print(f"\n[EXISTING USERS TO REMOVE ({len(preview['existing_users'])})]")
        for u in preview["existing_users"]:
            print(f"  - {u['username']:16s} | {u['role_code'] or 'N/A':14s} | {u['full_name']} ({u['email'] or 'no email'})")

        print("\n[SUPER ADMIN TO SEED]")
        print(f"  username : {DEFAULT_SA_USERNAME}")
        print(f"  name     : {DEFAULT_SA_NAME}")
        print(f"  email    : {DEFAULT_SA_EMAIL}")

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` to execute the reset.")
            return

        print("\n[EXECUTING PRODUCTION RESET]...")
        result = execute_production_catalog_reset(db)
        print("\n[DONE] Clean reset committed:")
        for tbl, cnt in result["deleted"].items():
            print(f"  deleted {cnt:6d} rows from {tbl}")
        print(f"  unlocked {result['unlocked_warehouses']} warehouse(s) for fresh Opening Stock.")
        print(
            f"  verified preserved catalog: {result['preserved_products']} products, "
            f"{result['preserved_aliases']} aliases."
        )
        print(
            f"  seeded sole Super Admin: {result['seeded_superadmin']['full_name']} "
            f"({result['seeded_superadmin']['username']} / {result['seeded_superadmin']['email']})"
        )
        print("=" * 74)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
