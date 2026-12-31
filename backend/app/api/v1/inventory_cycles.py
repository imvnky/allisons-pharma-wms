import json
from datetime import date, datetime
import calendar
from typing import Optional, List, Dict, Any, Tuple
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, status
from starlette.requests import Request
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func
from pydantic import BaseModel

from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, Warehouse, Product, ProductCodeAlias,
    MonthlyInventoryCycle, MonthlyInventoryItem, MonthlyInventoryRectificationLog, SalesUploadLog,
    PhysicalCount, ShipmentArrival, ShipmentArrivalItem,
    Transfer, TransferItem, InventorySession, DailyReconciliationRecord, WarehouseOpeningStock,
    ApiLog,
)
from app.schemas.dto import MonthlyItemRectifyRequest, MonthlyItemRemarksRequest
from app.services.excel_sales_parser import parse_sales_excel
from app.services.fefo_service import calculate_warehouse_fefo_state, get_separated_arrivals_maps
from app.api.v1.admin import get_counting_expiry_rules

router = APIRouter(prefix="/inventory-cycles", tags=["Monthly Physical Inventory"])


class StartCycleRequest(BaseModel):
    warehouse_id: Optional[int] = None  # None = start for all active warehouses
    cycle_month: Optional[str] = None   # "YYYY-MM", defaults to current month
    period_start_date: Optional[date] = None
    period_end_date: Optional[date] = None
    notes: Optional[str] = None


class StopCycleRequest(BaseModel):
    cycle_id: Optional[int] = None
    warehouse_id: Optional[int] = None
    stop_all: bool = False
    notes: Optional[str] = None


class SalesMappingRow(BaseModel):
    external_code: Optional[str] = ""
    external_name: Optional[str] = ""
    product_id: Optional[int] = None
    quantity: int = 0
    sales_amount: float = 0.0
    save_alias: bool = True


class CommitSalesUploadRequest(BaseModel):
    filename: str
    rows: List[SalesMappingRow]


class RevertMonthlySalesRequest(BaseModel):
    upload_id: Optional[int] = None
    reason: str


def process_sales_upload_rows(
    db: Session,
    warehouse_id: int,
    rows: List[SalesMappingRow],
) -> Tuple[Dict[int, int], int, int, int, float, List[int]]:
    """Aggregates matched sales rows by product_id and persists new POS aliases, returning created alias IDs."""
    sales_by_product: Dict[int, int] = {}
    matched = 0
    unmatched = 0
    total_units = 0
    total_amount = 0.0
    created_alias_ids: List[int] = []

    for r in rows:
        if r.product_id:
            matched += 1
            qty = max(0, int(r.quantity or 0))
            sales_by_product[r.product_id] = sales_by_product.get(r.product_id, 0) + qty
            total_units += qty
            total_amount += max(0.0, float(r.sales_amount or 0.0))

            if r.save_alias and ((r.external_code and r.external_code.strip()) or (r.external_name and r.external_name.strip())):
                ext_code = r.external_code.strip().upper() if r.external_code and r.external_code.strip() else None
                ext_name = (r.external_name or "").strip()[:200]
                alias = db.query(ProductCodeAlias).filter(
                    ProductCodeAlias.warehouse_id == warehouse_id,
                    ProductCodeAlias.product_id == r.product_id,
                    ProductCodeAlias.external_code == ext_code,
                    ProductCodeAlias.external_name == ext_name,
                ).first()
                if not alias:
                    new_alias = ProductCodeAlias(
                        warehouse_id=warehouse_id,
                        external_code=ext_code,
                        external_name=ext_name,
                        product_id=r.product_id,
                    )
                    db.add(new_alias)
                    db.flush()
                    created_alias_ids.append(new_alias.id)
        else:
            unmatched += 1

    return sales_by_product, matched, unmatched, total_units, total_amount, created_alias_ids


def cleanup_created_aliases(
    db: Session,
    warehouse_id: int,
    created_alias_ids_raw: Optional[str],
) -> int:
    """Deletes ProductCodeAlias rows originally created by a reverted upload."""
    if not created_alias_ids_raw:
        return 0
    try:
        parsed = json.loads(created_alias_ids_raw)
        alias_ids = [int(x) for x in parsed if isinstance(x, (int, str)) and str(x).isdigit()]
    except Exception:
        alias_ids = []
    if not alias_ids:
        return 0
    return int(
        db.query(ProductCodeAlias)
        .filter(
            ProductCodeAlias.warehouse_id == warehouse_id,
            ProductCodeAlias.id.in_(alias_ids),
        )
        .delete(synchronize_session=False)
        or 0
    )


def _month_date_bounds(cycle_month: str):
    year, month = map(int, cycle_month.split("-"))
    first_day = date(year, month, 1)
    last_day = date(year, month, calendar.monthrange(year, month)[1])
    return first_day, last_day


def _cycle_date_bounds(cycle: MonthlyInventoryCycle):
    first_day, last_day = _month_date_bounds(cycle.cycle_month)
    return (
        getattr(cycle, "period_start_date", None) or first_day,
        getattr(cycle, "period_end_date", None) or last_day,
    )


def _recalc_monthly_item(item: MonthlyInventoryItem, product: Product):
    item.book_stock = item.opening_stock + item.arrivals_qty - item.transfers_qty - item.sales_qty
    item.physical_stock = (item.carton_count * (product.units_per_carton or 1)) + item.loose_count + item.display_count
    item.variance = item.physical_stock - item.book_stock


def _cascade_daily_openings(
    db: Session,
    warehouse_id: int,
    after_date: date,
    physical_by_product: Dict[int, int],
) -> None:
    """Propagates physical closing stock into opening_stock of subsequent open daily sessions until the next INVENTORY_DONE."""
    if not physical_by_product:
        return
    from app.api.v1.reconciliation import recalculate_record

    next_sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date > after_date,
        )
        .order_by(InventorySession.audit_date.asc(), InventorySession.id.asc())
        .all()
    )
    if not next_sessions:
        return

    carry_map = {pid: int(qty) for pid, qty in physical_by_product.items()}
    for ns in next_sessions:
        if ns.status == "INVENTORY_DONE":
            break
        nrecs = (
            db.query(DailyReconciliationRecord)
            .filter(DailyReconciliationRecord.session_id == ns.id)
            .all()
        )
        for nrec in nrecs:
            if nrec.product_id in carry_map:
                nrec.opening_stock = carry_map[nrec.product_id]
                recalculate_record(nrec, nrec.product)
                carry_map[nrec.product_id] = int(nrec.required_stock or 0)


