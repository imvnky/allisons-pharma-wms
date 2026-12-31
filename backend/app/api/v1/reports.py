import calendar
from datetime import date, datetime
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
    SalesUploadLog,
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
    warehouse_sheets: List[Dict[str, Any]] = []
    for c in cycles:
        sheet = get_monthly_cycle_sheet(c.id, current_user=current_user, db=db)
        ps, pe = _cycle_date_bounds(c)
        period_starts.append(ps)
        period_ends.append(pe)
        if c.warehouse:
            warehouse_sheets.append({
                "warehouse_id": c.warehouse.id,
                "warehouse_code": c.warehouse.code,
                "warehouse_name": c.warehouse.name,
                "cycle": sheet.get("cycle"),
                "items": sheet.get("items", []),
            })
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

    warehouse_sheets.sort(key=lambda s: s["warehouse_id"])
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
        "warehouse_sheets": warehouse_sheets,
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
        products = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc(), Product.sku.asc()).all()
        wh_info_by_id: Dict[int, Dict[str, Any]] = {}
        for w in whs:
            info = _get_latest_closing_for_year(db, w, year)
            wh_info_by_id[w.id] = info
            if info["closing_date"]:
                closing_dates.append(info["closing_date"])
            if info["closing_basis"] != "NO_DATA":
                bases.add(info["closing_basis"])
            for pid, qty in info["closing_map"].items():
                closing_sum_map[pid] = closing_sum_map.get(pid, 0) + int(qty or 0)

        national_fefo = get_national_fefo_lots_by_product(db, wh_ids)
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

        warehouse_breakdowns = []
        for w in whs:
            info = wh_info_by_id[w.id]
            w_items = []
            w_total = 0
            for p in products:
                w_qty = int(info["closing_map"].get(p.id, 0))
                w_total += w_qty
                w_items.append({
                    "product_id": p.id,
                    "sku": p.sku,
                    "product_name": p.name,
                    "category": p.category or "",
                    "product_type": p.product_type or "Medicines",
                    "closing_units": w_qty,
                    "expiry_lots": info["fefo_map"].get(p.id, []),
                })
            warehouse_breakdowns.append({
                "warehouse": {
                    "warehouse_id": w.id,
                    "warehouse_code": w.code,
                    "warehouse_name": w.name,
                },
                "closing_date": info["closing_date"],
                "closing_basis": info["closing_basis"],
                "total_closing_units": w_total,
                "items": w_items,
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
            "warehouse_breakdowns": warehouse_breakdowns,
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

    products = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc(), Product.sku.asc()).all()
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


def _resolve_report_warehouses(
    db: Session, current_user: User, warehouse_id: str
) -> tuple[bool, List[Warehouse]]:
    raw_wh = str(warehouse_id or "").strip().upper()
    if raw_wh == "ALL":
        _check_reports_access(current_user)
        if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Supervisors may only view reports for their assigned warehouse.",
            )
        whs = (
            db.query(Warehouse)
            .filter(Warehouse.is_active == True)
            .order_by(Warehouse.id.asc())
            .all()
        )
        return True, whs

    try:
        wh_int = int(raw_wh)
    except ValueError:
        raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")

    _check_reports_access(current_user, wh_int)
    wh = db.query(Warehouse).filter(Warehouse.id == wh_int, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    return False, [wh]


def _build_wh_monthly_sales(
    db: Session,
    wh: Warehouse,
    products: List[Product],
    m_start: date,
    m_end: date,
) -> Dict[str, Any]:
    sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == wh.id,
            InventorySession.audit_date >= m_start,
            InventorySession.audit_date <= m_end,
        )
        .order_by(InventorySession.audit_date.asc(), InventorySession.id.asc())
        .all()
    )
    sess_date_map: Dict[int, str] = {s.id: str(s.audit_date) for s in sessions if s.audit_date}
    uploaded_dates = {
        str(r[0])
        for r in db.query(SalesUploadLog.target_date)
        .filter(
            SalesUploadLog.warehouse_id == wh.id,
            SalesUploadLog.upload_type == "DAILY",
            SalesUploadLog.status == "ACTIVE",
            SalesUploadLog.target_date >= m_start,
            SalesUploadLog.target_date <= m_end,
        )
        .all()
        if r[0]
    }

    sales_by_date_prod: Dict[str, Dict[int, int]] = {}
    dates_with_sales = set(uploaded_dates)
    if sess_date_map:
        recs = (
            db.query(DailyReconciliationRecord)
            .filter(DailyReconciliationRecord.session_id.in_(list(sess_date_map.keys())))
            .all()
        )
        for r in recs:
            d_str = sess_date_map.get(r.session_id)
            if not d_str:
                continue
            qty = int(r.sales_qty or 0)
            bucket = sales_by_date_prod.setdefault(d_str, {})
            bucket[r.product_id] = qty
            if qty > 0:
                dates_with_sales.add(d_str)

    active_dates = sorted(dates_with_sales)
    items = []
    totals_by_date: Dict[str, int] = {d: 0 for d in active_dates}
    grand_total = 0

    for p in products:
        row_sales: Dict[str, int] = {}
        row_total = 0
        for d in active_dates:
            qty = int(sales_by_date_prod.get(d, {}).get(p.id, 0))
            row_sales[d] = qty
            row_total += qty
            totals_by_date[d] += qty
        grand_total += row_total
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "units_per_carton": max(1, int(p.units_per_carton or 1)),
            "sales_by_date": row_sales,
            "total_sales": row_total,
        })

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
        },
        "dates": active_dates,
        "items": items,
        "totals_by_date": totals_by_date,
        "grand_total": grand_total,
    }


