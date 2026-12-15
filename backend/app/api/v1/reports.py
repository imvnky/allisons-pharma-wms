from datetime import date
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import func

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import (
    User,
    Warehouse,
    Product,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    InventorySession,
    DailyReconciliationRecord,
    WarehouseOpeningStock,
)
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from app.api.v1.inventory_cycles import _cycle_date_bounds, sync_monthly_cycle
from app.services.fefo_service import calculate_warehouse_fefo_state

router = APIRouter(prefix="/reports", tags=["Warehouse Reports"])


def _check_reports_access(current_user: User, warehouse_id: Optional[int] = None) -> List[Warehouse]:
    if not current_user or not current_user.role:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    role_code = current_user.role.code
    if role_code not in ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin, HQ Admin, and Warehouse Supervisors can view Warehouse Reports.",
        )
    if role_code == "SUPERVISOR" and warehouse_id is not None and current_user.warehouse_id != warehouse_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Supervisors may only view reports for their assigned warehouse.",
        )
    return []


def _get_latest_closing_for_year(
    db: Session, warehouse: Warehouse, target_year: int
) -> Dict[str, Any]:
    """
    Computes authoritative consolidated closing units per product for a warehouse & year:
    - If target_year == today.year: ensures today's session is synced so live balances reflect all arrivals/transfers/sales.
    - Reads latest InventorySession in target_year (uses physical_stock when INVENTORY_DONE / is_physical_reset with counts,
      otherwise required_stock Approx).
    - Falls back to locked WarehouseOpeningStock if no session exists in target_year yet.
    """
    today = date.today()
    wh_id = warehouse.id
    year_start = date(target_year, 1, 1)
    year_end = date(target_year, 12, 31)

    if target_year == today.year:
        today_sess = get_or_create_session(db, wh_id, today)
        if today_sess.status != "INVENTORY_DONE":
            sync_session_calculations(db, today_sess)

    latest_sess = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == wh_id,
            InventorySession.audit_date >= year_start,
            InventorySession.audit_date <= year_end,
        )
        .order_by(InventorySession.audit_date.desc(), InventorySession.id.desc())
        .first()
    )

    closing_map: Dict[int, int] = {}
    closing_date_str: Optional[str] = None
    closing_basis = "NO_DATA"

    if latest_sess:
        closing_date_str = str(latest_sess.audit_date)
        closing_basis = "PHYSICAL_AUDIT" if latest_sess.status == "INVENTORY_DONE" else "APPROX_LEDGER"
        recs = db.query(DailyReconciliationRecord).filter(
            DailyReconciliationRecord.session_id == latest_sess.id
        ).all()
        for r in recs:
            has_phys = bool(r.physical_stock > 0 or r.carton_count > 0 or r.loose_count > 0)
            use_phys = bool(
                r.is_physical_reset or (latest_sess.status == "INVENTORY_DONE" and has_phys)
            )
            closing_map[r.product_id] = int(r.physical_stock if use_phys else r.required_stock)
    elif getattr(warehouse, "opening_stock_locked", False) and (
        not warehouse.opening_stock_date or warehouse.opening_stock_date <= year_end
    ):
        closing_date_str = str(warehouse.opening_stock_date or year_start)
        closing_basis = "OPENING_BASELINE"
        for row in db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == wh_id
        ).all():
            closing_map[row.product_id] = int(row.total_units or 0)

    as_of_d = min(today, year_end) if target_year <= today.year else year_end
    fefo_map = calculate_warehouse_fefo_state(
        db, wh_id, as_of_date=as_of_d, include_depleted=False, include_undated=False
    )

    return {
        "closing_map": closing_map,
        "closing_date": closing_date_str,
        "closing_basis": closing_basis,
        "fefo_map": fefo_map,
    }