def sync_monthly_cycle(db: Session, cycle: MonthlyInventoryCycle):
    if cycle.status == "COMPLETED":
        return

    first_day, last_day = _cycle_date_bounds(cycle)
    wh_id = cycle.warehouse_id
    items = (
        db.query(MonthlyInventoryItem)
        .options(joinedload(MonthlyInventoryItem.product))
        .join(Product, MonthlyInventoryItem.product_id == Product.id)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .order_by(func.lower(Product.name).asc(), Product.sku.asc())
        .all()
    )
    if not items:
        return

    # Bulk period-to-date verified arrivals separated by Sea / Air / Internal Transfer
    sea_map, air_map, in_trf_map = get_separated_arrivals_maps(db, wh_id, first_day, last_day)

    # Bulk period-to-date outward transfers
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

    # Bulk physical counts linked to this cycle
    carton_map = dict(
        db.query(PhysicalCount.product_id, func.coalesce(func.sum(PhysicalCount.quantity), 0))
        .filter(PhysicalCount.monthly_cycle_id == cycle.id, PhysicalCount.count_type == "CARTON")
        .group_by(PhysicalCount.product_id)
        .all()
    )
    loose_map = dict(
        db.query(PhysicalCount.product_id, func.coalesce(func.sum(PhysicalCount.quantity), 0))
        .filter(PhysicalCount.monthly_cycle_id == cycle.id, PhysicalCount.count_type == "LOOSE")
        .group_by(PhysicalCount.product_id)
        .all()
    )
    display_map: Dict[int, int] = {}
    for pid, qty in (
        db.query(PhysicalCount.product_id, PhysicalCount.quantity)
        .filter(PhysicalCount.monthly_cycle_id == cycle.id, PhysicalCount.count_type == "DISPLAY")
        .order_by(PhysicalCount.created_at.asc(), PhysicalCount.id.asc())
        .all()
    ):
        display_map[pid] = int(qty or 0)

    changed = False
    for it in items:
        pid = it.product_id
        prev_tuple = (
            it.arrivals_qty,
            getattr(it, "sea_arrivals_qty", 0),
            getattr(it, "air_arrivals_qty", 0),
            getattr(it, "internal_arrivals_qty", 0),
            it.transfers_qty,
            it.carton_count, it.loose_count, it.display_count,
            it.book_stock, it.physical_stock, it.variance,
        )
        new_sea = int(sea_map.get(pid, 0) or 0)
        new_air = int(air_map.get(pid, 0) or 0)
        new_internal = int(in_trf_map.get(pid, 0) or 0)
        it.sea_arrivals_qty = new_sea
        it.air_arrivals_qty = new_air
        it.internal_arrivals_qty = new_internal
        it.arrivals_qty = new_sea + new_air + new_internal
        it.transfers_qty = int(out_trf_map.get(pid, 0) or 0)

        if not getattr(it, "is_rectified", False):
            it.carton_count = int(carton_map.get(pid, 0) or 0)
            it.loose_count = int(loose_map.get(pid, 0) or 0)
            if pid in display_map:
                it.display_count = display_map[pid]

        _recalc_monthly_item(it, it.product)
        next_tuple = (
            it.arrivals_qty,
            it.sea_arrivals_qty,
            it.air_arrivals_qty,
            it.internal_arrivals_qty,
            it.transfers_qty,
            it.carton_count, it.loose_count, it.display_count,
            it.book_stock, it.physical_stock, it.variance,
        )
        if prev_tuple != next_tuple:
            changed = True

    if changed:
        db.commit()


@router.get("/status")
def get_inventory_cycles_status(
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and current_user.warehouse_id:
        warehouses = [w for w in warehouses if w.id == current_user.warehouse_id]

    warehouse_states = []
    for w in warehouses:
        active_cycle = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "ACTIVE"
        ).order_by(MonthlyInventoryCycle.started_at.desc()).first()

        last_completed = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "COMPLETED"
        ).order_by(MonthlyInventoryCycle.stopped_at.desc()).first()

        act_bounds = _cycle_date_bounds(active_cycle) if active_cycle else None
        last_bounds = _cycle_date_bounds(last_completed) if last_completed else None

        warehouse_states.append({
            "warehouse_id": w.id,
            "warehouse_code": w.code,
            "warehouse_name": w.name,
            "is_active": active_cycle is not None,
            "active_cycle": {
                "id": active_cycle.id,
                "cycle_code": active_cycle.cycle_code,
                "cycle_month": active_cycle.cycle_month,
                "period_start_date": str(act_bounds[0]),
                "period_end_date": str(act_bounds[1]),
                "started_at": str(active_cycle.started_at),
                "started_by": active_cycle.starter.full_name if active_cycle.starter else "Super Admin",
                "monthly_sales_uploaded": active_cycle.monthly_sales_uploaded,
                "monthly_sales_filename": active_cycle.monthly_sales_filename,
            } if active_cycle else None,
            "last_completed": {
                "id": last_completed.id,
                "cycle_code": last_completed.cycle_code,
                "cycle_month": last_completed.cycle_month,
                "period_start_date": str(last_bounds[0]),
                "period_end_date": str(last_bounds[1]),
                "stopped_at": str(last_completed.stopped_at) if last_completed.stopped_at else None,
            } if last_completed else None
        })

    recent_query = db.query(MonthlyInventoryCycle)
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and current_user.warehouse_id:
        recent_query = recent_query.filter(MonthlyInventoryCycle.warehouse_id == current_user.warehouse_id)
    all_cycles = recent_query.order_by(MonthlyInventoryCycle.cycle_month.desc(), MonthlyInventoryCycle.started_at.desc()).limit(120).all()
    history = []
    for c in all_cycles:
        p_start, p_end = _cycle_date_bounds(c)
        if start_date and p_end < start_date:
            continue
        if end_date and p_start > end_date:
            continue
        history.append({
            "id": c.id,
            "warehouse_id": c.warehouse_id,
            "warehouse_name": c.warehouse.name if c.warehouse else "",
            "cycle_code": c.cycle_code,
            "cycle_month": c.cycle_month,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
            "status": c.status,
            "started_at": str(c.started_at) if c.started_at else "",
            "stopped_at": str(c.stopped_at) if c.stopped_at else "",
            "monthly_sales_uploaded": c.monthly_sales_uploaded,
            "monthly_sales_filename": c.monthly_sales_filename or ""
        })

    return {
        "warehouses": warehouse_states,
        "any_active": any(ws["is_active"] for ws in warehouse_states),
        "history": history
    }


