from datetime import date, timedelta
from typing import Optional, List, Dict
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func
from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import (
    User, Warehouse, InventorySession, DailyReconciliationRecord,
    Product, PhysicalCount, ShipmentArrival, Transfer, SalesUploadLog,
    MonthlyInventoryCycle,
)
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from app.api.v1.alerts import (
    resolve_warehouse_scope,
    calculate_warehouse_fefo_batches,
    get_latest_completed_monthly_snapshot,
)

router = APIRouter(prefix="/dashboard", tags=["Dashboard Real-time Telemetry"])


def resolve_wh_id(warehouse_id: Optional[int], current_user: User, db: Session) -> int:
    if current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"] and warehouse_id:
        return warehouse_id
    if current_user.warehouse_id:
        return current_user.warehouse_id
    first_wh = db.query(Warehouse).filter(Warehouse.is_active == True).first()
    return first_wh.id if first_wh else 1


@router.get("/summary")
def get_dashboard_summary(
    warehouse_id: Optional[str] = None,
    target_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)
    t_date = target_date or date.today()

    total_physical = 0
    total_required = 0
    total_sales = 0
    carton_units = 0
    loose_units = 0
    display_units = 0
    discrepancy_count = 0
    total_abs_diff = 0
    total_monthly_book = 0
    counted_skus_union = set()
    active_sku_count = db.query(Product).filter(Product.is_active == True).count()
    session_statuses = []
    daily_sales_status = []
    any_monthly_active = False
    completed_cycle_codes = []

    for wh in warehouses:
        session = get_or_create_session(db, wh.id, t_date)
        if session.status != "INVENTORY_DONE":
            sync_session_calculations(db, session)
        session_statuses.append(session.status)

        active_monthly = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == wh.id,
            MonthlyInventoryCycle.status == "ACTIVE",
        ).first()
        if active_monthly:
            any_monthly_active = True

        # Discrepancy & Accuracy come strictly from the latest COMPLETED Monthly Physical Inventory
        snap = get_latest_completed_monthly_snapshot(db, wh.id)
        if snap["cycle"]:
            completed_cycle_codes.append(snap["cycle"].cycle_code)
            discrepancy_count += len(snap["discrepancy_items"])
            total_abs_diff += int(snap["total_abs_variance"] or 0)
            total_monthly_book += int(snap["total_book_stock"] or 0)

        records = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(DailyReconciliationRecord.session_id == session.id)
            .all()
        )

        for r in records:
            use_phys = bool(active_monthly or r.is_physical_reset or session.status == "INVENTORY_DONE")
            live_qty = int((r.physical_stock if use_phys else r.required_stock) or 0)
            total_physical += live_qty
            total_required += int(r.required_stock or 0)
            total_sales += int(r.sales_qty or 0)
            c_units = r.carton_count * (r.product.units_per_carton if r.product else 1)
            carton_units += c_units
            loose_units += r.loose_count
            display_units += r.display_count
            if active_monthly:
                if r.physical_stock > 0 or r.carton_count > 0 or r.loose_count > 0 or r.display_count > 0:
                    counted_skus_union.add((wh.id, r.product_id) if is_consolidated else r.product_id)
            elif snap["cycle"]:
                counted_skus_union.add((wh.id, r.product_id) if is_consolidated else r.product_id)

        upload_log = (
            db.query(SalesUploadLog)
            .filter(
                SalesUploadLog.warehouse_id == wh.id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.target_date == t_date,
                SalesUploadLog.status == "ACTIVE",
            )
            .order_by(SalesUploadLog.id.desc())
            .first()
        )
        daily_sales_status.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "uploaded": upload_log is not None,
            "filename": upload_log.filename if upload_log else None,
            "total_units_sold": int(upload_log.total_units_sold or 0) if upload_log else 0,
            "uploaded_at": upload_log.created_at.strftime("%H:%M") if (upload_log and upload_log.created_at) else None,
        })

    # If consolidated, compare counted SKUs against total warehouse-SKU pairs
    total_skus = (active_sku_count * len(warehouses)) if is_consolidated else active_sku_count
    counted_products = len(counted_skus_union)
    progress_pct = round((counted_products / total_skus * 100), 1) if total_skus > 0 else 0

    if total_physical > 0:
        carton_pct = round((carton_units / total_physical) * 100)
        loose_pct = round((loose_units / total_physical) * 100)
        display_pct = max(0, 100 - carton_pct - loose_pct)
    else:
        carton_pct = loose_pct = display_pct = 0

    if is_consolidated:
        pending_transfers = db.query(Transfer).filter(Transfer.status == "IN_TRANSIT").count()
    else:
        wh_id = warehouses[0].id if warehouses else 1
        pending_transfers = db.query(Transfer).filter(
            ((Transfer.from_warehouse_id == wh_id) | (Transfer.to_warehouse_id == wh_id)),
            Transfer.status == "IN_TRANSIT"
        ).count()

    accuracy_pct = 100.0
    if total_monthly_book > 0:
        accuracy_pct = max(0.0, round((1.0 - (total_abs_diff / total_monthly_book)) * 100, 1))
    elif total_abs_diff > 0:
        accuracy_pct = 0.0

    all_done = bool(session_statuses) and all(st == "INVENTORY_DONE" for st in session_statuses)
    sales_uploaded_count = sum(1 for s in daily_sales_status if s["uploaded"])
    status_label = (
        "Audit In Progress"
        if any_monthly_active
        else ("Inventory Reconciled" if (all_done or completed_cycle_codes) else "Audit In Progress")
    )

    return {
        "is_consolidated": is_consolidated,
        "monthly_cycle_active": any_monthly_active,
        "completed_cycle_codes": completed_cycle_codes,
        "warehouse_id": None if is_consolidated else (warehouses[0].id if warehouses else None),
        "warehouse_name": (
            "All Warehouses (Consolidated)"
            if is_consolidated
            else (warehouses[0].name if warehouses else "Warehouse")
        ),
        "audit_date": str(t_date),
        "session_status": "UNDER_PROCESS" if any_monthly_active else ("INVENTORY_DONE" if (all_done or completed_cycle_codes) else "UNDER_PROCESS"),
        "status_text": status_label,
        "total_physical_units": total_physical,
        "total_required_units": total_required,
        "total_difference_units": total_physical - total_required,
        "total_sales_units": total_sales,
        "discrepancy_count": discrepancy_count,
        "total_skus": total_skus,
        "counted_skus": counted_products,
        "progress_pct": progress_pct,
        "accuracy_pct": accuracy_pct,
        "daily_sales_status": daily_sales_status,
        "sales_uploaded_count": sales_uploaded_count,
        "sales_total_warehouses": len(daily_sales_status),
        "breakdown": {
            "carton_units": carton_units,
            "loose_units": loose_units,
            "display_units": display_units,
            "carton_pct": carton_pct,
            "loose_pct": loose_pct,
            "display_pct": display_pct,
        },
        "pending_transfers": pending_transfers,
    }