@router.get("/{warehouse_id}/monthly-sales")
def get_monthly_sales_report(
    warehouse_id: str,
    month: Optional[str] = Query(None, description="YYYY-MM"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    is_all, warehouses = _resolve_report_warehouses(db, current_user, warehouse_id)
    target_month = (month or date.today().strftime("%Y-%m")).strip()
    try:
        yr_str, mo_str = target_month.split("-")
        yr, mo = int(yr_str), int(mo_str)
        last_day = calendar.monthrange(yr, mo)[1]
        m_start = date(yr, mo, 1)
        m_end = date(yr, mo, last_day)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid month format. Expected YYYY-MM.")

    products = (
        db.query(Product)
        .filter(Product.is_active == True)
        .order_by(Product.name.asc(), Product.sku.asc())
        .all()
    )

    wh_ids = [w.id for w in warehouses]
    sess_dates = [
        d[0]
        for d in db.query(InventorySession.audit_date)
        .filter(InventorySession.warehouse_id.in_(wh_ids))
        .distinct()
        .all()
        if d[0]
    ]
    log_dates = [
        d[0]
        for d in db.query(SalesUploadLog.target_date)
        .filter(
            SalesUploadLog.warehouse_id.in_(wh_ids),
            SalesUploadLog.upload_type == "DAILY",
            SalesUploadLog.status == "ACTIVE",
            SalesUploadLog.target_date.isnot(None),
        )
        .distinct()
        .all()
        if d[0]
    ]
    month_set = {d.strftime("%Y-%m") for d in (sess_dates + log_dates)}
    month_set.add(date.today().strftime("%Y-%m"))
    month_set.add(target_month)
    available_months = sorted(month_set, reverse=True)

    if not is_all:
        wh = warehouses[0]
        data = _build_wh_monthly_sales(db, wh, products, m_start, m_end)
        data["month"] = target_month
        data["available_months"] = available_months
        return data

    warehouse_breakdowns = [
        _build_wh_monthly_sales(db, w, products, m_start, m_end)
        for w in warehouses
    ]
    all_dates = sorted({d for b in warehouse_breakdowns for d in b["dates"]})
    totals_by_date: Dict[str, int] = {d: 0 for d in all_dates}
    grand_total = 0
    items = []
    prod_index_by_wh = {
        b["warehouse"]["warehouse_id"]: {it["product_id"]: it for it in b["items"]}
        for b in warehouse_breakdowns
    }

    for p in products:
        row_sales: Dict[str, int] = {}
        row_total = 0
        for d in all_dates:
            qty = sum(
                int(prod_index_by_wh[w.id].get(p.id, {}).get("sales_by_date", {}).get(d, 0))
                for w in warehouses
            )
            row_sales[d] = qty
            row_total += qty
            totals_by_date[d] += qty
        grand_total += row_total
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "units_per_carton": max(1, int(p.units_per_carton or 1)),
            "sales_by_date": row_sales,
            "total_sales": row_total,
        })

    return {
        "warehouse": {
            "warehouse_id": "ALL",
            "warehouse_code": "ALL",
            "warehouse_name": "All Warehouses (Consolidated)",
        },
        "month": target_month,
        "available_months": available_months,
        "dates": all_dates,
        "items": items,
        "totals_by_date": totals_by_date,
        "grand_total": grand_total,
        "warehouse_breakdowns": warehouse_breakdowns,
    }