@router.post("/start")
def start_monthly_inventory(
    payload: StartCycleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin or HQ Admin can start or stop the Monthly Physical Inventory cycle."
        )

    target_month = (
        payload.cycle_month
        or (payload.period_end_date.strftime("%Y-%m") if payload.period_end_date else None)
        or (payload.period_start_date.strftime("%Y-%m") if payload.period_start_date else None)
        or date.today().strftime("%Y-%m")
    )
    if payload.warehouse_id:
        warehouses = db.query(Warehouse).filter(Warehouse.id == payload.warehouse_id, Warehouse.is_active == True).all()
    else:
        warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).all()

    if not warehouses:
        raise HTTPException(status_code=404, detail="No active warehouse found.")

    started_cycles = []
    products = (
        db.query(Product)
        .filter(Product.is_active == True)
        .order_by(func.lower(Product.name).asc(), Product.sku.asc())
        .all()
    )
    default_first_day, default_last_day = _month_date_bounds(target_month)
    first_day = payload.period_start_date or default_first_day
    last_day = payload.period_end_date or default_last_day
    if first_day > last_day:
        raise HTTPException(status_code=400, detail="Period start date cannot be after end date.")

    for w in warehouses:
        existing = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "ACTIVE"
        ).first()
        if existing:
            continue

        end_date_tag = last_day.strftime("%d%m%Y")
        seq = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.period_end_date == last_day
        ).count() + 1
        cycle_code = f"INV-{w.code}-{end_date_tag}-{seq:02d}"
        while db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.cycle_code == cycle_code).first():
            seq += 1
            cycle_code = f"INV-{w.code}-{end_date_tag}-{seq:02d}"

        cycle = MonthlyInventoryCycle(
            warehouse_id=w.id,
            cycle_month=target_month,
            period_start_date=first_day,
            period_end_date=last_day,
            cycle_code=cycle_code,
            status="ACTIVE",
            started_by=current_user.id,
            notes=payload.notes or ""
        )
        db.add(cycle)
        db.flush()

        # Chronologically latest completed cycle up to target_month for opening & display continuity
        prev_cycle = (
            db.query(MonthlyInventoryCycle)
            .filter(
                MonthlyInventoryCycle.warehouse_id == w.id,
                MonthlyInventoryCycle.status == "COMPLETED",
                MonthlyInventoryCycle.cycle_month <= target_month,
            )
            .order_by(
                func.coalesce(MonthlyInventoryCycle.period_end_date, first_day).desc(),
                MonthlyInventoryCycle.cycle_month.desc(),
                MonthlyInventoryCycle.stopped_at.desc(),
                MonthlyInventoryCycle.id.desc(),
            )
            .first()
        )

        # Or locked Go-Live opening stock if no prior completed cycle exists
        locked_opening_map = {}
        if not prev_cycle and getattr(w, "opening_stock_locked", False):
            locked_opening_map = {
                os_row.product_id: os_row
                for os_row in db.query(WarehouseOpeningStock).filter(
                    WarehouseOpeningStock.warehouse_id == w.id
                ).all()
            }

        # Or Daily Approx opening at start of month
        month_start_session = db.query(InventorySession).filter(
            InventorySession.warehouse_id == w.id,
            InventorySession.audit_date >= first_day
        ).order_by(InventorySession.audit_date.asc()).first()

        for p in products:
            opening = 0
            disp_open = 0
            if prev_cycle:
                prev_item = db.query(MonthlyInventoryItem).filter(
                    MonthlyInventoryItem.cycle_id == prev_cycle.id,
                    MonthlyInventoryItem.product_id == p.id
                ).first()
                if prev_item:
                    opening = prev_item.physical_stock
                    disp_open = prev_item.display_count
            elif p.id in locked_opening_map:
                os_row = locked_opening_map[p.id]
                opening = os_row.total_units
                disp_open = os_row.display_qty
            elif month_start_session:
                rec = db.query(DailyReconciliationRecord).filter(
                    DailyReconciliationRecord.session_id == month_start_session.id,
                    DailyReconciliationRecord.product_id == p.id
                ).first()
                if rec:
                    opening = rec.opening_stock
                    disp_open = rec.display_count

            item = MonthlyInventoryItem(
                cycle_id=cycle.id,
                product_id=p.id,
                opening_stock=opening,
                display_count=disp_open,
                book_stock=opening,
                physical_stock=disp_open,
                variance=disp_open - opening
            )
            db.add(item)

        db.flush()
        sync_monthly_cycle(db, cycle)
        started_cycles.append(cycle.cycle_code)

    if not started_cycles:
        raise HTTPException(status_code=400, detail="Monthly Physical Inventory is already active for the selected warehouse(s).")

    db.commit()

    return {
        "status": "success",
        "started_cycles": started_cycles,
        "message": f"Monthly Physical Inventory started: {', '.join(started_cycles)}"
    }


