import json
from datetime import date, timedelta
from typing import Dict, List, Optional, Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from starlette.requests import Request
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, InventorySession, DailyReconciliationRecord, Product, ProductCodeAlias,
    PhysicalCount, ShipmentArrival, ShipmentArrivalItem, Transfer, TransferItem, Warehouse,
    SalesUploadLog, WarehouseOpeningStock, DashboardTile, TileRolePermission, ApiLog
)
from app.schemas.dto import SalesUpdateRequest, RemarksUpdateRequest
from app.api.v1.inventory_cycles import (
    CommitSalesUploadRequest,
    process_sales_upload_rows,
    cleanup_created_aliases,
)


class RevertSalesUploadRequest(BaseModel):
    upload_id: Optional[int] = None
    warehouse_id: Optional[int] = None
    target_date: Optional[date] = None
    reason: str


class UnlockSessionRequest(BaseModel):
    warehouse_id: int
    target_date: date
    reason: str
from app.services.fefo_service import (
    calculate_warehouse_fefo_state,
    get_national_fefo_lots_by_product,
    get_separated_arrivals_maps,
)

router = APIRouter(prefix="/reconciliation", tags=["Daily Book Stock"])


def _has_cross_wh_demand_permission(db: Session, current_user: User) -> bool:
    """Checks DAILY_BOOK_CROSS_WH_DEMAND tile permission (Super Admin & HQ Admin always allowed)."""
    role_code = current_user.role.code if current_user.role else ""
    if role_code in ("SUPER_ADMIN", "HQ_ADMIN"):
        return True
    tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "DAILY_BOOK_CROSS_WH_DEMAND").first()
    if not tile:
        return False
    return (
        db.query(TileRolePermission)
        .filter(
            TileRolePermission.tile_id == tile.id,
            TileRolePermission.role_id == current_user.role_id,
        )
        .first()
        is not None
    )