@router.get("/warehouses")
def list_report_warehouses(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _check_reports_access(current_user)
    query = db.query(Warehouse).filter(Warehouse.is_active == True)
    if current_user.role.code == "SUPERVISOR" and current_user.warehouse_id:
        query = query.filter(Warehouse.id == current_user.warehouse_id)

    warehouses = query.order_by(Warehouse.id.asc()).all()
    today_year = date.today().year
    cards = []

    for w in warehouses:
        total_cycles = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id
        ).count()
        completed_cycles = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "COMPLETED",
        ).count()
        active_cycle = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "ACTIVE",
        ).first()

        closing_info = _get_latest_closing_for_year(db, w, today_year)
        net_units = sum(closing_info["closing_map"].values())

        cards.append({
            "warehouse_id": w.id,
            "warehouse_code": w.code,
            "warehouse_name": w.name,
            "city": w.city,
            "total_monthly_cycles": total_cycles,
            "completed_monthly_cycles": completed_cycles,
            "active_cycle_code": active_cycle.cycle_code if active_cycle else None,
            "latest_closing_units": net_units,
            "latest_closing_date": closing_info["closing_date"],
        })

    return {"warehouses": cards}


@router.get("/{warehouse_id}/physical-inventories")
def get_warehouse_physical_inventory_reports(
    warehouse_id: int,
    year: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _check_reports_access(current_user, warehouse_id)
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")

    cycles_q = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.warehouse_id == warehouse_id)
    if year is not None:
        cycles_q = cycles_q.filter(MonthlyInventoryCycle.cycle_month.like(f"{year}-%"))

    cycles = cycles_q.order_by(
        MonthlyInventoryCycle.cycle_month.desc(),
        MonthlyInventoryCycle.started_at.desc(),
    ).all()

    report_rows = []
    for c in cycles:
        if c.status == "ACTIVE":
            sync_monthly_cycle(db, c)
        p_start, p_end = _cycle_date_bounds(c)
        items = db.query(MonthlyInventoryItem).filter(MonthlyInventoryItem.cycle_id == c.id).all()
        report_rows.append({
            "cycle_id": c.id,
            "warehouse_id": wh.id,
            "warehouse_name": wh.name,
            "cycle_code": c.cycle_code,
            "cycle_month": c.cycle_month,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
            "status": c.status,
            "started_at": str(c.started_at) if c.started_at else "",
            "stopped_at": str(c.stopped_at) if c.stopped_at else "",
            "monthly_sales_uploaded": bool(c.monthly_sales_uploaded),
            "monthly_sales_filename": c.monthly_sales_filename or "",
            "sku_count": len(items),
            "total_opening": sum(i.opening_stock for i in items),
            "total_in": sum(i.arrivals_qty for i in items),
            "total_out": sum(i.transfers_qty for i in items),
            "total_sales": sum(i.sales_qty for i in items),
            "total_book_stock": sum(i.book_stock for i in items),
            "total_physical_stock": sum(i.physical_stock for i in items),
            "total_variance": sum(i.variance for i in items),
        })

    # Distinct available years for filter dropdown
    all_wh_months = [
        m[0]
        for m in db.query(MonthlyInventoryCycle.cycle_month)
        .filter(MonthlyInventoryCycle.warehouse_id == warehouse_id)
        .distinct()
        .all()
        if m[0] and "-" in m[0]
    ]
    years = sorted({int(m.split("-")[0]) for m in all_wh_months} | {date.today().year}, reverse=True)

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
        },
        "available_years": years,
        "cycles": report_rows,
    }


@router.get("/{warehouse_id}/net-inventory")
def get_warehouse_net_inventory_report(
    warehouse_id: int,
    year: int = Query(default_factory=lambda: date.today().year),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _check_reports_access(current_user, warehouse_id)
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")

    closing_info = _get_latest_closing_for_year(db, wh, year)
    closing_map = closing_info["closing_map"]
    fefo_map = closing_info["fefo_map"]

    products = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc()).all()
    items = []
    total_closing_units = 0

    for p in products:
        qty = int(closing_map.get(p.id, 0))
        total_closing_units += qty
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "product_type": p.product_type or "Medicines",
            "closing_units": qty,
            "expiry_lots": fefo_map.get(p.id, []),
        })

    # Available years from sessions & cycles
    sess_dates = [
        d[0]
        for d in db.query(InventorySession.audit_date)
        .filter(InventorySession.warehouse_id == warehouse_id)
        .all()
        if d[0]
    ]
    years = sorted({d.year for d in sess_dates} | {date.today().year, year}, reverse=True)

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
        },
        "year": year,
        "available_years": years,
        "closing_date": closing_info["closing_date"],
        "closing_basis": closing_info["closing_basis"],
        "total_products": len(items),
        "total_closing_units": total_closing_units,
        "items": items,
    }