@router.post("/stop")
def stop_monthly_inventory(
    payload: StopCycleRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin or HQ Admin can stop/finalize the Monthly Physical Inventory cycle."
        )

    cycles_to_stop = []
    if payload.cycle_id:
        c = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.id == payload.cycle_id,
            MonthlyInventoryCycle.status == "ACTIVE"
        ).first()
        if c:
            cycles_to_stop.append(c)
    elif payload.warehouse_id:
        c = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == payload.warehouse_id,
            MonthlyInventoryCycle.status == "ACTIVE"
        ).first()
        if c:
            cycles_to_stop.append(c)
    elif payload.stop_all:
        cycles_to_stop = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.status == "ACTIVE").all()

    if not cycles_to_stop:
        raise HTTPException(status_code=404, detail="No active Monthly Physical Inventory cycle found to stop.")

    from app.api.v1.reconciliation import get_or_create_session
    stopped_codes = []
    today = date.today()

    for cycle in cycles_to_stop:
        sync_monthly_cycle(db, cycle)
        cycle.status = "COMPLETED"
        cycle.stopped_by = current_user.id
        cycle.stopped_at = datetime.now()
        if payload.notes:
            cycle.notes = payload.notes

        # Anchor physical true-up to min(today, cycle.period_end_date) so late stop preserves newer days
        _, p_end = _cycle_date_bounds(cycle)
        reset_date = min(today, p_end) if p_end else today
        daily_session = get_or_create_session(db, cycle.warehouse_id, reset_date)
        monthly_items = db.query(MonthlyInventoryItem).filter(MonthlyInventoryItem.cycle_id == cycle.id).all()
        monthly_map = {it.product_id: it for it in monthly_items}

        daily_records = db.query(DailyReconciliationRecord).filter(
            DailyReconciliationRecord.session_id == daily_session.id
        ).all()
        rec_by_prod = {rec.product_id: rec for rec in daily_records}
        for pid, m_item in monthly_map.items():
            rec = rec_by_prod.get(pid)
            if rec:
                rec.carton_count = m_item.carton_count
                rec.loose_count = m_item.loose_count
                rec.display_count = m_item.display_count
                rec.physical_stock = m_item.physical_stock
                rec.required_stock = m_item.book_stock
                rec.difference = m_item.variance
                rec.is_physical_reset = True
            else:
                db.add(
                    DailyReconciliationRecord(
                        session_id=daily_session.id,
                        product_id=pid,
                        opening_stock=m_item.opening_stock,
                        arrivals_qty=m_item.arrivals_qty,
                        transfers_qty=m_item.transfers_qty,
                        sales_qty=m_item.sales_qty,
                        carton_count=m_item.carton_count,
                        loose_count=m_item.loose_count,
                        display_count=m_item.display_count,
                        required_stock=m_item.book_stock,
                        physical_stock=m_item.physical_stock,
                        difference=m_item.variance,
                        is_physical_reset=True,
                        remarks="",
                    )
                )

        daily_session.status = "INVENTORY_DONE"
        daily_session.finalized_by = current_user.id
        daily_session.finalized_at = datetime.now()
        daily_session.audit_cycle_number = cycle.cycle_code
        db.flush()

        # Cascade physical closing baseline into any already-opened subsequent daily sessions
        _cascade_daily_openings(
            db,
            cycle.warehouse_id,
            reset_date,
            {pid: int(mi.physical_stock or 0) for pid, mi in monthly_map.items()},
        )

        stopped_codes.append(cycle.cycle_code)

    db.commit()
    return {
        "status": "success",
        "stopped_cycles": stopped_codes,
        "message": f"Monthly Physical Inventory stopped & Daily Book Stock baseline updated: {', '.join(stopped_codes)}"
    }