def _compute_warehouse_demand_metrics(
    db: Session,
    warehouse_id: int,
    target_date: date,
    window_days: int = 30,
) -> Dict[str, Any]:
    """Computes trailing 30-day average daily sales velocity from uploaded DAILY sales sheets."""
    start_window = target_date - timedelta(days=max(1, window_days) - 1)
    uploaded_dates = sorted({
        d[0]
        for d in db.query(SalesUploadLog.target_date)
        .filter(
            SalesUploadLog.warehouse_id == warehouse_id,
            SalesUploadLog.upload_type == "DAILY",
            SalesUploadLog.status == "ACTIVE",
            SalesUploadLog.target_date.isnot(None),
            SalesUploadLog.target_date >= start_window,
            SalesUploadLog.target_date <= target_date,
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
                InventorySession.warehouse_id == warehouse_id,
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
    return {
        "sales_days_count": sales_days_count,
        "period_sales_by_prod": period_sales_by_prod,
    }


def _compute_rebalance_hint(branch_entries: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    Identifies clear cross-warehouse stock vs demand imbalances so managers can
    move inventory from slow/surplus warehouses to high-demand warehouses.
    """
    if not branch_entries or len(branch_entries) < 2:
        return None

    def _demand_score(b: Dict[str, Any]) -> float:
        return float(b.get("avg_daily_sales") or 0.0) or float(b.get("sales_qty") or 0)

    demanding = [b for b in branch_entries if _demand_score(b) > 0]
    if not demanding:
        return None

    # Prioritize highest demand receiver with tightest runway (or zero stock)
    target = sorted(
        demanding,
        key=lambda b: (
            b["days_remaining"] if b.get("days_remaining") is not None else (0.0 if int(b.get("required_stock") or 0) <= 0 else 999999.0),
            -_demand_score(b),
        ),
    )[0]

    target_runway = target.get("days_remaining")
    target_need = (int(target.get("required_stock") or 0) <= 0) or (target_runway is not None and target_runway <= 15.0)

    def _est_runway(b: Dict[str, Any]) -> Optional[float]:
        if b.get("days_remaining") is not None:
            return float(b["days_remaining"])
        d_sc = _demand_score(b)
        if d_sc > 0:
            return round(max(0, int(b.get("required_stock") or 0)) / d_sc, 1)
        return None

    # Candidate sources with available positive stock and lower/zero demand or ample runway
    sources = [
        b
        for b in branch_entries
        if b["warehouse_id"] != target["warehouse_id"]
        and int(b.get("required_stock") or 0) > 0
        and (
            _demand_score(b) == 0
            or (_est_runway(b) is not None and _est_runway(b) >= 25.0)
        )
    ]
    if not sources:
        return {
            "action": "HIGH_DEMAND",
            "top_demand_warehouse_id": target["warehouse_id"],
            "top_demand_warehouse_code": target["warehouse_code"],
            "top_demand_warehouse_name": target["warehouse_name"],
            "top_avg_daily_sales": target.get("avg_daily_sales", 0.0),
            "top_days_remaining": target_runway,
            "to_warehouse_id": target["warehouse_id"],
            "to_warehouse_code": target["warehouse_code"],
            "to_warehouse_name": target["warehouse_name"],
            "to_avg_daily_sales": target.get("avg_daily_sales", 0.0),
            "to_days_remaining": target_runway,
        }

    source = sorted(
        sources,
        key=lambda b: (
            0 if _demand_score(b) == 0 else 1,
            -int(b.get("required_stock") or 0),
        ),
    )[0]

    return {
        "action": "REBALANCE" if target_need else "MONITOR_DEMAND",
        "from_warehouse_id": source["warehouse_id"],
        "from_warehouse_code": source["warehouse_code"],
        "from_warehouse_name": source["warehouse_name"],
        "from_stock": int(source.get("required_stock") or 0),
        "from_avg_daily_sales": source.get("avg_daily_sales", 0.0),
        "to_warehouse_id": target["warehouse_id"],
        "to_warehouse_code": target["warehouse_code"],
        "to_warehouse_name": target["warehouse_name"],
        "to_stock": int(target.get("required_stock") or 0),
        "to_avg_daily_sales": target.get("avg_daily_sales", 0.0),
        "to_days_remaining": target_runway,
    }


def _get_day_movements_by_product(
    db: Session, warehouse_id: int, target_date: date
) -> Dict[int, List[Dict[str, Any]]]:
    """Collects verified Arrival & Transfer reference lines affecting each SKU on target_date."""
    moves: Dict[int, List[Dict[str, Any]]] = {}

    arr_rows = (
        db.query(ShipmentArrivalItem, ShipmentArrival)
        .join(ShipmentArrival, ShipmentArrivalItem.arrival_id == ShipmentArrival.id)
        .filter(
            ShipmentArrival.warehouse_id == warehouse_id,
            ShipmentArrival.status == "VERIFIED",
            ShipmentArrival.is_deleted == False,
            ShipmentArrival.received_date == target_date,
            ShipmentArrivalItem.units_received > 0,
        )
        .all()
    )
    for item_obj, arr in arr_rows:
        atype = (arr.arrival_type or "").upper()
        channel = "AIR" if atype == "AIR_FREIGHT" else ("INTERNAL" if atype == "LOCAL_SUPPLIER" else "SEA")
        moves.setdefault(item_obj.product_id, []).append({
            "kind": f"ARRIVAL_{channel}",
            "ref": arr.shipment_number or f"ARR-{arr.id}",
            "doc": arr.container_number or arr.tracking_bl_number or "",
            "batch": item_obj.batch_number or "",
            "expiry_date": str(item_obj.expiry_date) if item_obj.expiry_date else None,
            "units": int(item_obj.units_received or 0),
            "direction": "IN",
        })

    in_trf_rows = (
        db.query(TransferItem, Transfer)
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.to_warehouse_id == warehouse_id,
            Transfer.status == "APPROVED",
            TransferItem.product_id.isnot(None),
            func.coalesce(Transfer.transfer_date, func.date(Transfer.approved_at)) == target_date,
        )
        .all()
    )
    for it, trf in in_trf_rows:
        qty = int(it.received_qty or it.dispatched_qty or 0)
        if qty > 0:
            moves.setdefault(it.product_id, []).append({
                "kind": "TRANSFER_IN",
                "ref": trf.transfer_number,
                "doc": trf.from_warehouse.code if trf.from_warehouse else "",
                "wh_name": trf.from_warehouse.name if trf.from_warehouse else "",
                "batch": it.batch_number or "",
                "expiry_date": str(it.expiry_date) if it.expiry_date else None,
                "units": qty,
                "direction": "IN",
            })

    out_trf_rows = (
        db.query(TransferItem, Transfer)
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.from_warehouse_id == warehouse_id,
            TransferItem.product_id.isnot(None),
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) == target_date,
        )
        .all()
    )
    for it, trf in out_trf_rows:
        qty = int(it.dispatched_qty or 0)
        if qty > 0:
            moves.setdefault(it.product_id, []).append({
                "kind": "TRANSFER_OUT",
                "ref": trf.transfer_number,
                "doc": trf.to_warehouse.code if trf.to_warehouse else "",
                "wh_name": trf.to_warehouse.name if trf.to_warehouse else "",
                "batch": it.batch_number or "",
                "expiry_date": str(it.expiry_date) if it.expiry_date else None,
                "units": qty,
                "direction": "OUT",
            })

    return moves


def _require_history_permission(db: Session, current_user: User):
    """Checks DAILY_BOOK_HISTORY tile permission (Super Admin always allowed)."""
    if current_user.role.code == "SUPER_ADMIN":
        return
    tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "DAILY_BOOK_HISTORY").first()
    if not tile:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Historical Daily Book Stock view requires Super Admin permission.",
        )
    has_perm = db.query(TileRolePermission).filter(
        TileRolePermission.tile_id == tile.id,
        TileRolePermission.role_id == current_user.role_id,
    ).first()
    if not has_perm:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Your role is not permitted to view Historical Daily Book Stock sheets.",
        )


def _serialize_sales_upload_log(log: Optional[SalesUploadLog]) -> Optional[Dict]:
    if not log:
        return None
    return {
        "id": log.id,
        "upload_type": log.upload_type,
        "cycle_id": log.cycle_id,
        "status": getattr(log, "status", None) or "ACTIVE",
        "filename": log.filename,
        "target_date": str(log.target_date) if log.target_date else None,
        "total_rows": int(log.total_rows or 0),
        "matched_rows": int(log.matched_rows or 0),
        "unmatched_rows": int(log.unmatched_rows or 0),
        "total_units_sold": int(log.total_units_sold or 0),
        "total_sales_amount": float(log.total_sales_amount or 0),
        "uploaded_by": log.uploader.full_name if getattr(log, "uploader", None) else "Staff",
        "created_at": log.created_at.strftime("%Y-%m-%d %H:%M") if log.created_at else "",
        "reversed_by": log.reverser.full_name if getattr(log, "reverser", None) else None,
        "reversed_at": log.reversed_at.strftime("%Y-%m-%d %H:%M") if getattr(log, "reversed_at", None) else None,
        "reversal_reason": getattr(log, "reversal_reason", None),
    }

def get_or_create_session(db: Session, warehouse_id: int, target_date: date) -> InventorySession:
    session = db.query(InventorySession).filter(
        InventorySession.warehouse_id == warehouse_id,
        InventorySession.audit_date == target_date
    ).order_by(InventorySession.id.asc()).first()

    if not session:
        session = InventorySession(
            warehouse_id=warehouse_id,
            audit_date=target_date,
            status="UNDER_PROCESS"
        )
        db.add(session)
        db.flush()

        # Seed all active products into this session in deterministic A-Z order
        products = (
            db.query(Product)
            .filter(Product.is_active == True)
            .order_by(func.lower(Product.name).asc(), Product.sku.asc())
            .all()
        )
        
        # Check previous day closing stock for continuity
        prev_session = db.query(InventorySession).filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date < target_date
        ).order_by(InventorySession.audit_date.desc()).first()

        prev_records_map: Dict[int, DailyReconciliationRecord] = {}
        if prev_session:
            prev_records_map = {
                pr.product_id: pr
                for pr in db.query(DailyReconciliationRecord).filter(
                    DailyReconciliationRecord.session_id == prev_session.id
                ).all()
            }

        wh_obj = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first()
        locked_opening_map = {}
        if wh_obj and getattr(wh_obj, "opening_stock_locked", False) and (
            not wh_obj.opening_stock_date or target_date >= wh_obj.opening_stock_date
        ):
            locked_opening_map = {
                os_row.product_id: os_row
                for os_row in db.query(WarehouseOpeningStock).filter(
                    WarehouseOpeningStock.warehouse_id == warehouse_id
                ).all()
            }

        for p in products:
            prev_record = prev_records_map.get(p.id)

            if prev_record:
                has_physical_counts = bool(
                    prev_record.physical_stock > 0
                    or prev_record.carton_count > 0
                    or prev_record.loose_count > 0
                )
                use_physical = bool(
                    prev_record.is_physical_reset
                    or (prev_session and prev_session.status == "INVENTORY_DONE" and has_physical_counts)
                )
                opening = prev_record.physical_stock if use_physical else prev_record.required_stock
                display_open = prev_record.display_count
            elif p.id in locked_opening_map:
                os_row = locked_opening_map[p.id]
                opening = os_row.total_units
                display_open = os_row.display_qty
            else:
                opening = 0
                display_open = 0

            record = DailyReconciliationRecord(
                session_id=session.id,
                product_id=p.id,
                opening_stock=opening,
                arrivals_qty=0,
                sea_arrivals_qty=0,
                air_arrivals_qty=0,
                internal_arrivals_qty=0,
                transfers_qty=0,
                sales_qty=0,
                carton_count=0,
                loose_count=0,
                display_count=display_open,
                required_stock=opening,
                physical_stock=display_open,
                difference=display_open - opening,
                remarks=""
            )
            db.add(record)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            existing = db.query(InventorySession).filter(
                InventorySession.warehouse_id == warehouse_id,
                InventorySession.audit_date == target_date
            ).first()
            if existing:
                return existing
            raise

    return session

def recalculate_record(record: DailyReconciliationRecord, product: Product):
    record.required_stock = record.opening_stock + record.arrivals_qty - record.transfers_qty - record.sales_qty
    record.physical_stock = (record.carton_count * product.units_per_carton) + record.loose_count + record.display_count
    record.difference = record.physical_stock - record.required_stock

def sync_session_calculations(db: Session, session: InventorySession):
    """Safely updates record columns from active counts, arrivals, and transfers in bulk queries."""
    if session.status == "INVENTORY_DONE":
        # Finalized records are immutable and must not be overwritten
        return

    records = (
        db.query(DailyReconciliationRecord)
        .options(joinedload(DailyReconciliationRecord.product))
        .filter(DailyReconciliationRecord.session_id == session.id)
        .all()
    )
    if not records:
        return

    wh_id = session.warehouse_id
    target_date = session.audit_date

    # Bulk physical counts for this session
    carton_map = dict(
        db.query(PhysicalCount.product_id, func.coalesce(func.sum(PhysicalCount.quantity), 0))
        .filter(PhysicalCount.session_id == session.id, PhysicalCount.count_type == "CARTON")
        .group_by(PhysicalCount.product_id)
        .all()
    )
    loose_map = dict(
        db.query(PhysicalCount.product_id, func.coalesce(func.sum(PhysicalCount.quantity), 0))
        .filter(PhysicalCount.session_id == session.id, PhysicalCount.count_type == "LOOSE")
        .group_by(PhysicalCount.product_id)
        .all()
    )
    display_map: Dict[int, int] = {}
    for pid, qty in (
        db.query(PhysicalCount.product_id, PhysicalCount.quantity)
        .filter(PhysicalCount.session_id == session.id, PhysicalCount.count_type == "DISPLAY")
        .order_by(PhysicalCount.created_at.asc(), PhysicalCount.id.asc())
        .all()
    ):
        display_map[pid] = int(qty or 0)

    # Bulk verified inward arrivals separated by Sea / Air / Internal Transfer
    sea_map, air_map, in_trf_map = get_separated_arrivals_maps(db, wh_id, target_date)

    # Bulk outward transfers
    out_trf_map = dict(
        db.query(TransferItem.product_id, func.coalesce(func.sum(TransferItem.dispatched_qty), 0))
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.from_warehouse_id == wh_id,
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) == target_date,
            TransferItem.product_id.isnot(None),
        )
        .group_by(TransferItem.product_id)
        .all()
    )

    changed = False
    for r in records:
        pid = r.product_id
        new_carton = int(carton_map.get(pid, 0) or 0)
        new_loose = int(loose_map.get(pid, 0) or 0)
        new_display = int(display_map[pid]) if pid in display_map else r.display_count
        new_sea = int(sea_map.get(pid, 0) or 0)
        new_air = int(air_map.get(pid, 0) or 0)
        new_internal = int(in_trf_map.get(pid, 0) or 0)
        new_arr = new_sea + new_air + new_internal
        new_trf = int(out_trf_map.get(pid, 0) or 0)

        prev_tuple = (
            r.carton_count, r.loose_count, r.display_count,
            r.arrivals_qty, getattr(r, "sea_arrivals_qty", 0), getattr(r, "air_arrivals_qty", 0),
            getattr(r, "internal_arrivals_qty", 0), r.transfers_qty,
            r.required_stock, r.physical_stock, r.difference,
        )
        r.carton_count = new_carton
        r.loose_count = new_loose
        r.display_count = new_display
        r.sea_arrivals_qty = new_sea
        r.air_arrivals_qty = new_air
        r.internal_arrivals_qty = new_internal
        r.arrivals_qty = new_arr
        r.transfers_qty = new_trf
        recalculate_record(r, r.product)
        next_tuple = (
            r.carton_count, r.loose_count, r.display_count,
            r.arrivals_qty, r.sea_arrivals_qty, r.air_arrivals_qty,
            r.internal_arrivals_qty, r.transfers_qty,
            r.required_stock, r.physical_stock, r.difference,
        )
        if prev_tuple != next_tuple:
            changed = True

    if changed:
        db.commit()

@router.get("/sheet")
def get_daily_sheet(
    target_date: Optional[date] = None,
    warehouse_id: Optional[str] = None,
    history_mode: bool = False,
    include_details: bool = False,
    current_user: User = Depends(require_permission("RECONCILIATION", "VIEW")),
    db: Session = Depends(get_db)
):
    target_date = target_date or date.today()
    today_date = date.today()
    is_admin = current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"]
    include_details = bool(include_details and is_admin)
    can_cross_wh_demand = _has_cross_wh_demand_permission(db, current_user) if is_admin else False
    if history_mode or (target_date != today_date and current_user.role.code != "SUPER_ADMIN"):
        _require_history_permission(db, current_user)
    is_readonly_history = bool(history_mode)
    raw_wh = str(warehouse_id or "").strip().upper()

    if is_admin and raw_wh == "ALL":
        warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
        wh_ids = [w.id for w in warehouses]
        agg: Dict[int, Dict] = {}
        daily_sales_logs = []
        demand_by_wh: Dict[int, Dict[str, Any]] = {}
        fefo_by_wh: Dict[int, Dict[int, List[Dict[str, Any]]]] = {}
        if include_details:
            for w in warehouses:
                demand_by_wh[w.id] = _compute_warehouse_demand_metrics(db, w.id, target_date)
                fefo_by_wh[w.id] = calculate_warehouse_fefo_state(
                    db, w.id, as_of_date=target_date, include_depleted=False, include_undated=False
                )

        for w in warehouses:
            if is_readonly_history and target_date < today_date:
                sess = db.query(InventorySession).filter(
                    InventorySession.warehouse_id == w.id,
                    InventorySession.audit_date == target_date,
                ).order_by(InventorySession.id.asc()).first()
            else:
                sess = get_or_create_session(db, w.id, target_date)

            w_log = (
                db.query(SalesUploadLog)
                .filter(
                    SalesUploadLog.warehouse_id == w.id,
                    SalesUploadLog.upload_type == "DAILY",
                    SalesUploadLog.target_date == target_date,
                    SalesUploadLog.status == "ACTIVE",
                )
                .order_by(SalesUploadLog.id.desc())
                .first()
            )
            daily_sales_logs.append({
                "warehouse_id": w.id,
                "warehouse_code": w.code,
                "warehouse_name": w.name,
                "uploaded": w_log is not None,
                "log": _serialize_sales_upload_log(w_log),
            })

            if not sess:
                continue
            if sess.status != "INVENTORY_DONE":
                sync_session_calculations(db, sess)
            recs = (
                db.query(DailyReconciliationRecord)
                .options(joinedload(DailyReconciliationRecord.product))
                .filter(DailyReconciliationRecord.session_id == sess.id)
                .all()
            )
            dm = demand_by_wh.get(w.id, {})
            s_days = int(dm.get("sales_days_count") or 0)
            p_sales_map = dm.get("period_sales_by_prod") or {}

            for r in recs:
                p = r.product
                row = agg.setdefault(r.product_id, {
                    "record_id": f"ALL-{r.product_id}",
                    "product_id": p.id,
                    "sku": p.sku,
                    "product_name": p.name,
                    "category": p.category,
                    "units_per_carton": p.units_per_carton,
                    "unit_price": float(p.unit_price or 0),
                    "opening_stock": 0,
                    "arrivals_qty": 0,
                    "sea_arrivals_qty": 0,
                    "air_arrivals_qty": 0,
                    "internal_arrivals_qty": 0,
                    "transfers_qty": 0,
                    "sales_qty": 0,
                    "carton_count": 0,
                    "loose_count": 0,
                    "display_count": 0,
                    "required_stock": 0,
                    "physical_stock": 0,
                    "difference": 0,
                    "remarks": "",
                    "warehouse_breakdown": [],
                })
                row["opening_stock"] += int(r.opening_stock or 0)
                row["arrivals_qty"] += int(r.arrivals_qty or 0)
                row["sea_arrivals_qty"] += int(getattr(r, "sea_arrivals_qty", 0) or 0)
                row["air_arrivals_qty"] += int(getattr(r, "air_arrivals_qty", 0) or 0)
                row["internal_arrivals_qty"] += int(getattr(r, "internal_arrivals_qty", 0) or 0)
                row["transfers_qty"] += int(r.transfers_qty or 0)
                row["sales_qty"] += int(r.sales_qty or 0)
                row["carton_count"] += int(r.carton_count or 0)
                row["loose_count"] += int(r.loose_count or 0)
                row["display_count"] += int(r.display_count or 0)
                row["required_stock"] += int(r.required_stock or 0)
                row["physical_stock"] += int(r.physical_stock or 0)
                row["difference"] += int(r.difference or 0)

                if include_details:
                    req_v = int(r.required_stock or 0)
                    tot_p_sales = int(p_sales_map.get(p.id, 0) or 0)
                    avg_d = round(tot_p_sales / s_days, 2) if s_days > 0 else 0.0
                    d_left = round(max(0, req_v) / avg_d, 1) if avg_d > 0 else None
                    row["warehouse_breakdown"].append({
                        "warehouse_id": w.id,
                        "warehouse_code": w.code,
                        "warehouse_name": w.name,
                        "opening_stock": int(r.opening_stock or 0),
                        "sea_arrivals_qty": int(getattr(r, "sea_arrivals_qty", 0) or 0),
                        "air_arrivals_qty": int(getattr(r, "air_arrivals_qty", 0) or 0),
                        "internal_arrivals_qty": int(getattr(r, "internal_arrivals_qty", 0) or 0),
                        "transfers_qty": int(r.transfers_qty or 0),
                        "sales_qty": int(r.sales_qty or 0),
                        "required_stock": req_v,
                        "period_sales_total": tot_p_sales,
                        "sales_days_count": s_days,
                        "avg_daily_sales": avg_d,
                        "days_remaining": d_left,
                        "expiry_lots": fefo_by_wh.get(w.id, {}).get(p.id, []),
                    })

        national_fefo = get_national_fefo_lots_by_product(db, wh_ids) if wh_ids else {}
        result = sorted(agg.values(), key=lambda x: ((x.get("product_name") or "").lower(), x.get("sku") or ""))
        for row in result:
            row["expiry_lots"] = national_fefo.get(row["product_id"], [])
            if include_details and row.get("warehouse_breakdown"):
                brs = row["warehouse_breakdown"]
                tot_avg = round(sum(b["avg_daily_sales"] for b in brs), 2)
                tot_period = sum(b["period_sales_total"] for b in brs)
                max_days = max((b["sales_days_count"] for b in brs), default=0)
                rem_u = max(0, int(row["required_stock"] or 0))
                row["avg_daily_sales"] = tot_avg
                row["period_sales_total"] = tot_period
                row["sales_days_count"] = max_days
                row["days_remaining"] = round(rem_u / tot_avg, 1) if tot_avg > 0 else None
                row["rebalance_hint"] = _compute_rebalance_hint(brs)

        return {
            "is_consolidated": True,
            "is_history_mode": is_readonly_history,
            "can_view_cross_warehouse_demand": can_cross_wh_demand,
            "daily_sales_uploaded": any(x["uploaded"] for x in daily_sales_logs),
            "daily_sales_logs": daily_sales_logs,
            "session": {
                "id": None,
                "warehouse_id": "ALL",
                "warehouse_name": "All Warehouses (Consolidated)",
                "audit_date": str(target_date),
                "status": "CONSOLIDATED_READONLY",
                "finalized_at": None,
                "monthly_reset_cycle": None,
                "monthly_reset_date": None,
                "monthly_reset_mode": None,
            },
            "records": result,
        }

    # Single-warehouse resolution
    wh_id = None
    if is_admin and raw_wh and raw_wh != "ALL":
        try:
            wh_id = int(raw_wh)
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")
    else:
        wh_id = current_user.warehouse_id

    if not wh_id:
        first_wh = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).first()
        wh_id = first_wh.id if first_wh else 1

    wh_obj = db.query(Warehouse).filter(Warehouse.id == wh_id).first()
    daily_log = (
        db.query(SalesUploadLog)
        .filter(
            SalesUploadLog.warehouse_id == wh_id,
            SalesUploadLog.upload_type == "DAILY",
            SalesUploadLog.target_date == target_date,
            SalesUploadLog.status == "ACTIVE",
        )
        .order_by(SalesUploadLog.id.desc())
        .first()
    )

    if is_readonly_history and target_date < today_date:
        session = db.query(InventorySession).filter(
            InventorySession.warehouse_id == wh_id,
            InventorySession.audit_date == target_date,
        ).order_by(InventorySession.id.asc()).first()
        if not session:
            return {
                "is_history_mode": True,
                "can_view_cross_warehouse_demand": can_cross_wh_demand,
                "daily_sales_uploaded": daily_log is not None,
                "daily_sales_log": _serialize_sales_upload_log(daily_log),
                "session": {
                    "id": None,
                    "warehouse_id": wh_id,
                    "warehouse_name": wh_obj.name if wh_obj else f"Warehouse {wh_id}",
                    "audit_date": str(target_date),
                    "status": "NO_RECORD",
                    "finalized_at": None,
                    "monthly_reset_cycle": None,
                    "monthly_reset_date": None,
                    "monthly_reset_mode": None,
                },
                "records": [],
            }
    else:
        session = get_or_create_session(db, wh_id, target_date)
    
    # Sync calculations if session is still open
    if session.status != "INVENTORY_DONE":
        sync_session_calculations(db, session)

    records = (
        db.query(DailyReconciliationRecord)
        .options(joinedload(DailyReconciliationRecord.product))
        .join(Product, DailyReconciliationRecord.product_id == Product.id)
        .filter(DailyReconciliationRecord.session_id == session.id)
        .order_by(func.lower(Product.name).asc(), Product.sku.asc())
        .all()
    )

    needs_arr_split = any(
        (r.arrivals_qty or 0) > 0
        and (getattr(r, "sea_arrivals_qty", 0) or 0) == 0
        and (getattr(r, "air_arrivals_qty", 0) or 0) == 0
        and (getattr(r, "internal_arrivals_qty", 0) or 0) == 0
        for r in records
    )
    legacy_sea, legacy_air, legacy_in = (
        get_separated_arrivals_maps(db, wh_id, target_date)
        if needs_arr_split
        else ({}, {}, {})
    )

    fefo_map = calculate_warehouse_fefo_state(
        db, wh_id, as_of_date=target_date, include_depleted=False, include_undated=False
    )

    single_demand = _compute_warehouse_demand_metrics(db, wh_id, target_date) if include_details else {}
    day_moves_map = _get_day_movements_by_product(db, wh_id, target_date) if include_details else {}

    # Cross-warehouse demand comparison (permission-gated via DAILY_BOOK_CROSS_WH_DEMAND)
    cross_wh_rows_by_prod: Dict[int, List[Dict[str, Any]]] = {}
    if include_details and can_cross_wh_demand:
        all_whs = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
        for cw in all_whs:
            cw_dm = single_demand if cw.id == wh_id else _compute_warehouse_demand_metrics(db, cw.id, target_date)
            cw_days = int(cw_dm.get("sales_days_count") or 0)
            cw_p_map = cw_dm.get("period_sales_by_prod") or {}
            if cw.id == wh_id:
                cw_recs = records
            else:
                cw_sess = (
                    db.query(InventorySession)
                    .filter(InventorySession.warehouse_id == cw.id, InventorySession.audit_date == target_date)
                    .order_by(InventorySession.id.asc())
                    .first()
                )
                if not cw_sess and not is_readonly_history:
                    cw_sess = get_or_create_session(db, cw.id, target_date)
                if cw_sess and cw_sess.status != "INVENTORY_DONE":
                    sync_session_calculations(db, cw_sess)
                cw_recs = (
                    db.query(DailyReconciliationRecord)
                    .filter(DailyReconciliationRecord.session_id == cw_sess.id)
                    .all()
                    if cw_sess
                    else []
                )
            for cr in cw_recs:
                creq = int(cr.required_stock or 0)
                ctot_s = int(cw_p_map.get(cr.product_id, 0) or 0)
                cavg = round(ctot_s / cw_days, 2) if cw_days > 0 else 0.0
                cdays = round(max(0, creq) / cavg, 1) if cavg > 0 else None
                cross_wh_rows_by_prod.setdefault(cr.product_id, []).append({
                    "warehouse_id": cw.id,
                    "warehouse_code": cw.code,
                    "warehouse_name": cw.name,
                    "is_current": cw.id == wh_id,
                    "opening_stock": int(cr.opening_stock or 0),
                    "sea_arrivals_qty": int(getattr(cr, "sea_arrivals_qty", 0) or 0),
                    "air_arrivals_qty": int(getattr(cr, "air_arrivals_qty", 0) or 0),
                    "internal_arrivals_qty": int(getattr(cr, "internal_arrivals_qty", 0) or 0),
                    "arrivals_qty": int(cr.arrivals_qty or 0),
                    "transfers_qty": int(cr.transfers_qty or 0),
                    "required_stock": creq,
                    "sales_qty": int(cr.sales_qty or 0),
                    "period_sales_total": ctot_s,
                    "sales_days_count": cw_days,
                    "avg_daily_sales": cavg,
                    "days_remaining": cdays,
                })

    s_days_cur = int(single_demand.get("sales_days_count") or 0)
    p_sales_cur = single_demand.get("period_sales_by_prod") or {}

    # Format result for ledger columns + quantity-wise FEFO expiry lots
    result = []
    for r in records:
        sea_v = getattr(r, "sea_arrivals_qty", 0) or 0
        air_v = getattr(r, "air_arrivals_qty", 0) or 0
        in_v = getattr(r, "internal_arrivals_qty", 0) or 0
        if (r.arrivals_qty or 0) > 0 and sea_v == 0 and air_v == 0 and in_v == 0:
            sea_v = int(legacy_sea.get(r.product_id, 0) or 0)
            air_v = int(legacy_air.get(r.product_id, 0) or 0)
            in_v = int(legacy_in.get(r.product_id, 0) or 0)

        entry = {
            "record_id": r.id,
            "product_id": r.product.id,
            "sku": r.product.sku,
            "product_name": r.product.name,
            "category": r.product.category,
            "units_per_carton": r.product.units_per_carton,
            "unit_price": float(r.product.unit_price or 0),
            "opening_stock": r.opening_stock,
            "arrivals_qty": r.arrivals_qty,
            "sea_arrivals_qty": sea_v,
            "air_arrivals_qty": air_v,
            "internal_arrivals_qty": in_v,
            "transfers_qty": r.transfers_qty,
            "sales_qty": r.sales_qty,
            "carton_count": r.carton_count,
            "loose_count": r.loose_count,
            "display_count": r.display_count,
            "required_stock": r.required_stock,
            "physical_stock": r.physical_stock,
            "difference": r.difference,
            "remarks": r.remarks or "",
            "expiry_lots": fefo_map.get(r.product.id, []),
        }
        if include_details:
            tot_ps = int(p_sales_cur.get(r.product.id, 0) or 0)
            avg_d = round(tot_ps / s_days_cur, 2) if s_days_cur > 0 else 0.0
            d_left = round(max(0, int(r.required_stock or 0)) / avg_d, 1) if avg_d > 0 else None
            entry["period_sales_total"] = tot_ps
            entry["sales_days_count"] = s_days_cur
            entry["avg_daily_sales"] = avg_d
            entry["days_remaining"] = d_left
            entry["day_movements"] = day_moves_map.get(r.product.id, [])
            if can_cross_wh_demand:
                c_list = cross_wh_rows_by_prod.get(r.product.id, [])
                entry["cross_warehouse_comparison"] = c_list
                entry["rebalance_hint"] = _compute_rebalance_hint(c_list)
        result.append(entry)

    result.sort(key=lambda x: ((x.get("product_name") or "").lower(), x.get("sku") or ""))

    # Detect whether this session or its immediately preceding session carries a Monthly Closing reset baseline
    is_direct_reset = bool(session.audit_cycle_number) and any(
        getattr(r, "is_physical_reset", False) for r in records
    )
    monthly_reset_cycle = session.audit_cycle_number if is_direct_reset else None
    monthly_reset_date = str(session.audit_date) if is_direct_reset else None
    monthly_reset_mode = "RESET_DAY" if is_direct_reset else None

    if not monthly_reset_cycle:
        prev_sess = (
            db.query(InventorySession)
            .filter(
                InventorySession.warehouse_id == wh_id,
                InventorySession.audit_date < target_date,
            )
            .order_by(InventorySession.audit_date.desc(), InventorySession.id.desc())
            .first()
        )
        if prev_sess and prev_sess.audit_cycle_number:
            prev_has_reset = (
                db.query(DailyReconciliationRecord.id)
                .filter(
                    DailyReconciliationRecord.session_id == prev_sess.id,
                    DailyReconciliationRecord.is_physical_reset == True,
                )
                .first()
                is not None
            )
            if prev_has_reset:
                monthly_reset_cycle = prev_sess.audit_cycle_number
                monthly_reset_date = str(prev_sess.audit_date)
                monthly_reset_mode = "CARRIED_OPENING"

    return {
        "is_history_mode": is_readonly_history,
        "can_view_cross_warehouse_demand": can_cross_wh_demand,
        "daily_sales_uploaded": daily_log is not None,
        "daily_sales_log": _serialize_sales_upload_log(daily_log),
        "session": {
            "id": session.id,
            "warehouse_id": session.warehouse_id,
            "warehouse_name": session.warehouse.name,
            "audit_date": str(session.audit_date),
            "status": session.status,
            "finalized_at": session.finalized_at,
            "monthly_reset_cycle": monthly_reset_cycle,
            "monthly_reset_date": monthly_reset_date,
            "monthly_reset_mode": monthly_reset_mode,
        },
        "records": result
    }


def _cascade_daily_sessions_from(db: Session, warehouse_id: int, from_date: date) -> int:
    """
    Propagates updated closing stock from `from_date` forward into subsequent open daily sessions,
    stopping cleanly at any finalized (`INVENTORY_DONE`) or monthly physical reset boundary.
    """
    base_sess = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date == from_date,
        )
        .order_by(InventorySession.id.asc())
        .first()
    )
    if not base_sess:
        return 0

    next_sessions = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date > from_date,
        )
        .order_by(InventorySession.audit_date.asc(), InventorySession.id.asc())
        .all()
    )
    if not next_sessions:
        return 0

    updated_count = 0
    prev_sess = base_sess
    for ns in next_sessions:
        if ns.status == "INVENTORY_DONE" or getattr(ns, "audit_cycle_number", None):
            break

        ns_recs = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(DailyReconciliationRecord.session_id == ns.id)
            .all()
        )
        if any(getattr(nr, "is_physical_reset", False) for nr in ns_recs):
            break

        prev_recs = {
            pr.product_id: pr
            for pr in db.query(DailyReconciliationRecord)
            .filter(DailyReconciliationRecord.session_id == prev_sess.id)
            .all()
        }
        for nr in ns_recs:
            pr = prev_recs.get(nr.product_id)
            if pr:
                has_phys = bool(pr.physical_stock > 0 or pr.carton_count > 0 or pr.loose_count > 0)
                use_phys = bool(pr.is_physical_reset or (prev_sess.status == "INVENTORY_DONE" and has_phys))
                nr.opening_stock = int((pr.physical_stock if use_phys else pr.required_stock) or 0)
                recalculate_record(nr, nr.product)

        db.flush()
        updated_count += 1
        prev_sess = ns

    return updated_count


@router.post("/commit-daily-sales-excel")
def commit_daily_sales_excel(
    target_date: date,
    warehouse_id: int,
    payload: CommitSalesUploadRequest,
    request: Request,
    current_user: User = Depends(require_permission("RECONCILIATION", "EDIT_OWN")),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Cannot upload daily sales for another warehouse.")

    if current_user.role.code != "SUPER_ADMIN":
        if target_date != date.today():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Daily sales can only be uploaded for today's date. Only Super Admin can upload past-date sales."
            )
        existing_upload = (
            db.query(SalesUploadLog.id)
            .filter(
                SalesUploadLog.warehouse_id == warehouse_id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.target_date == target_date,
                SalesUploadLog.status == "ACTIVE",
            )
            .first()
        )
        if existing_upload:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Today's daily sales Excel has already been uploaded. Re-uploading is restricted to Super Admin."
            )

    session = get_or_create_session(db, warehouse_id, target_date)
    if session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot upload daily sales: This date's session is already finalized."
        )

    records = (
        db.query(DailyReconciliationRecord)
        .options(joinedload(DailyReconciliationRecord.product))
        .filter(DailyReconciliationRecord.session_id == session.id)
        .all()
    )
    previous_sales_snapshot = {
        str(rec.product_id): int(rec.sales_qty or 0)
        for rec in records
    }

    sales_by_product, matched, unmatched, total_units, total_amount, created_alias_ids = process_sales_upload_rows(
        db, warehouse_id, payload.rows
    )

    # Full Replace across all records so mistaken SKUs omitted from corrected file reset cleanly to 0
    for rec in records:
        rec.sales_qty = int(sales_by_product.get(rec.product_id, 0) or 0)
        recalculate_record(rec, rec.product)

    prior_active_logs = db.query(SalesUploadLog).filter(
        SalesUploadLog.warehouse_id == warehouse_id,
        SalesUploadLog.upload_type == "DAILY",
        SalesUploadLog.target_date == target_date,
        SalesUploadLog.status == "ACTIVE",
    ).all()
    for plog in prior_active_logs:
        plog.status = "SUPERSEDED"

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    db.add(SalesUploadLog(
        upload_type="DAILY",
        warehouse_id=warehouse_id,
        target_date=target_date,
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
    sync_session_calculations(db, session)
    db.flush()
    cascaded_days = _cascade_daily_sessions_from(db, warehouse_id, target_date)
    db.commit()

    return {
        "status": "success",
        "matched_rows": matched,
        "unmatched_rows": unmatched,
        "total_units_sold": total_units,
        "superseded_count": len(prior_active_logs),
        "created_aliases_count": len(created_alias_ids),
        "cascaded_days": cascaded_days,
        "message": f"Daily sales Excel applied ({total_units:,} units across {matched} products)."
    }


@router.post("/revert-sales-upload")
def revert_daily_sales_upload(
    payload: RevertSalesUploadRequest,
    request: Request,
    current_user: User = Depends(require_permission("RECONCILIATION", "EDIT_OWN")),
    db: Session = Depends(get_db),
):
    reason = (payload.reason or "").strip()
    if len(reason) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a clear reversal reason (minimum 3 characters).",
        )

    if payload.upload_id is not None:
        target_log = db.query(SalesUploadLog).filter(
            SalesUploadLog.id == payload.upload_id,
            SalesUploadLog.upload_type == "DAILY",
        ).first()
    elif payload.warehouse_id is not None and payload.target_date is not None:
        target_log = (
            db.query(SalesUploadLog)
            .filter(
                SalesUploadLog.warehouse_id == payload.warehouse_id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.target_date == payload.target_date,
                SalesUploadLog.status == "ACTIVE",
            )
            .order_by(SalesUploadLog.id.desc())
            .first()
        )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either upload_id or (warehouse_id and target_date) is required.",
        )

    if not target_log:
        raise HTTPException(status_code=404, detail="No active daily sales upload found to revert.")
    if (getattr(target_log, "status", "ACTIVE") or "ACTIVE") != "ACTIVE":
        raise HTTPException(status_code=400, detail=f"Upload log is already {target_log.status} and cannot be reverted.")

    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and target_log.warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Cannot revert daily sales for another warehouse.")
    if current_user.role.code != "SUPER_ADMIN" and target_log.target_date != date.today():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin can revert daily sales uploads for past dates.",
        )

    session = get_or_create_session(db, target_log.warehouse_id, target_log.target_date)
    if session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot revert: this date's session is finalized. Super Admin must unlock the day first.",
        )

    snapshot: Dict[str, Any] = {}
    if target_log.previous_sales_snapshot:
        try:
            snapshot = json.loads(target_log.previous_sales_snapshot) or {}
        except Exception:
            snapshot = {}

    records = (
        db.query(DailyReconciliationRecord)
        .options(joinedload(DailyReconciliationRecord.product))
        .filter(DailyReconciliationRecord.session_id == session.id)
        .all()
    )
    for rec in records:
        rec.sales_qty = max(0, int(snapshot.get(str(rec.product_id), 0) or 0))
        recalculate_record(rec, rec.product)

    removed_aliases = cleanup_created_aliases(db, target_log.warehouse_id, target_log.created_alias_ids)

    target_log.status = "REVERSED"
    target_log.reversed_by = current_user.id
    target_log.reversed_at = func.now()
    target_log.reversal_reason = reason[:500]

    prior_superseded = None
    if target_log.previous_sales_snapshot is not None:
        prior_superseded = (
            db.query(SalesUploadLog)
            .filter(
                SalesUploadLog.warehouse_id == target_log.warehouse_id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.target_date == target_log.target_date,
                SalesUploadLog.status == "SUPERSEDED",
                SalesUploadLog.id < target_log.id,
            )
            .order_by(SalesUploadLog.id.desc())
            .first()
        )
    if prior_superseded:
        prior_superseded.status = "ACTIVE"
    elif target_log.previous_sales_snapshot is None:
        # Clean up any legacy pre-migration duplicate ACTIVE logs for this same scope
        legacy_dupes = (
            db.query(SalesUploadLog)
            .filter(
                SalesUploadLog.warehouse_id == target_log.warehouse_id,
                SalesUploadLog.upload_type == "DAILY",
                SalesUploadLog.target_date == target_log.target_date,
                SalesUploadLog.status == "ACTIVE",
                SalesUploadLog.id != target_log.id,
            )
            .all()
        )
        for ld in legacy_dupes:
            ld.status = "SUPERSEDED"

    sync_session_calculations(db, session)
    db.flush()
    cascaded_days = _cascade_daily_sessions_from(db, target_log.warehouse_id, target_log.target_date)

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    db.add(ApiLog(
        request_id=req_id,
        message=f"Reverted Daily Sales Upload '{target_log.filename}' ({target_log.target_date}): {reason}"[:255],
        user_id=current_user.id,
        username=current_user.username,
        warehouse_id=target_log.warehouse_id,
        level="WARN",
        module_name="RECONCILIATION",
        method_name="revert_daily_sales_upload",
        activity_title="Daily Sales Upload Reverted",
        status_code=200,
        payload={
            "upload_id": target_log.id,
            "filename": target_log.filename,
            "target_date": str(target_log.target_date),
            "reason": reason,
            "removed_aliases": removed_aliases,
            "cascaded_days": cascaded_days,
            "restored_prior_upload_id": prior_superseded.id if prior_superseded else None,
        },
    ))
    db.commit()

    return {
        "status": "success",
        "reverted_upload_id": target_log.id,
        "daily_sales_uploaded": prior_superseded is not None,
        "restored_upload": _serialize_sales_upload_log(prior_superseded),
        "removed_aliases": removed_aliases,
        "cascaded_days": cascaded_days,
        "message": f"Reverted daily sales upload '{target_log.filename}'.",
    }


@router.post("/unlock-session")
def unlock_daily_session(
    payload: UnlockSessionRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin can unlock a finalized daily inventory session.",
        )

    reason = (payload.reason or "").strip()
    if len(reason) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a clear unlock reason (minimum 3 characters).",
        )

    session = (
        db.query(InventorySession)
        .filter(
            InventorySession.warehouse_id == payload.warehouse_id,
            InventorySession.audit_date == payload.target_date,
        )
        .order_by(InventorySession.id.asc())
        .first()
    )
    if not session:
        raise HTTPException(status_code=404, detail="Daily session not found for this warehouse and date.")
    if session.status != "INVENTORY_DONE":
        raise HTTPException(status_code=400, detail="This daily session is already unlocked.")

    has_monthly_reset = bool(getattr(session, "audit_cycle_number", None)) or (
        db.query(DailyReconciliationRecord.id)
        .filter(
            DailyReconciliationRecord.session_id == session.id,
            DailyReconciliationRecord.is_physical_reset == True,
        )
        .first()
        is not None
    )
    if has_monthly_reset:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot unlock a Monthly Physical Inventory closing reset day from Daily Book Stock; rectify via Monthly Inventory instead.",
        )

    session.status = "UNDER_PROCESS"
    session.finalized_by = None
    session.finalized_at = None

    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    db.add(ApiLog(
        request_id=req_id,
        message=f"Unlocked Daily Session {payload.target_date} (WH {payload.warehouse_id}): {reason}"[:255],
        user_id=current_user.id,
        username=current_user.username,
        warehouse_id=payload.warehouse_id,
        level="WARN",
        module_name="RECONCILIATION",
        method_name="unlock_daily_session",
        activity_title="Daily Session Unlocked",
        status_code=200,
        payload={
            "session_id": session.id,
            "warehouse_id": payload.warehouse_id,
            "target_date": str(payload.target_date),
            "reason": reason,
        },
    ))
    db.commit()

    return {
        "status": "success",
        "session_id": session.id,
        "session_status": session.status,
        "message": f"Daily session for {payload.target_date} unlocked successfully.",
    }


@router.get("/sales-uploads")
def list_sales_uploads(
    warehouse_id: int,
    upload_type: str = "DAILY",
    target_date: Optional[date] = None,
    cycle_id: Optional[int] = None,
    limit: int = 25,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"] and warehouse_id != current_user.warehouse_id:
        raise HTTPException(status_code=403, detail="Cannot view upload logs for another warehouse.")

    q = (
        db.query(SalesUploadLog)
        .options(joinedload(SalesUploadLog.uploader), joinedload(SalesUploadLog.reverser))
        .filter(
            SalesUploadLog.warehouse_id == warehouse_id,
            SalesUploadLog.upload_type == upload_type,
        )
    )
    if target_date is not None:
        q = q.filter(SalesUploadLog.target_date == target_date)
    if cycle_id is not None:
        q = q.filter(SalesUploadLog.cycle_id == cycle_id)

    logs = q.order_by(SalesUploadLog.id.desc()).limit(max(1, min(100, limit))).all()
    return [_serialize_sales_upload_log(l) for l in logs]

@router.put("/sales")
def update_sales(
    payload: SalesUpdateRequest,
    current_user: User = Depends(require_permission("RECONCILIATION", "EDIT_OWN")),
    db: Session = Depends(get_db)
):
    record = db.query(DailyReconciliationRecord).filter(DailyReconciliationRecord.id == payload.record_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Reconciliation record not found")
    
    # Audit Session Immutability Guard
    if record.session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update sales: Today's inventory session has already been finalized and locked."
        )

    # Check warehouse scoping and today-only edit restriction for non-SuperAdmin
    if current_user.role.code != "SUPER_ADMIN":
        if record.session.audit_date != date.today():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only Super Admin can modify daily sales for past or future dates."
            )
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        if record.session.warehouse_id != current_user.warehouse_id:
            raise HTTPException(status_code=403, detail="Cannot edit records of another warehouse")

    record.sales_qty = max(0, payload.sales_qty)
    recalculate_record(record, record.product)
    db.commit()

    return {
        "record_id": record.id,
        "sales_qty": record.sales_qty,
        "required_stock": record.required_stock,
        "physical_stock": record.physical_stock,
        "difference": record.difference
    }

@router.put("/remarks")
def update_remarks(
    payload: RemarksUpdateRequest,
    current_user: User = Depends(require_permission("RECONCILIATION", "EDIT_OWN")),
    db: Session = Depends(get_db)
):
    record = db.query(DailyReconciliationRecord).filter(DailyReconciliationRecord.id == payload.record_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Reconciliation record not found")

    # Audit Session Immutability Guard
    if record.session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot update remarks: Today's inventory session has already been finalized and locked."
        )

    record.remarks = payload.remarks
    db.commit()
    return {"status": "success", "record_id": record.id, "remarks": record.remarks}

@router.post("/finalize")
def finalize_daily_inventory(
    session_id: int,
    current_user: User = Depends(require_permission("RECONCILIATION", "APPROVE")),
    db: Session = Depends(get_db)
):
    session = db.query(InventorySession).filter(InventorySession.id == session_id).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")

    if session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This daily inventory session is already finalized and submitted to HQ."
        )

    # Sync all calculations one final time before locking
    sync_session_calculations(db, session)

    session.status = "INVENTORY_DONE"
    session.finalized_by = current_user.id
    session.finalized_at = func.now()
    db.commit()

    return {"status": "success", "message": f"Daily inventory for {session.warehouse.name} finalized successfully!"}