@router.get("/near-expiry")
def get_dashboard_near_expiry(
    months: int = 8,
    warehouse_id: Optional[str] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Returns Near Expiry products within 8, 6, or 3 months with Yellow/Orange/Red tiers.
    Supervisors see their branch; HQ Admin & Super Admin receive both consolidated HQ and per-warehouse breakdowns.
    """
    if months not in (3, 6, 8):
        months = 8
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)

    consolidated_items: List[dict] = []
    by_warehouse: List[dict] = []
    for wh in warehouses:
        wh_items = calculate_warehouse_fefo_batches(
            db, wh.id, months=months, include_depleted=False, warehouse_obj=wh
        )
        consolidated_items.extend(wh_items)
        by_warehouse.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "total": len(wh_items),
            "red_3m": sum(1 for i in wh_items if i["expiry_tier"] == "RED_3M"),
            "orange_6m": sum(1 for i in wh_items if i["expiry_tier"] == "ORANGE_6M"),
            "yellow_8m": sum(1 for i in wh_items if i["expiry_tier"] == "YELLOW_8M"),
            "items": wh_items,
        })

    consolidated_items.sort(key=lambda x: (x["days_remaining"], x["sku"], x["warehouse_id"]))
    return {
        "months": months,
        "is_consolidated": is_consolidated,
        "tier_counts": {
            "red_3m": sum(1 for i in consolidated_items if i["expiry_tier"] == "RED_3M"),
            "orange_6m": sum(1 for i in consolidated_items if i["expiry_tier"] == "ORANGE_6M"),
            "yellow_8m": sum(1 for i in consolidated_items if i["expiry_tier"] == "YELLOW_8M"),
            "total": len(consolidated_items),
        },
        "consolidated_items": consolidated_items,
        "by_warehouse": by_warehouse,
    }


@router.get("/discrepancies")
def get_dashboard_discrepancies(
    warehouse_id: Optional[str] = None,
    target_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Returns stock discrepancy SKUs from each warehouse's latest COMPLETED Monthly
    Physical Inventory cycle so discrepancies stay fixed between monthly audits.
    """
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)

    items: List[dict] = []
    by_warehouse: List[dict] = []
    for wh in warehouses:
        snap = get_latest_completed_monthly_snapshot(db, wh.id)
        cyc = snap["cycle"]
        wh_items = []
        for d in snap["discrepancy_items"]:
            diff_val = d["variance"]
            entry = {
                "record_id": d["item_id"],
                "warehouse_id": wh.id,
                "warehouse_code": wh.code,
                "warehouse_name": wh.name,
                "cycle_code": cyc.cycle_code if cyc else None,
                "cycle_month": cyc.cycle_month if cyc else None,
                "product_id": d["product_id"],
                "sku": d["sku"],
                "name": d["product_name"],
                "category": d["category"],
                "required_stock": d["book_stock"],
                "physical_stock": d["physical_stock"],
                "difference": diff_val,
                "status": "Surplus" if diff_val > 0 else "Shortage",
            }
            items.append(entry)
            wh_items.append(entry)

        wh_items.sort(key=lambda x: (-abs(x["difference"]), x["name"]))
        by_warehouse.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "cycle_code": cyc.cycle_code if cyc else None,
            "count": len(wh_items),
            "net_difference": snap["net_variance"],
            "items": wh_items,
        })

    items.sort(key=lambda x: (-abs(x["difference"]), x["name"], x["warehouse_id"]))
    return {
        "is_consolidated": is_consolidated,
        "cycle_code": by_warehouse[0]["cycle_code"] if (not is_consolidated and by_warehouse) else None,
        "total_discrepancies": len(items),
        "by_warehouse": by_warehouse,
        "items": items,
    }