@router.get("/{cycle_id}/sheet")
def get_monthly_cycle_sheet(
    cycle_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    cycle = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.id == cycle_id).first()
    if not cycle:
        raise HTTPException(status_code=404, detail="Monthly inventory cycle not found.")

    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and cycle.warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Access denied for this warehouse cycle.")

    if cycle.status == "ACTIVE":
        sync_monthly_cycle(db, cycle)

    p_start, p_end = _cycle_date_bounds(cycle)
    as_of = p_end if cycle.status == "COMPLETED" else None
    fefo_map = calculate_warehouse_fefo_state(
        db, cycle.warehouse_id, as_of_date=as_of, include_depleted=False, include_undated=False
    )

    # Gather physical floor count expiries grouped by (product_id, count_type, expiry_date)
    count_rows = (
        db.query(PhysicalCount)
        .filter(PhysicalCount.monthly_cycle_id == cycle.id)
        .order_by(PhysicalCount.expiry_date.asc().nullslast(), PhysicalCount.id.asc())
        .all()
    )
    counted_carton_lots: Dict[int, Dict[str, int]] = {}
    counted_loose_lots: Dict[int, Dict[str, int]] = {}
    for pc in count_rows:
        exp_key = str(pc.expiry_date) if getattr(pc, "expiry_date", None) else ""
        if pc.count_type == "CARTON":
            bucket = counted_carton_lots.setdefault(pc.product_id, {})
            bucket[exp_key] = bucket.get(exp_key, 0) + int(pc.quantity or 0)
        elif pc.count_type == "LOOSE":
            bucket = counted_loose_lots.setdefault(pc.product_id, {})
            bucket[exp_key] = bucket.get(exp_key, 0) + int(pc.quantity or 0)

    # Pre-load rectification logs per item
    rect_logs_by_item: Dict[int, List[Dict[str, Any]]] = {}
    for lg in (
        db.query(MonthlyInventoryRectificationLog)
        .filter(MonthlyInventoryRectificationLog.cycle_id == cycle.id)
        .order_by(MonthlyInventoryRectificationLog.id.desc())
        .all()
    ):
        rect_logs_by_item.setdefault(lg.monthly_item_id, []).append({
            "id": lg.id,
            "actor_name": lg.actor.full_name if lg.actor else "Admin",
            "performed_at": str(lg.performed_at) if lg.performed_at else "",
            "reason": lg.reason or "",
            "previous_values": lg.previous_values,
            "new_values": lg.new_values,
        })

    items = (
        db.query(MonthlyInventoryItem)
        .join(Product, MonthlyInventoryItem.product_id == Product.id)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .order_by(func.lower(Product.name).asc(), Product.sku.asc())
        .all()
    )
    needs_arr_split = any(
        (it.arrivals_qty or 0) > 0
        and (getattr(it, "sea_arrivals_qty", 0) or 0) == 0
        and (getattr(it, "air_arrivals_qty", 0) or 0) == 0
        and (getattr(it, "internal_arrivals_qty", 0) or 0) == 0
        for it in items
    )
    legacy_sea, legacy_air, legacy_in = (
        get_separated_arrivals_maps(db, cycle.warehouse_id, p_start, p_end)
        if needs_arr_split
        else ({}, {}, {})
    )
    rows = []
    for it in items:
        pid = it.product.id
        pack = max(1, int(it.product.units_per_carton or 1))
        fefo_lots = fefo_map.get(pid, [])

        # Cartons expiry breakdown: Rectified -> Floor Counted -> FEFO fallback
        if getattr(it, "is_rectified", False) and getattr(it, "rectified_carton_lots", None) is not None:
            c_exp_lots = [
                {
                    "expiry_date": l.get("expiry_date") or None,
                    "cartons": int(l.get("cartons") or 0),
                    "units": int(l.get("cartons") or 0) * pack,
                    "source": "RECTIFIED",
                }
                for l in (it.rectified_carton_lots or [])
                if l.get("expiry_date") or int(l.get("cartons") or 0) > 0
            ]
        elif counted_carton_lots.get(pid):
            c_exp_lots = [
                {
                    "expiry_date": exp_k or None,
                    "cartons": qty,
                    "units": qty * pack,
                    "source": "COUNTED",
                }
                for exp_k, qty in sorted(counted_carton_lots[pid].items(), key=lambda x: x[0] or "9999-12-31")
                if exp_k or qty > 0
            ]
        else:
            c_exp_lots = [
                {
                    "expiry_date": l.get("expiry_date"),
                    "cartons": int(l.get("remaining_cartons") or 0),
                    "units": int(l.get("remaining_cartons") or 0) * pack,
                    "source": "FEFO",
                    "urgency": l.get("urgency"),
                }
                for l in fefo_lots
                if int(l.get("remaining_cartons") or 0) > 0
            ]

        # Loose expiry breakdown: Rectified -> Floor Counted -> FEFO fallback
        if getattr(it, "is_rectified", False) and getattr(it, "rectified_loose_lots", None) is not None:
            l_exp_lots = [
                {
                    "expiry_date": l.get("expiry_date") or None,
                    "loose": int(l.get("loose") or 0),
                    "source": "RECTIFIED",
                }
                for l in (it.rectified_loose_lots or [])
                if l.get("expiry_date") or int(l.get("loose") or 0) > 0
            ]
        elif counted_loose_lots.get(pid):
            l_exp_lots = [
                {
                    "expiry_date": exp_k or None,
                    "loose": qty,
                    "source": "COUNTED",
                }
                for exp_k, qty in sorted(counted_loose_lots[pid].items(), key=lambda x: x[0] or "9999-12-31")
                if exp_k or qty > 0
            ]
        else:
            l_exp_lots = [
                {
                    "expiry_date": l.get("expiry_date"),
                    "loose": int(l.get("loose_units") or 0),
                    "source": "FEFO",
                    "urgency": l.get("urgency"),
                }
                for l in fefo_lots
                if int(l.get("loose_units") or 0) > 0
            ]

        is_medicine = (it.product.product_type or "Medicines") != "Promotional Articles"
        missing_c_exp = bool(
            is_medicine
            and (it.carton_count or 0) > 0
            and (not c_exp_lots or any(not l.get("expiry_date") and int(l.get("cartons") or 0) > 0 for l in c_exp_lots))
        )
        missing_l_exp = bool(
            is_medicine
            and (it.loose_count or 0) > 0
            and (not l_exp_lots or any(not l.get("expiry_date") and int(l.get("loose") or 0) > 0 for l in l_exp_lots))
        )

        sea_v = getattr(it, "sea_arrivals_qty", 0) or 0
        air_v = getattr(it, "air_arrivals_qty", 0) or 0
        in_v = getattr(it, "internal_arrivals_qty", 0) or 0
        if (it.arrivals_qty or 0) > 0 and sea_v == 0 and air_v == 0 and in_v == 0:
            sea_v = int(legacy_sea.get(pid, 0) or 0)
            air_v = int(legacy_air.get(pid, 0) or 0)
            in_v = int(legacy_in.get(pid, 0) or 0)

        rows.append({
            "item_id": it.id,
            "product_id": pid,
            "sku": it.product.sku,
            "product_name": it.product.name,
            "product_type": it.product.product_type or "Medicines",
            "category": it.product.category,
            "units_per_carton": it.product.units_per_carton,
            "opening_stock": it.opening_stock,
            "arrivals_qty": it.arrivals_qty,
            "sea_arrivals_qty": sea_v,
            "air_arrivals_qty": air_v,
            "internal_arrivals_qty": in_v,
            "transfers_qty": it.transfers_qty,
            "sales_qty": it.sales_qty,
            "carton_count": it.carton_count,
            "loose_count": it.loose_count,
            "display_count": it.display_count,
            "book_stock": it.book_stock,
            "physical_stock": it.physical_stock,
            "variance": it.variance,
            "remarks": it.remarks or "",
            "expiry_lots": fefo_lots,
            "carton_expiry_lots": c_exp_lots,
            "loose_expiry_lots": l_exp_lots,
            "missing_carton_expiry": missing_c_exp,
            "missing_loose_expiry": missing_l_exp,
            "has_missing_expiry": missing_c_exp or missing_l_exp,
            "is_rectified": bool(getattr(it, "is_rectified", False)),
            "rectified_by_name": it.rectifier.full_name if getattr(it, "rectifier", None) else None,
            "rectified_at": str(it.rectified_at) if getattr(it, "rectified_at", None) else None,
            "rectified_reason": getattr(it, "rectified_reason", None) or "",
            "rectification_logs": rect_logs_by_item.get(it.id, []),
        })

    expiry_rules = get_counting_expiry_rules(db)
    return {
        "cycle": {
            "id": cycle.id,
            "warehouse_id": cycle.warehouse_id,
            "warehouse_name": cycle.warehouse.name if cycle.warehouse else "",
            "cycle_code": cycle.cycle_code,
            "cycle_month": cycle.cycle_month,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
            "status": cycle.status,
            "started_at": str(cycle.started_at),
            "stopped_at": str(cycle.stopped_at) if cycle.stopped_at else None,
            "monthly_sales_uploaded": cycle.monthly_sales_uploaded,
            "monthly_sales_filename": cycle.monthly_sales_filename,
        },
        "expiry_rules": expiry_rules,
        "missing_expiry_count": sum(1 for r in rows if r["has_missing_expiry"]),
        "items": rows
    }