def _build_wh_stock_summary(
    db: Session,
    wh: Warehouse,
    products: List[Product],
    year: Optional[int],
) -> Dict[str, Any]:
    cycles_q = db.query(MonthlyInventoryCycle).filter(
        MonthlyInventoryCycle.warehouse_id == wh.id,
        MonthlyInventoryCycle.status == "COMPLETED",
    )
    if year is not None:
        cycles_q = cycles_q.filter(MonthlyInventoryCycle.cycle_month.like(f"{year}-%"))

    cycles = cycles_q.order_by(
        func.coalesce(MonthlyInventoryCycle.period_end_date, MonthlyInventoryCycle.started_at).asc(),
        MonthlyInventoryCycle.cycle_month.asc(),
        MonthlyInventoryCycle.id.asc(),
    ).all()

    columns = []
    cycle_ids = []
    for c in cycles:
        p_start, p_end = _cycle_date_bounds(c)
        cycle_ids.append(c.id)
        columns.append({
            "col_key": str(c.id),
            "cycle_id": c.id,
            "cycle_code": c.cycle_code,
            "cycle_month": c.cycle_month,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
            "status": c.status,
        })

    item_map: Dict[tuple, int] = {}
    if cycle_ids:
        rows = (
            db.query(MonthlyInventoryItem)
            .filter(MonthlyInventoryItem.cycle_id.in_(cycle_ids))
            .all()
        )
        for r in rows:
            item_map[(r.cycle_id, r.product_id)] = int(r.physical_stock or 0)

    totals_by_col: Dict[str, int] = {col["col_key"]: 0 for col in columns}
    items = []
    for p in products:
        balances: Dict[str, int] = {}
        latest_val = 0
        for col in columns:
            val = int(item_map.get((col["cycle_id"], p.id), 0))
            balances[col["col_key"]] = val
            totals_by_col[col["col_key"]] += val
            latest_val = val
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "units_per_carton": max(1, int(p.units_per_carton or 1)),
            "balances_by_col": balances,
            "latest_closing": latest_val,
        })

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
        },
        "columns": columns,
        "items": items,
        "totals_by_col": totals_by_col,
    }


@router.get("/{warehouse_id}/monthly-stock-summary")
def get_monthly_stock_balance_summary_report(
    warehouse_id: str,
    year: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    is_all, warehouses = _resolve_report_warehouses(db, current_user, warehouse_id)
    products = (
        db.query(Product)
        .filter(Product.is_active == True)
        .order_by(Product.name.asc(), Product.sku.asc())
        .all()
    )
    wh_ids = [w.id for w in warehouses]
    all_months = [
        m[0]
        for m in db.query(MonthlyInventoryCycle.cycle_month)
        .filter(MonthlyInventoryCycle.warehouse_id.in_(wh_ids))
        .distinct()
        .all()
        if m[0] and "-" in m[0]
    ]
    available_years = sorted({int(m.split("-")[0]) for m in all_months} | {date.today().year}, reverse=True)

    if not is_all:
        data = _build_wh_stock_summary(db, warehouses[0], products, year)
        data["available_years"] = available_years
        return data

    warehouse_breakdowns = [
        _build_wh_stock_summary(db, w, products, year)
        for w in warehouses
    ]

    # Consolidated columns aligned by cycle_month (using each branch's latest completed cycle in that month)
    month_buckets: Dict[str, Dict[str, Any]] = {}
    wh_month_col_map: Dict[tuple, str] = {}
    for b in warehouse_breakdowns:
        wh_id = b["warehouse"]["warehouse_id"]
        for col in b["columns"]:
            m_key = col["cycle_month"]
            wh_month_col_map[(wh_id, m_key)] = col["col_key"]
            bucket = month_buckets.setdefault(m_key, {
                "col_key": m_key,
                "cycle_code": f"CONSOLIDATED-{m_key.replace('-', '')}",
                "cycle_month": m_key,
                "period_start_date": col["period_start_date"],
                "period_end_date": col["period_end_date"],
                "warehouse_ids": set(),
            })
            bucket["period_start_date"] = min(bucket["period_start_date"], col["period_start_date"])
            bucket["period_end_date"] = max(bucket["period_end_date"], col["period_end_date"])
            bucket["warehouse_ids"].add(wh_id)

    columns = []
    for m_key in sorted(month_buckets.keys()):
        b = month_buckets[m_key]
        columns.append({
            "col_key": b["col_key"],
            "cycle_code": b["cycle_code"],
            "cycle_month": b["cycle_month"],
            "period_start_date": b["period_start_date"],
            "period_end_date": b["period_end_date"],
            "warehouse_count": len(b["warehouse_ids"]),
            "status": "COMPLETED",
        })

    prod_index_by_wh = {
        b["warehouse"]["warehouse_id"]: {it["product_id"]: it for it in b["items"]}
        for b in warehouse_breakdowns
    }
    totals_by_col: Dict[str, int] = {col["col_key"]: 0 for col in columns}
    items = []
    for p in products:
        balances: Dict[str, int] = {}
        latest_val = 0
        for col in columns:
            m_key = col["cycle_month"]
            val = 0
            for w in warehouses:
                c_key = wh_month_col_map.get((w.id, m_key))
                if c_key:
                    val += int(prod_index_by_wh[w.id].get(p.id, {}).get("balances_by_col", {}).get(c_key, 0))
            balances[col["col_key"]] = val
            totals_by_col[col["col_key"]] += val
            latest_val = val
        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "units_per_carton": max(1, int(p.units_per_carton or 1)),
            "balances_by_col": balances,
            "latest_closing": latest_val,
        })

    return {
        "warehouse": {
            "warehouse_id": "ALL",
            "warehouse_code": "ALL",
            "warehouse_name": "All Warehouses (Consolidated)",
        },
        "available_years": available_years,
        "columns": columns,
        "items": items,
        "totals_by_col": totals_by_col,
        "warehouse_breakdowns": warehouse_breakdowns,
    }


