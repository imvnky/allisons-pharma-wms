from datetime import date
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, Warehouse, InventorySession, DailyReconciliationRecord, Product,
    MonthlyInventoryCycle, SalesUploadLog
)
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from app.api.v1.alerts import get_latest_completed_monthly_snapshot
from app.services.fefo_service import get_national_fefo_lots_by_product

router = APIRouter(prefix="/hq", tags=["HQ Executive Oversight"])

@router.get("/warehouse-status")
def get_warehouse_status(
    audit_date: Optional[date] = None,
    current_user: User = Depends(require_permission("HQ_AUDIT_MONITOR", "VIEW")),
    db: Session = Depends(get_db)
):
    audit_date = audit_date or date.today()
    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).all()
    results = []

    for w in warehouses:
        session = db.query(InventorySession).filter(
            InventorySession.warehouse_id == w.id,
            InventorySession.audit_date == audit_date
        ).first()

        status = session.status if session else "NOT_STARTED"
        total_skus = db.query(Product).filter(Product.is_active == True).count()
        
        counted_skus = 0
        total_stock = 0
        total_sales = 0
        snap = get_latest_completed_monthly_snapshot(db, w.id)
        discrepancies_count = len(snap["discrepancy_items"])

        if session:
            records = db.query(DailyReconciliationRecord).filter(DailyReconciliationRecord.session_id == session.id).all()
            for r in records:
                use_phys = bool(r.is_physical_reset or session.status == "INVENTORY_DONE")
                live_stock = r.physical_stock if use_phys else r.required_stock
                if r.physical_stock > 0 or r.carton_count > 0 or r.loose_count > 0:
                    counted_skus += 1
                total_stock += live_stock
                total_sales += r.sales_qty

        active_monthly = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "ACTIVE"
        ).first()
        daily_upload = db.query(SalesUploadLog).filter(
            SalesUploadLog.warehouse_id == w.id,
            SalesUploadLog.upload_type == "DAILY",
            SalesUploadLog.target_date == audit_date,
            SalesUploadLog.status == "ACTIVE",
        ).order_by(SalesUploadLog.id.desc()).first()

        # Supervisor
        supervisor = db.query(User).filter(
            User.warehouse_id == w.id,
            User.role.has(code="SUPERVISOR")
        ).first()

        results.append({
            "warehouse_id": w.id,
            "warehouse_code": w.code,
            "warehouse_name": w.name,
            "city": w.city,
            "status": status,
            "monthly_cycle_active": active_monthly is not None,
            "monthly_cycle_code": active_monthly.cycle_code if active_monthly else None,
            "daily_sales_uploaded": daily_upload is not None,
            "counted_skus": counted_skus,
            "total_skus": total_skus,
            "progress_pct": round((counted_skus / total_skus * 100), 1) if total_skus else 0,
            "total_stock": total_stock,
            "total_sales": total_sales,
            "discrepancies_count": discrepancies_count,
            "supervisor_name": supervisor.full_name if supervisor else "Unassigned",
            "finalized_at": session.finalized_at if session else None
        })

    return results

@router.get("/master-inventory")
def get_master_inventory(
    audit_date: Optional[date] = None,
    warehouse_code: Optional[str] = None, # 'ALL', 'MULEMBA', 'PALANCA', 'LOBITO'
    product_category: Optional[str] = None,
    search_query: Optional[str] = None,
    sales_tier: Optional[str] = None, # 'ALL', 'HIGH', 'MODERATE', 'SLOW', 'ZERO'
    current_user: User = Depends(require_permission("HQ_MASTER_STOCK", "VIEW")),
    db: Session = Depends(get_db)
):
    audit_date = audit_date or date.today()
    # Ensure sessions exist for today for all active warehouses
    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).all()
    sessions = {}
    for w in warehouses:
        sess = get_or_create_session(db, w.id, audit_date)
        if sess and sess.status != "INVENTORY_DONE":
            sync_session_calculations(db, sess)
        sessions[w.code] = sess

    session_ids = [s.id for s in sessions.values() if s]
    rec_by_sess_prod = {}
    if session_ids:
        for rec in db.query(DailyReconciliationRecord).filter(
            DailyReconciliationRecord.session_id.in_(session_ids)
        ).all():
            rec_by_sess_prod[(rec.session_id, rec.product_id)] = rec

    # Base products query
    prod_query = db.query(Product).filter(Product.is_active == True)
    if product_category and product_category != "All":
        prod_query = prod_query.filter(Product.category == product_category)
    if search_query:
        prod_query = prod_query.filter(
            (Product.name.ilike(f"%{search_query}%")) | (Product.sku.ilike(f"%{search_query}%"))
        )
    products = prod_query.order_by(Product.name.asc(), Product.sku.asc()).all()
    national_fefo = get_national_fefo_lots_by_product(db, [w.id for w in warehouses])
    var_maps = {w.id: get_latest_completed_monthly_snapshot(db, w.id)["variance_by_product"] for w in warehouses}

    master_list = []
    for p in products:
        mulemba_stock = 0
        palanca_stock = 0
        lobito_stock = 0
        total_sales = 0
        total_diff = 0

        for w in warehouses:
            sess = sessions.get(w.code)
            rec = rec_by_sess_prod.get((sess.id, p.id)) if sess else None

            use_phys = bool(rec and (rec.is_physical_reset or (sess and sess.status == "INVENTORY_DONE")))
            stock = (rec.physical_stock if use_phys else rec.required_stock) if rec else 0
            sales = rec.sales_qty if rec else 0
            diff = int(var_maps.get(w.id, {}).get(p.id, 0) or 0)

            if w.code == "MULEMBA":
                mulemba_stock = stock
            elif w.code == "PALANCA":
                palanca_stock = stock
            elif w.code == "LOBITO":
                lobito_stock = stock

            total_sales += sales
            total_diff += diff

        total_angola = mulemba_stock + palanca_stock + lobito_stock

        # Filter by sales tier if requested
        if sales_tier == "HIGH" and total_sales < 500:
            continue
        elif sales_tier == "MODERATE" and not (100 <= total_sales < 500):
            continue
        elif sales_tier == "SLOW" and not (0 < total_sales < 100):
            continue
        elif sales_tier == "ZERO" and total_sales > 0:
            continue

        master_list.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category,
            "units_per_carton": p.units_per_carton,
            "mulemba_stock": mulemba_stock,
            "palanca_stock": palanca_stock,
            "lobito_stock": lobito_stock,
            "total_angola_stock": total_angola,
            "total_sales_today": total_sales,
            "net_difference": total_diff,
            "expiry_lots": national_fefo.get(p.id, []),
            "status": "Optimal" if total_angola > 1000 else ("Low Stock" if total_angola > 200 else "Critical Low")
        })

    return {
        "audit_date": str(audit_date),
        "total_items": len(master_list),
        "records": master_list
    }

