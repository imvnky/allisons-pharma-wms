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
from app.api.v1.inventory_cycles import _cycle_date_bounds, sync_monthly_cycle, get_monthly_cycle_sheet
from app.services.fefo_service import calculate_warehouse_fefo_state, get_national_fefo_lots_by_product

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
            "is_consolidated": False,
            "total_monthly_cycles": total_cycles,
            "completed_monthly_cycles": completed_cycles,
            "active_cycle_code": active_cycle.cycle_code if active_cycle else None,
            "latest_closing_units": net_units,
            "latest_closing_date": closing_info["closing_date"],
        })

    if current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"] and cards:
        distinct_months = db.query(MonthlyInventoryCycle.cycle_month).distinct().count()
        completed_months = (
            db.query(MonthlyInventoryCycle.cycle_month)
            .filter(MonthlyInventoryCycle.status == "COMPLETED")
            .distinct()
            .count()
        )
        any_active = any(c["active_cycle_code"] for c in cards)
        latest_dates = [c["latest_closing_date"] for c in cards if c["latest_closing_date"]]
        cards.insert(0, {
            "warehouse_id": "ALL",
            "warehouse_code": "ALL",
            "warehouse_name": "All Warehouses (Consolidated)",
            "city": "National HQ (Angola)",
            "is_consolidated": True,
            "total_monthly_cycles": distinct_months,
            "completed_monthly_cycles": completed_months,
            "active_cycle_code": "ACTIVE" if any_active else None,
            "latest_closing_units": sum(c["latest_closing_units"] for c in cards),
            "latest_closing_date": max(latest_dates) if latest_dates else None,
        })

    return {"warehouses": cards}