@router.post("/preview-sales-excel")
async def preview_sales_excel(
    file: UploadFile = File(...),
    warehouse_id: Optional[int] = Form(None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    ext = (file.filename or "").lower().rsplit(".", 1)[-1]
    if ext not in ("xls", "xlsx"):
        raise HTTPException(
            status_code=400,
            detail="Only Excel files (.xls or .xlsx) are allowed for sales upload."
        )
    content = await file.read()
    wh_id = warehouse_id or current_user.warehouse_id
    try:
        preview = parse_sales_excel(content, file.filename, db, warehouse_id=wh_id)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to parse Excel file: {str(e)}")

    return preview


@router.post("/{cycle_id}/commit-sales-excel")
def commit_monthly_sales_excel(
    cycle_id: int,
    payload: CommitSalesUploadRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"]:
        raise HTTPException(status_code=403, detail="Only Supervisor or Super Admin can upload monthly sales.")

    cycle = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.id == cycle_id).first()
    if not cycle:
        raise HTTPException(status_code=404, detail="Monthly inventory cycle not found.")
    if cycle.status == "COMPLETED":
        raise HTTPException(status_code=400, detail="Cannot upload sales to a completed monthly inventory cycle.")
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and cycle.warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Cannot upload sales for another warehouse.")

    items = (
        db.query(MonthlyInventoryItem)
        .options(joinedload(MonthlyInventoryItem.product))
        .join(Product, MonthlyInventoryItem.product_id == Product.id)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .order_by(func.lower(Product.name).asc(), Product.sku.asc())
        .all()
    )
    previous_sales_snapshot = {
        str(it.product_id): int(it.sales_qty or 0)
        for it in items
    }

    sales_by_product, matched, unmatched, total_units, total_amount, created_alias_ids = process_sales_upload_rows(
        db, cycle.warehouse_id, payload.rows
    )

    # Full Replace across all items so mistaken SKUs omitted from corrected file reset cleanly to 0
    for it in items:
        it.sales_qty = int(sales_by_product.get(it.product_id, 0) or 0)
        _recalc_monthly_item(it, it.product)

    prior_active_logs = db.query(SalesUploadLog).filter(
        SalesUploadLog.warehouse_id == cycle.warehouse_id,
        SalesUploadLog.upload_type == "MONTHLY",
        SalesUploadLog.cycle_id == cycle.id,
        SalesUploadLog.status == "ACTIVE",
    ).all()
    for plog in prior_active_logs:
        plog.status = "SUPERSEDED"

    cycle.monthly_sales_uploaded = True
    cycle.monthly_sales_filename = payload.filename

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    db.add(SalesUploadLog(
        upload_type="MONTHLY",
        warehouse_id=cycle.warehouse_id,
        cycle_id=cycle.id,
        filename=payload.filename,
        request_id=req_id,
        uploaded_by=current_user.id,
        total_rows=len(payload.rows),
        matched_rows=matched,
        unmatched_rows=unmatched,
        total_units_sold=total_units,
        total_sales_amount=total_amount,
        status="ACTIVE",
        previous_sales_snapshot=json.dumps(previous_sales_snapshot),
        created_alias_ids=json.dumps(created_alias_ids),
    ))
    db.commit()

    return {
        "status": "success",
        "matched_rows": matched,
        "unmatched_rows": unmatched,
        "total_units_sold": total_units,
        "superseded_count": len(prior_active_logs),
        "created_aliases_count": len(created_alias_ids),
        "message": f"Monthly sales Excel applied ({total_units:,} units across {matched} products)."
    }


@router.post("/{cycle_id}/revert-sales-upload")
def revert_monthly_sales_upload(
    cycle_id: int,
    payload: RevertMonthlySalesRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"]:
        raise HTTPException(status_code=403, detail="Only Supervisor, HQ Admin, or Super Admin can revert monthly sales.")

    reason = (payload.reason or "").strip()
    if len(reason) < 3:
        raise HTTPException(status_code=400, detail="Please provide a clear reversal reason (minimum 3 characters).")

    cycle = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.id == cycle_id).first()
    if not cycle:
        raise HTTPException(status_code=404, detail="Monthly inventory cycle not found.")
    if cycle.status == "COMPLETED":
        raise HTTPException(status_code=400, detail="Cannot revert sales on a completed monthly inventory cycle.")
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and cycle.warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Cannot revert sales for another warehouse.")

    q = db.query(SalesUploadLog).filter(
        SalesUploadLog.warehouse_id == cycle.warehouse_id,
        SalesUploadLog.upload_type == "MONTHLY",
        SalesUploadLog.cycle_id == cycle.id,
        SalesUploadLog.status == "ACTIVE",
    )
    if payload.upload_id is not None:
        q = q.filter(SalesUploadLog.id == payload.upload_id)
    target_log = q.order_by(SalesUploadLog.id.desc()).first()
    if not target_log:
        raise HTTPException(status_code=404, detail="No active monthly sales upload found to revert.")

    snapshot: Dict[str, Any] = {}
    if target_log.previous_sales_snapshot:
        try:
            snapshot = json.loads(target_log.previous_sales_snapshot) or {}
        except Exception:
            snapshot = {}

    items = (
        db.query(MonthlyInventoryItem)
        .options(joinedload(MonthlyInventoryItem.product))
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .all()
    )
    for it in items:
        it.sales_qty = max(0, int(snapshot.get(str(it.product_id), 0) or 0))
        _recalc_monthly_item(it, it.product)

    removed_aliases = cleanup_created_aliases(db, cycle.warehouse_id, target_log.created_alias_ids)

    target_log.status = "REVERSED"
    target_log.reversed_by = current_user.id
    target_log.reversed_at = func.now()
    target_log.reversal_reason = reason[:500]

    prior_superseded = None
    if target_log.previous_sales_snapshot is not None:
        prior_superseded = (
            db.query(SalesUploadLog)
            .filter(
                SalesUploadLog.warehouse_id == cycle.warehouse_id,
                SalesUploadLog.upload_type == "MONTHLY",
                SalesUploadLog.cycle_id == cycle.id,
                SalesUploadLog.status == "SUPERSEDED",
                SalesUploadLog.id < target_log.id,
            )
            .order_by(SalesUploadLog.id.desc())
            .first()
        )
    if prior_superseded:
        prior_superseded.status = "ACTIVE"
        cycle.monthly_sales_uploaded = True
        cycle.monthly_sales_filename = prior_superseded.filename
    else:
        if target_log.previous_sales_snapshot is None:
            legacy_dupes = (
                db.query(SalesUploadLog)
                .filter(
                    SalesUploadLog.warehouse_id == cycle.warehouse_id,
                    SalesUploadLog.upload_type == "MONTHLY",
                    SalesUploadLog.cycle_id == cycle.id,
                    SalesUploadLog.status == "ACTIVE",
                    SalesUploadLog.id != target_log.id,
                )
                .all()
            )
            for ld in legacy_dupes:
                ld.status = "SUPERSEDED"
        cycle.monthly_sales_uploaded = False
        cycle.monthly_sales_filename = None

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    db.add(ApiLog(
        request_id=req_id,
        message=f"Reverted Monthly Sales Upload '{target_log.filename}' ({cycle.cycle_code}): {reason}"[:255],
        user_id=current_user.id,
        username=current_user.username,
        warehouse_id=cycle.warehouse_id,
        level="WARN",
        module_name="MONTHLY_INVENTORY",
        method_name="revert_monthly_sales_upload",
        activity_title="Monthly Sales Upload Reverted",
        status_code=200,
        payload={
            "cycle_id": cycle.id,
            "cycle_code": cycle.cycle_code,
            "upload_id": target_log.id,
            "filename": target_log.filename,
            "reason": reason,
            "removed_aliases": removed_aliases,
        },
    ))
    db.commit()

    return {
        "status": "success",
        "reverted_upload_id": target_log.id,
        "monthly_sales_uploaded": bool(cycle.monthly_sales_uploaded),
        "monthly_sales_filename": cycle.monthly_sales_filename,
        "removed_aliases": removed_aliases,
        "message": f"Reverted monthly sales upload '{target_log.filename}'.",
    }


@router.post("/{cycle_id}/items/{item_id}/rectify")
def rectify_monthly_inventory_item(
    cycle_id: int,
    item_id: int,
    payload: MonthlyItemRectifyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Rectifies Cartons, Loose, Display, and lot-wise Expiries for a monthly inventory item.
    RBAC:
      - ACTIVE cycle: SUPER_ADMIN, HQ_ADMIN, SUPERVISOR (own warehouse only)
      - COMPLETED cycle: SUPER_ADMIN ONLY
    """
    role_code = current_user.role.code if current_user.role else ""
    cycle = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.id == cycle_id).first()
    if not cycle:
        raise HTTPException(status_code=404, detail="Monthly inventory cycle not found.")

    if cycle.status == "COMPLETED":
        if role_code != "SUPER_ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Super Admin can rectify a COMPLETED monthly inventory cycle."
            )
    else:
        if role_code not in ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Super Admin, HQ Admin, or Warehouse Supervisor can rectify active monthly counts."
            )
        if role_code == "SUPERVISOR" and current_user.warehouse_id != cycle.warehouse_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Supervisors may only rectify monthly counts for their assigned warehouse."
            )

    item = db.query(MonthlyInventoryItem).filter(
        MonthlyInventoryItem.id == item_id,
        MonthlyInventoryItem.cycle_id == cycle.id
    ).first()
    if not item:
        raise HTTPException(status_code=404, detail="Monthly inventory item not found.")

    prev_snapshot = {
        "carton_count": item.carton_count,
        "loose_count": item.loose_count,
        "display_count": item.display_count,
        "physical_stock": item.physical_stock,
        "variance": item.variance,
        "carton_lots": getattr(item, "rectified_carton_lots", None) or [],
        "loose_lots": getattr(item, "rectified_loose_lots", None) or [],
    }

    # Normalize lot lists if supplied
    c_lots_clean = None
    if payload.carton_lots is not None:
        c_lots_clean = [
            {
                "expiry_date": str(lt.expiry_date) if lt.expiry_date else None,
                "cartons": max(0, int(lt.cartons or 0)),
            }
            for lt in payload.carton_lots
            if (lt.expiry_date is not None or int(lt.cartons or 0) > 0)
        ]

    l_lots_clean = None
    if payload.loose_lots is not None:
        l_lots_clean = [
            {
                "expiry_date": str(lt.expiry_date) if lt.expiry_date else None,
                "loose": max(0, int(lt.loose or 0)),
            }
            for lt in payload.loose_lots
            if (lt.expiry_date is not None or int(lt.loose or 0) > 0)
        ]

    if payload.carton_count is not None:
        item.carton_count = max(0, int(payload.carton_count))
    elif c_lots_clean is not None and len(c_lots_clean) > 0:
        item.carton_count = sum(lt["cartons"] for lt in c_lots_clean)

    if payload.loose_count is not None:
        item.loose_count = max(0, int(payload.loose_count))
    elif l_lots_clean is not None and len(l_lots_clean) > 0:
        item.loose_count = sum(lt["loose"] for lt in l_lots_clean)

    is_medicine = (item.product.product_type or "Medicines") != "Promotional Articles"
    expiry_rules = get_counting_expiry_rules(db)
    req_c_exp = expiry_rules.get("mandatory_expiry_carton", True)
    req_l_exp = expiry_rules.get("mandatory_expiry_loose", True)
    if is_medicine:
        if c_lots_clean is not None and req_c_exp:
            if any(lt["cartons"] > 0 and not lt["expiry_date"] for lt in c_lots_clean):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Expiry date is mandatory for all carton lots on medicines.",
                )
            if item.carton_count > 0 and sum(lt["cartons"] for lt in c_lots_clean if lt["expiry_date"]) <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Expiry date is mandatory when rectifying cartons for medicines.",
                )
        elif req_c_exp and item.carton_count > 0 and not getattr(item, "rectified_carton_lots", None):
            has_pc_carton_exp = (
                db.query(PhysicalCount)
                .filter(
                    PhysicalCount.monthly_cycle_id == cycle.id,
                    PhysicalCount.product_id == item.product_id,
                    PhysicalCount.count_type == "CARTON",
                    PhysicalCount.expiry_date.isnot(None),
                )
                .first()
            )
            if not has_pc_carton_exp:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Expiry date is mandatory when rectifying cartons for medicines.",
                )

        if l_lots_clean is not None and req_l_exp:
            if any(lt["loose"] > 0 and not lt["expiry_date"] for lt in l_lots_clean):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Expiry date is mandatory for all loose lots on medicines.",
                )
            if item.loose_count > 0 and sum(lt["loose"] for lt in l_lots_clean if lt["expiry_date"]) <= 0:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Expiry date is mandatory when rectifying loose units for medicines.",
                )

    if payload.display_count is not None:
        item.display_count = max(0, int(payload.display_count))

    if c_lots_clean is not None:
        item.rectified_carton_lots = c_lots_clean
    if l_lots_clean is not None:
        item.rectified_loose_lots = l_lots_clean

    _recalc_monthly_item(item, item.product)

    clean_reason = (payload.reason or "").strip()[:255] or "Inventory Rectification"
    item.is_rectified = True
    item.rectified_by = current_user.id
    item.rectified_at = func.now()
    item.rectified_reason = clean_reason

    new_snapshot = {
        "carton_count": item.carton_count,
        "loose_count": item.loose_count,
        "display_count": item.display_count,
        "physical_stock": item.physical_stock,
        "variance": item.variance,
        "carton_lots": item.rectified_carton_lots or [],
        "loose_lots": item.rectified_loose_lots or [],
    }

    db.add(MonthlyInventoryRectificationLog(
        cycle_id=cycle.id,
        monthly_item_id=item.id,
        product_id=item.product_id,
        performed_by=current_user.id,
        reason=clean_reason,
        previous_values=prev_snapshot,
        new_values=new_snapshot,
    ))

    # If cycle was COMPLETED and finalized a Daily session, keep that reset record and open subsequent days aligned
    if cycle.status == "COMPLETED":
        reset_sessions = db.query(InventorySession).filter(
            InventorySession.warehouse_id == cycle.warehouse_id,
            InventorySession.audit_cycle_number == cycle.cycle_code,
        ).all()
        for rs in reset_sessions:
            rec = db.query(DailyReconciliationRecord).filter(
                DailyReconciliationRecord.session_id == rs.id,
                DailyReconciliationRecord.product_id == item.product_id,
            ).first()
            if rec:
                rec.carton_count = item.carton_count
                rec.loose_count = item.loose_count
                rec.display_count = item.display_count
                rec.physical_stock = item.physical_stock
                rec.difference = item.physical_stock - rec.required_stock

            _cascade_daily_openings(
                db,
                cycle.warehouse_id,
                rs.audit_date,
                {item.product_id: int(item.physical_stock or 0)},
            )

    db.commit()
    db.refresh(item)
    return {
        "status": "success",
        "item_id": item.id,
        "rectified_by_name": current_user.full_name,
        "physical_stock": item.physical_stock,
        "variance": item.variance,
        "message": f"Rectified {item.product.name} ({cycle.cycle_code}) — Rectified by {current_user.full_name}",
    }


@router.put("/{cycle_id}/items/{item_id}/remarks")
def update_monthly_item_remarks(
    cycle_id: int,
    item_id: int,
    payload: MonthlyItemRemarksRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    """
    Saves product-level remarks directly on a Monthly Inventory item so managers can
    document variance reasons (also surfaced on Alerts -> Product Differences and Excel exports).
    """
    role_code = current_user.role.code if current_user.role else ""
    cycle = db.query(MonthlyInventoryCycle).filter(MonthlyInventoryCycle.id == cycle_id).first()
    if not cycle:
        raise HTTPException(status_code=404, detail="Monthly inventory cycle not found.")

    if cycle.status == "COMPLETED":
        if role_code != "SUPER_ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Super Admin can update remarks on a COMPLETED monthly inventory cycle."
            )
    else:
        if role_code not in ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Super Admin, HQ Admin, or Warehouse Supervisor can update monthly remarks."
            )
        if role_code == "SUPERVISOR" and current_user.warehouse_id != cycle.warehouse_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Supervisors may only edit remarks for their assigned warehouse."
            )

    item = (
        db.query(MonthlyInventoryItem)
        .options(joinedload(MonthlyInventoryItem.product))
        .filter(MonthlyInventoryItem.id == item_id, MonthlyInventoryItem.cycle_id == cycle.id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="Monthly inventory item not found.")

    clean_remarks = (payload.remarks or "").strip()[:500]
    item.remarks = clean_remarks or None

    if cycle.status == "COMPLETED":
        reset_sessions = db.query(InventorySession).filter(
            InventorySession.warehouse_id == cycle.warehouse_id,
            InventorySession.audit_cycle_number == cycle.cycle_code,
        ).all()
        for rs in reset_sessions:
            rec = db.query(DailyReconciliationRecord).filter(
                DailyReconciliationRecord.session_id == rs.id,
                DailyReconciliationRecord.product_id == item.product_id,
            ).first()
            if rec:
                rec.remarks = item.remarks

    db.commit()
    return {
        "status": "success",
        "item_id": item.id,
        "remarks": item.remarks or "",
    }