def _classify_runway_tier(days_left: Optional[float]) -> str:
    if days_left is None:
        return "NO_MOVEMENT"
    if days_left <= 7.0:
        return "CRITICAL_7D"
    if days_left <= 15.0:
        return "WATCH_15D"
    return "HEALTHY"


@router.get("/stock-runway")
def get_dashboard_stock_runway(
    warehouse_id: Optional[str] = None,
    window_days: int = 30,
    target_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Estimates how many days remaining stock will last per product based on
    average daily sales recorded in uploaded Daily Sales sheets (SalesUploadLog DAILY).
    Restricted to Super Admin and HQ Admin.
    """
    role_code = current_user.role.code if current_user.role else ""
    if role_code not in ("SUPER_ADMIN", "HQ_ADMIN"):
        raise HTTPException(
            status_code=403,
            detail="Only Super Admin and HQ Admin can view dashboard stock runway."
        )

    win_days = max(1, min(90, int(window_days or 30)))
    t_date = target_date or date.today()
    start_window = t_date - timedelta(days=win_days - 1)
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)

    products = (
        db.query(Product)
        .filter(Product.is_active == True)
        .order_by(Product.name.asc(), Product.sku.asc())
        .all()
    )

    hq_agg: Dict[int, Dict] = {
        p.id: {
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "category": p.category or "",
            "units_per_carton": int(p.units_per_carton or 1),
            "remaining_units": 0,
            "today_sales_units": 0,
            "avg_daily_sales": 0.0,
            "period_sales_total": 0,
            "sales_days_count": 0,
        }
        for p in products
    }

    by_warehouse: List[dict] = []
    for wh in warehouses:
        today_sess = get_or_create_session(db, wh.id, t_date)
        if today_sess.status != "INVENTORY_DONE":
            sync_session_calculations(db, today_sess)

        today_recs = {
            r.product_id: r
            for r in db.query(DailyReconciliationRecord)
            .filter(DailyReconciliationRecord.session_id == today_sess.id)
            .all()
        }

        uploaded_dates = sorted({
            d[0]
            for d in db.query(SalesUploadLog.target_date)
            .filter(
                SalesUploadLog.warehouse_id == wh.id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.status == "ACTIVE",
                SalesUploadLog.target_date.isnot(None),
                SalesUploadLog.target_date >= start_window,
                SalesUploadLog.target_date <= t_date,
            )
            .all()
            if d[0] is not None
        })
        sales_days_count = len(uploaded_dates)

        period_sales_by_prod: Dict[int, int] = {}
        if uploaded_dates:
            sess_ids = [
                s[0]
                for s in db.query(InventorySession.id)
                .filter(
                    InventorySession.warehouse_id == wh.id,
                    InventorySession.audit_date.in_(uploaded_dates),
                )
                .all()
            ]
            if sess_ids:
                for pid, qty_sum in (
                    db.query(
                        DailyReconciliationRecord.product_id,
                        func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0),
                    )
                    .filter(DailyReconciliationRecord.session_id.in_(sess_ids))
                    .group_by(DailyReconciliationRecord.product_id)
                    .all()
                ):
                    period_sales_by_prod[pid] = int(qty_sum or 0)

        wh_items: List[dict] = []
        for p in products:
            rec = today_recs.get(p.id)
            use_phys = bool(rec and (rec.is_physical_reset or today_sess.status == "INVENTORY_DONE"))
            remaining = max(0, int((rec.physical_stock if use_phys else rec.required_stock) or 0)) if rec else 0
            today_sales = int(rec.sales_qty or 0) if rec else 0
            total_period_sales = period_sales_by_prod.get(p.id, 0)
            avg_daily = round(total_period_sales / sales_days_count, 2) if sales_days_count > 0 else 0.0
            days_left = round(remaining / avg_daily, 1) if avg_daily > 0 else None
            tier = _classify_runway_tier(days_left)

            wh_items.append({
                "warehouse_id": wh.id,
                "warehouse_code": wh.code,
                "warehouse_name": wh.name,
                "product_id": p.id,
                "sku": p.sku,
                "product_name": p.name,
                "category": p.category or "",
                "units_per_carton": int(p.units_per_carton or 1),
                "remaining_units": remaining,
                "today_sales_units": today_sales,
                "avg_daily_sales": avg_daily,
                "period_sales_total": total_period_sales,
                "sales_days_count": sales_days_count,
                "days_remaining": days_left,
                "runway_tier": tier,
            })

            agg_row = hq_agg[p.id]
            agg_row["remaining_units"] += remaining
            agg_row["today_sales_units"] += today_sales
            agg_row["avg_daily_sales"] += avg_daily
            agg_row["period_sales_total"] += total_period_sales
            agg_row["sales_days_count"] = max(agg_row["sales_days_count"], sales_days_count)

        wh_items.sort(
            key=lambda x: (
                0 if x["days_remaining"] is not None else 1,
                x["days_remaining"] if x["days_remaining"] is not None else 999999.0,
                (x["product_name"] or "").lower(),
            )
        )
        by_warehouse.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "sales_days_count": sales_days_count,
            "critical_7d": sum(1 for i in wh_items if i["runway_tier"] == "CRITICAL_7D"),
            "watch_15d": sum(1 for i in wh_items if i["runway_tier"] == "WATCH_15D"),
            "healthy": sum(1 for i in wh_items if i["runway_tier"] == "HEALTHY"),
            "moving_skus": sum(1 for i in wh_items if i["avg_daily_sales"] > 0),
            "items": wh_items,
        })

    consolidated_items: List[dict] = []
    for agg_row in hq_agg.values():
        avg_d = round(agg_row["avg_daily_sales"], 2)
        rem = agg_row["remaining_units"]
        days_left = round(rem / avg_d, 1) if avg_d > 0 else None
        consolidated_items.append({
            **agg_row,
            "avg_daily_sales": avg_d,
            "days_remaining": days_left,
            "runway_tier": _classify_runway_tier(days_left),
        })

    consolidated_items.sort(
        key=lambda x: (
            0 if x["days_remaining"] is not None else 1,
            x["days_remaining"] if x["days_remaining"] is not None else 999999.0,
            (x["product_name"] or "").lower(),
        )
    )

    return {
        "is_consolidated": is_consolidated,
        "window_days": win_days,
        "audit_date": str(t_date),
        "tier_counts": {
            "critical_7d": sum(1 for i in consolidated_items if i["runway_tier"] == "CRITICAL_7D"),
            "watch_15d": sum(1 for i in consolidated_items if i["runway_tier"] == "WATCH_15D"),
            "healthy": sum(1 for i in consolidated_items if i["runway_tier"] == "HEALTHY"),
            "moving_skus": sum(1 for i in consolidated_items if i["avg_daily_sales"] > 0),
            "total": len(consolidated_items),
        },
        "consolidated_items": consolidated_items,
        "by_warehouse": by_warehouse,
    }


@router.get("/categories")
def get_dashboard_categories(
    warehouse_id: Optional[str] = None,
    target_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses, _ = resolve_warehouse_scope(warehouse_id, current_user, db)
    t_date = target_date or date.today()

    cat_map = {}
    for wh in warehouses:
        session = get_or_create_session(db, wh.id, t_date)
        if session.status != "INVENTORY_DONE":
            sync_session_calculations(db, session)
        records = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(DailyReconciliationRecord.session_id == session.id)
            .all()
        )
        for r in records:
            cat = r.product.category if r.product and r.product.category else "General"
            if cat not in cat_map:
                cat_map[cat] = {"name": cat, "req": 0, "phys": 0, "diff": 0}
            cat_map[cat]["req"] += r.required_stock
            cat_map[cat]["phys"] += r.physical_stock
            cat_map[cat]["diff"] += r.difference

    cat_list = list(cat_map.values())
    max_val = max([max(c["req"], c["phys"]) for c in cat_list], default=100) or 100
    colors = [
        "bg-indigo-600", "bg-blue-600", "bg-indigo-500", "bg-emerald-600",
        "bg-violet-600", "bg-cyan-600", "bg-amber-600", "bg-teal-600"
    ]
    result = []
    for idx, c in enumerate(cat_list):
        higher = max(c["req"], c["phys"])
        pct = max(15, min(100, round((higher / max_val) * 100)))
        result.append({
            "name": c["name"],
            "req": c["req"],
            "phys": c["phys"],
            "diff": c["diff"],
            "height": f"{pct}%",
            "color": colors[idx % len(colors)],
        })
    result.sort(key=lambda x: max(x["req"], x["phys"]), reverse=True)
    return result[:8]


@router.get("/top-products")
def get_dashboard_top_products(
    warehouse_id: Optional[str] = None,
    target_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses, _ = resolve_warehouse_scope(warehouse_id, current_user, db)
    t_date = target_date or date.today()

    by_prod = {}
    for wh in warehouses:
        session = get_or_create_session(db, wh.id, t_date)
        if session.status != "INVENTORY_DONE":
            sync_session_calculations(db, session)
        records = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(DailyReconciliationRecord.session_id == session.id)
            .all()
        )
        for r in records:
            entry = by_prod.setdefault(r.product_id, {
                "sku": r.product.sku if r.product else "N/A",
                "name": r.product.name if r.product else "Unknown",
                "category": r.product.category if r.product else "General",
                "physical": 0,
                "required": 0,
                "difference": 0,
                "units_per_carton": r.product.units_per_carton if r.product else 50,
            })
            entry["physical"] += r.physical_stock
            entry["required"] += r.required_stock
            entry["difference"] += r.difference

    sorted_rows = sorted(
        by_prod.values(),
        key=lambda e: (1 if e["difference"] != 0 else 0, e["physical"]),
        reverse=True,
    )
    items = []
    for e in sorted_rows[:6]:
        diff = e["difference"]
        if diff < 0:
            st, st_col, d_col, d_txt = "Discrepancy", "bg-rose-50 text-rose-700 border-rose-200", "text-rose-600 font-bold", f"{diff:,} un"
        elif diff > 0:
            st, st_col, d_col, d_txt = "Surplus", "bg-emerald-50 text-emerald-700 border-emerald-200", "text-emerald-600 font-bold", f"+{diff:,} un"
        else:
            st, st_col, d_col, d_txt = "Reconciled", "bg-slate-50 text-slate-700 border-slate-200", "text-slate-500 font-medium", "0 un"

        items.append({
            "sku": e["sku"],
            "name": e["name"],
            "category": e["category"],
            "status": st,
            "status_color": st_col,
            "physical": f"{e['physical']:,} un",
            "difference": d_txt,
            "diff_color": d_col,
            "required": f"{e['required']:,} un",
            "units_per_carton": e["units_per_carton"],
        })
    return items


@router.get("/logistics-inflow")
def get_dashboard_logistics(
    warehouse_id: Optional[str] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)
    wh_ids = [w.id for w in warehouses]

    arr_q = db.query(ShipmentArrival).filter(ShipmentArrival.is_deleted == False)
    if not is_consolidated and wh_ids:
        arr_q = arr_q.filter(ShipmentArrival.warehouse_id.in_(wh_ids))
    arr = arr_q.order_by(ShipmentArrival.created_at.desc()).first()

    latest_arrival = None
    if arr:
        units = sum(i.units_received for i in arr.items)
        wh_label = f" • {arr.warehouse.name.split(' ')[0]}" if (is_consolidated and arr.warehouse) else ""
        latest_arrival = {
            "title": f"Shipment {arr.shipment_number or f'{arr.id:02d}/26'} ({arr.freight_type.capitalize() if arr.freight_type else 'Container'}){wh_label}",
            "subtitle": f"{arr.container_number or 'Container'} • BL {arr.tracking_bl_number or 'N/A'}",
            "status": arr.status,
            "units": units,
            "date": str(arr.received_date)
        }

    trf_q = db.query(Transfer)
    if not is_consolidated and wh_ids:
        trf_q = trf_q.filter(
            (Transfer.from_warehouse_id.in_(wh_ids)) | (Transfer.to_warehouse_id.in_(wh_ids))
        )
    trf = trf_q.order_by(Transfer.dispatched_at.desc()).first()

    latest_transfer = None
    if trf:
        units = sum(i.dispatched_qty for i in trf.items)
        dest = trf.to_warehouse.name if trf.to_warehouse else "Destination"
        orig = trf.from_warehouse.name if trf.from_warehouse else "Origin"
        if not is_consolidated and wh_ids and trf.to_warehouse_id == wh_ids[0]:
            title = f"Transfer In from {orig}"
        elif is_consolidated:
            title = f"{orig.split(' ')[0]} → {dest.split(' ')[0]}"
        else:
            title = f"Transfer Note to {dest}"
        latest_transfer = {
            "title": title,
            "subtitle": f"{trf.transfer_number} • {trf.driver_name or 'Driver'} ({trf.vehicle_plate or 'Plate'})",
            "status": trf.status,
            "units": units,
            "date": str(trf.transfer_date or (trf.dispatched_at.date() if trf.dispatched_at else date.today()))
        }

    today_sessions = (
        db.query(InventorySession.id)
        .filter(InventorySession.warehouse_id.in_(wh_ids), InventorySession.audit_date == date.today())
        .all()
        if wh_ids
        else []
    )
    sess_ids = [s[0] for s in today_sessions]
    total_sales = 0
    if sess_ids:
        total_sales = db.query(func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0)).filter(
            DailyReconciliationRecord.session_id.in_(sess_ids)
        ).scalar() or 0

    return {
        "latest_arrival": latest_arrival,
        "latest_transfer": latest_transfer,
        "sales_today": total_sales
    }


@router.get("/live-stream")
def get_dashboard_live_stream(
    warehouse_id: Optional[str] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)
    wh_ids = [w.id for w in warehouses]

    counts_q = (
        db.query(PhysicalCount)
        .join(InventorySession, PhysicalCount.session_id == InventorySession.id)
    )
    if wh_ids:
        counts_q = counts_q.filter(InventorySession.warehouse_id.in_(wh_ids))
    counts = counts_q.order_by(PhysicalCount.created_at.desc()).limit(12).all()

    feed = []
    for c in counts:
        time_str = c.created_at.strftime("%I:%M %p") if c.created_at else "Today"
        u_name = c.user.full_name if c.user else "Warehouse Staff"
        r_name = c.user.role.name if c.user and c.user.role else "Counter"
        wh_tag = f" [{c.session.warehouse.name.split(' ')[0]}]" if (is_consolidated and c.session and c.session.warehouse) else ""
        p_name = c.product.name if c.product else "Medicine"

        if c.count_type == "CARTON":
            text = f"Logged {c.quantity} Cartons for {p_name}{wh_tag}"
        elif c.count_type == "LOOSE":
            text = f"Counted {c.quantity} Loose Units for {p_name}{wh_tag}"
        else:
            reason = f" ({c.change_reason_key})" if c.change_reason_key else ""
            text = f"Verified Showcase Display: {c.quantity} units for {p_name}{reason}{wh_tag}"

        feed.append({
            "time": time_str,
            "user": u_name,
            "role": r_name,
            "text": text,
            "type": c.count_type.lower()
        })

    if not feed:
        wh_name = "All Warehouses (Consolidated)" if is_consolidated else (warehouses[0].name if warehouses else "Warehouse")
        feed = [
            {
                "time": "08:00 AM",
                "user": "System Engine",
                "role": "Audit Engine",
                "text": f"Initialized Daily Audit Session for {wh_name}",
                "type": "system"
            },
            {
                "time": "08:05 AM",
                "user": "System Engine",
                "role": "Catalog Engine",
                "text": "Active pharmaceutical SKUs ready for floor counting",
                "type": "system"
            }
        ]

    return feed