def _summarize_expiry_lots(items: List[Dict[str, Any]]) -> Dict[str, Any]:
    counts = {"EXPIRED": 0, "CRITICAL": 0, "WARNING": 0, "NOTICE": 0, "OK": 0}
    total_units = 0
    total_value = 0.0
    for it in items:
        urg = str(it.get("urgency") or "OK").upper()
        if urg in counts:
            counts[urg] += 1
        total_units += int(it.get("remaining_units") or 0)
        total_value += float(it.get("value_usd") or 0.0)
    return {
        "total_lots": len(items),
        "expired_count": counts["EXPIRED"],
        "critical_count": counts["CRITICAL"],
        "warning_count": counts["WARNING"],
        "notice_count": counts["NOTICE"],
        "ok_count": counts["OK"],
        "total_units": total_units,
        "total_value_usd": round(total_value, 2),
    }


def _build_wh_expiries(
    db: Session,
    wh: Warehouse,
    prod_by_id: Dict[int, Product],
    urgency_filter: Optional[str] = None,
) -> Dict[str, Any]:
    fefo_map = calculate_warehouse_fefo_state(
        db, wh.id, include_depleted=False, include_undated=False
    )
    items: List[Dict[str, Any]] = []
    urg_norm = urgency_filter.strip().upper() if urgency_filter else None

    for pid, lots in fefo_map.items():
        prod = prod_by_id.get(pid)
        pack = max(1, int(prod.units_per_carton or 1)) if prod else 1
        for lot in lots:
            if not lot.get("expiry_date") or int(lot.get("remaining_units") or 0) <= 0:
                continue
            urg = str(lot.get("urgency") or "HEALTHY").upper()
            if urg_norm and urg_norm != "ALL" and urg != urg_norm:
                continue
            items.append({
                "warehouse_id": wh.id,
                "warehouse_code": wh.code,
                "warehouse_name": wh.name,
                "product_id": pid,
                "sku": lot.get("sku") or (prod.sku if prod else ""),
                "product_name": lot.get("product_name") or (prod.name if prod else ""),
                "category": lot.get("category") or (prod.category if prod else ""),
                "units_per_carton": pack,
                "batch_number": lot.get("batch_number") or "—",
                "expiry_date": lot.get("expiry_date"),
                "days_remaining": lot.get("days_remaining"),
                "urgency": urg,
                "remaining_cartons": int(lot.get("remaining_cartons") or 0),
                "loose_units": int(lot.get("loose_units") or 0),
                "remaining_units": int(lot.get("remaining_units") or 0),
                "value_usd": round(float(lot.get("value_usd") or 0.0), 2),
                "source": lot.get("source") or "STOCK",
            })

    items.sort(
        key=lambda x: (
            x.get("expiry_date") or "9999-12-31",
            (x.get("product_name") or "").lower(),
            x.get("warehouse_code") or "",
        )
    )
    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
        },
        "summary": _summarize_expiry_lots(items),
        "items": items,
    }


@router.get("/{warehouse_id}/expiries")
def get_all_expiries_report(
    warehouse_id: str,
    urgency: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    is_all, warehouses = _resolve_report_warehouses(db, current_user, warehouse_id)
    products = db.query(Product).filter(Product.is_active == True).all()
    prod_by_id = {p.id: p for p in products}

    if not is_all:
        return _build_wh_expiries(db, warehouses[0], prod_by_id, urgency_filter=urgency)

    warehouse_breakdowns = [
        _build_wh_expiries(db, w, prod_by_id, urgency_filter=urgency)
        for w in warehouses
    ]
    all_items = []
    for b in warehouse_breakdowns:
        all_items.extend(b["items"])
    all_items.sort(
        key=lambda x: (
            x.get("expiry_date") or "9999-12-31",
            (x.get("product_name") or "").lower(),
            x.get("warehouse_code") or "",
        )
    )
    return {
        "warehouse": {
            "warehouse_id": "ALL",
            "warehouse_code": "ALL",
            "warehouse_name": "All Warehouses (Consolidated)",
        },
        "summary": _summarize_expiry_lots(all_items),
        "items": all_items,
        "warehouse_breakdowns": warehouse_breakdowns,
    }