@router.get("/ALL/physical-inventories/{cycle_month}/sheet")
def get_consolidated_physical_inventory_sheet(
    cycle_month: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    _check_reports_access(current_user)
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can view consolidated reports.")

    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
    wh_ids = [w.id for w in warehouses]
    cycles = (
        db.query(MonthlyInventoryCycle)
        .filter(
            MonthlyInventoryCycle.warehouse_id.in_(wh_ids),
            MonthlyInventoryCycle.cycle_month == cycle_month,
        )
        .order_by(MonthlyInventoryCycle.id.asc())
        .all()
    )
    if not cycles:
        raise HTTPException(status_code=404, detail=f"No monthly inventory cycles found for {cycle_month}.")

    agg: Dict[int, Dict[str, Any]] = {}
    carton_exp_agg: Dict[int, Dict[str, int]] = {}
    loose_exp_agg: Dict[int, Dict[str, int]] = {}
    period_starts = []
    period_ends = []
    for c in cycles:
        sheet = get_monthly_cycle_sheet(c.id, current_user=current_user, db=db)
        ps, pe = _cycle_date_bounds(c)
        period_starts.append(ps)
        period_ends.append(pe)
        for it in sheet.get("items", []):
            pid = it["product_id"]
            row = agg.setdefault(pid, {
                "item_id": f"ALL-{pid}",
                "product_id": pid,
                "sku": it.get("sku", ""),
                "product_name": it.get("product_name", ""),
                "category": it.get("category", ""),
                "product_type": it.get("product_type", "Medicines"),
                "units_per_carton": it.get("units_per_carton", 1),
                "opening_stock": 0,
                "arrivals_qty": 0,
                "sea_arrivals_qty": 0,
                "air_arrivals_qty": 0,
                "internal_arrivals_qty": 0,
                "transfers_qty": 0,
                "sales_qty": 0,
                "book_stock": 0,
                "carton_count": 0,
                "loose_count": 0,
                "display_count": 0,
                "physical_stock": 0,
                "variance": 0,
                "remarks": "",
                "expiry_lots": [],
                "carton_expiry_lots": [],
                "loose_expiry_lots": [],
            })
            row["opening_stock"] += int(it.get("opening_stock") or 0)
            row["arrivals_qty"] += int(it.get("arrivals_qty") or 0)
            row["sea_arrivals_qty"] += int(it.get("sea_arrivals_qty") or 0)
            row["air_arrivals_qty"] += int(it.get("air_arrivals_qty") or 0)
            row["internal_arrivals_qty"] += int(it.get("internal_arrivals_qty") or 0)
            row["transfers_qty"] += int(it.get("transfers_qty") or 0)
            row["sales_qty"] += int(it.get("sales_qty") or 0)
            row["book_stock"] += int(it.get("book_stock") or 0)
            row["carton_count"] += int(it.get("carton_count") or 0)
            row["loose_count"] += int(it.get("loose_count") or 0)
            row["display_count"] += int(it.get("display_count") or 0)
            row["physical_stock"] += int(it.get("physical_stock") or 0)
            row["variance"] += int(it.get("variance") or 0)
            c_bucket = carton_exp_agg.setdefault(pid, {})
            for lt in it.get("carton_expiry_lots") or []:
                ek = str(lt.get("expiry_date") or "")
                c_bucket[ek] = c_bucket.get(ek, 0) + int(lt.get("cartons") or 0)
            l_bucket = loose_exp_agg.setdefault(pid, {})
            for lt in it.get("loose_expiry_lots") or []:
                ek = str(lt.get("expiry_date") or "")
                l_bucket[ek] = l_bucket.get(ek, 0) + int(lt.get("loose") or 0)

    national_fefo = get_national_fefo_lots_by_product(db, wh_ids)
    sorted_items = sorted(agg.values(), key=lambda x: ((x["product_name"] or "").lower(), x["sku"] or ""))
    for row in sorted_items:
        pid = row["product_id"]
        row["expiry_lots"] = national_fefo.get(pid, [])
        row["carton_expiry_lots"] = [
            {"expiry_date": k or None, "cartons": q}
            for k, q in sorted(carton_exp_agg.get(pid, {}).items(), key=lambda x: x[0] or "9999-12-31")
            if q > 0
        ]
        row["loose_expiry_lots"] = [
            {"expiry_date": k or None, "loose": q}
            for k, q in sorted(loose_exp_agg.get(pid, {}).items(), key=lambda x: x[0] or "9999-12-31")
            if q > 0
        ]

    all_done = all(c.status == "COMPLETED" for c in cycles)
    return {
        "cycle": {
            "id": f"ALL-{cycle_month}",
            "warehouse_id": "ALL",
            "warehouse_name": "All Warehouses (Consolidated)",
            "cycle_code": f"CONSOLIDATED-{cycle_month.replace('-', '')}",
            "cycle_month": cycle_month,
            "period_start_date": str(min(period_starts)) if period_starts else f"{cycle_month}-01",
            "period_end_date": str(max(period_ends)) if period_ends else f"{cycle_month}-28",
            "status": "COMPLETED" if all_done else "ACTIVE",
        },
        "items": sorted_items,
    }


@router.get("/{warehouse_id}/physical-inventories")
def get_warehouse_physical_inventory_reports(
    warehouse_id: str,
    year: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw_wh = str(warehouse_id or "").strip().upper()
    if raw_wh == "ALL":
        _check_reports_access(current_user)
        if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
            raise HTTPException(status_code=403, detail="Supervisors may only view reports for their assigned warehouse.")
        whs = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
        wh_ids = [w.id for w in whs]
        cycles_q = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.warehouse_id.in_(wh_ids))
        if year is not None:
            cycles_q = cycles_q.filter(MonthlyInventoryCycle.cycle_month.like(f"{year}-%"))
        cycles = cycles_q.order_by(MonthlyInventoryCycle.cycle_month.desc(), MonthlyInventoryCycle.started_at.desc()).all()

        by_month: Dict[str, Dict[str, Any]] = {}
        for c in cycles:
            if c.status == "ACTIVE":
                sync_monthly_cycle(db, c)
            p_start, p_end = _cycle_date_bounds(c)
            items = db.query(MonthlyInventoryItem).filter(MonthlyInventoryItem.cycle_id == c.id).all()
            bucket = by_month.setdefault(c.cycle_month, {
                "cycle_id": f"ALL-{c.cycle_month}",
                "is_consolidated": True,
                "warehouse_id": "ALL",
                "warehouse_name": "All Warehouses (Consolidated)",
                "cycle_code": f"CONSOLIDATED-{c.cycle_month.replace('-', '')}",
                "cycle_month": c.cycle_month,
                "period_start_date": str(p_start),
                "period_end_date": str(p_end),
                "statuses": [],
                "started_at": str(c.started_at) if c.started_at else "",
                "stopped_at": str(c.stopped_at) if c.stopped_at else "",
                "monthly_sales_uploaded": False,
                "monthly_sales_filename": "",
                "sku_count": 0,
                "total_opening": 0,
                "total_in": 0,
                "total_sea_in": 0,
                "total_air_in": 0,
                "total_internal_in": 0,
                "total_out": 0,
                "total_sales": 0,
                "total_book_stock": 0,
                "total_physical_stock": 0,
                "total_variance": 0,
                "warehouses_included": [],
            })
            bucket["statuses"].append(c.status)
            bucket["period_start_date"] = min(bucket["period_start_date"], str(p_start))
            bucket["period_end_date"] = max(bucket["period_end_date"], str(p_end))
            bucket["monthly_sales_uploaded"] = bucket["monthly_sales_uploaded"] or bool(c.monthly_sales_uploaded)
            bucket["sku_count"] = max(bucket["sku_count"], len(items))
            bucket["total_opening"] += sum(i.opening_stock for i in items)
            bucket["total_in"] += sum(i.arrivals_qty for i in items)
            bucket["total_sea_in"] += sum(getattr(i, "sea_arrivals_qty", 0) or 0 for i in items)
            bucket["total_air_in"] += sum(getattr(i, "air_arrivals_qty", 0) or 0 for i in items)
            bucket["total_internal_in"] += sum(getattr(i, "internal_arrivals_qty", 0) or 0 for i in items)
            bucket["total_out"] += sum(i.transfers_qty for i in items)
            bucket["total_sales"] += sum(i.sales_qty for i in items)
            bucket["total_book_stock"] += sum(i.book_stock for i in items)
            bucket["total_physical_stock"] += sum(i.physical_stock for i in items)
            bucket["total_variance"] += sum(i.variance for i in items)
            if c.warehouse:
                bucket["warehouses_included"].append(c.warehouse.name.split(" ")[0])

        report_rows = []
        for m_key in sorted(by_month.keys(), reverse=True):
            b = by_month[m_key]
            b["status"] = "ACTIVE" if "ACTIVE" in b.pop("statuses") else "COMPLETED"
            b["monthly_sales_filename"] = ", ".join(b.pop("warehouses_included"))
            report_rows.append(b)

        all_months = [
            m[0]
            for m in db.query(MonthlyInventoryCycle.cycle_month).distinct().all()
            if m[0] and "-" in m[0]
        ]
        years = sorted({int(m.split("-")[0]) for m in all_months} | {date.today().year}, reverse=True)
        return {
            "warehouse": {
                "warehouse_id": "ALL",
                "warehouse_code": "ALL",
                "warehouse_name": "All Warehouses (Consolidated)",
            },
            "available_years": years,
            "cycles": report_rows,
        }

    try:
        wh_int = int(raw_wh)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")

    _check_reports_access(current_user, wh_int)
    wh = db.query(Warehouse).filter(Warehouse.id == wh_int, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")

    cycles_q = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.warehouse_id == wh_int)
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
            "is_consolidated": False,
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
            "total_sea_in": sum(getattr(i, "sea_arrivals_qty", 0) or 0 for i in items),
            "total_air_in": sum(getattr(i, "air_arrivals_qty", 0) or 0 for i in items),
            "total_internal_in": sum(getattr(i, "internal_arrivals_qty", 0) or 0 for i in items),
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
        .filter(MonthlyInventoryCycle.warehouse_id == wh_int)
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
    warehouse_id: str,
    year: int = Query(default_factory=lambda: date.today().year),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    raw_wh = str(warehouse_id or "").strip().upper()
    if raw_wh == "ALL":
        _check_reports_access(current_user)
        if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
            raise HTTPException(status_code=403, detail="Supervisors may only view reports for their assigned warehouse.")
        whs = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
        wh_ids = [w.id for w in whs]
        closing_sum_map: Dict[int, int] = {}
        closing_dates = []
        bases = set()
        for w in whs:
            info = _get_latest_closing_for_year(db, w, year)
            if info["closing_date"]:
                closing_dates.append(info["closing_date"])
            if info["closing_basis"] != "NO_DATA":
                bases.add(info["closing_basis"])
            for pid, qty in info["closing_map"].items():
                closing_sum_map[pid] = closing_sum_map.get(pid, 0) + int(qty or 0)

        national_fefo = get_national_fefo_lots_by_product(db, wh_ids)
        products = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc()).all()
        items = []
        total_closing_units = 0
        for p in products:
            qty = int(closing_sum_map.get(p.id, 0))
            total_closing_units += qty
            items.append({
                "product_id": p.id,
                "sku": p.sku,
                "product_name": p.name,
                "category": p.category or "",
                "product_type": p.product_type or "Medicines",
                "closing_units": qty,
                "expiry_lots": national_fefo.get(p.id, []),
            })
        sess_dates = [d[0] for d in db.query(InventorySession.audit_date).all() if d[0]]
        years = sorted({d.year for d in sess_dates} | {date.today().year, year}, reverse=True)
        return {
            "warehouse": {
                "warehouse_id": "ALL",
                "warehouse_code": "ALL",
                "warehouse_name": "All Warehouses (Consolidated)",
            },
            "year": year,
            "available_years": years,
            "closing_date": max(closing_dates) if closing_dates else None,
            "closing_basis": ", ".join(sorted(bases)) if bases else "NO_DATA",
            "total_products": len(items),
            "total_closing_units": total_closing_units,
            "items": items,
        }

    try:
        wh_int = int(raw_wh)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")

    _check_reports_access(current_user, wh_int)
    wh = db.query(Warehouse).filter(Warehouse.id == wh_int, Warehouse.is_active == True).first()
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
        .filter(InventorySession.warehouse_id == wh_int)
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
