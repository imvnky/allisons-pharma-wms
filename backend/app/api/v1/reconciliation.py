from datetime import date
from typing import Dict, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from starlette.requests import Request
from sqlalchemy.orm import Session, joinedload
from sqlalchemy.exc import IntegrityError
from sqlalchemy import func
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, InventorySession, DailyReconciliationRecord, Product, ProductCodeAlias,
    PhysicalCount, ShipmentArrival, ShipmentArrivalItem, Transfer, TransferItem, Warehouse,
    SalesUploadLog, WarehouseOpeningStock, DashboardTile, TileRolePermission
)
from app.schemas.dto import SalesUpdateRequest, RemarksUpdateRequest
from app.api.v1.inventory_cycles import CommitSalesUploadRequest
from app.services.fefo_service import (
    calculate_warehouse_fefo_state,
    get_national_fefo_lots_by_product,
    get_separated_arrivals_maps,
)

router = APIRouter(prefix="/reconciliation", tags=["Daily Book Stock"])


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
        "filename": log.filename,
        "target_date": str(log.target_date) if log.target_date else None,
        "total_rows": int(log.total_rows or 0),
        "matched_rows": int(log.matched_rows or 0),
        "unmatched_rows": int(log.unmatched_rows or 0),
        "total_units_sold": int(log.total_units_sold or 0),
        "total_sales_amount": float(log.total_sales_amount or 0),
        "uploaded_by": log.uploader.full_name if getattr(log, "uploader", None) else "Staff",
        "created_at": log.created_at.strftime("%Y-%m-%d %H:%M") if log.created_at else "",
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

        # Seed all active products into this session
        products = db.query(Product).filter(Product.is_active == True).all()
        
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
    current_user: User = Depends(require_permission("RECONCILIATION", "VIEW")),
    db: Session = Depends(get_db)
):
    target_date = target_date or date.today()
    today_date = date.today()
    is_admin = current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"]
    if history_mode or (target_date != today_date and current_user.role.code != "SUPER_ADMIN"):
        _require_history_permission(db, current_user)
    is_readonly_history = bool(history_mode)
    raw_wh = str(warehouse_id or "").strip().upper()

    if is_admin and raw_wh == "ALL":
        warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
        wh_ids = [w.id for w in warehouses]
        agg: Dict[int, Dict] = {}
        daily_sales_logs = []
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

        national_fefo = get_national_fefo_lots_by_product(db, wh_ids) if wh_ids else {}
        result = sorted(agg.values(), key=lambda x: ((x.get("product_name") or "").lower(), x.get("sku") or ""))
        for row in result:
            row["expiry_lots"] = national_fefo.get(row["product_id"], [])

        return {
            "is_consolidated": True,
            "is_history_mode": is_readonly_history,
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

    records = db.query(DailyReconciliationRecord).filter(
        DailyReconciliationRecord.session_id == session.id
    ).all()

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
        result.append({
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
        })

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

    sales_by_product: Dict[int, int] = {}
    matched = 0
    unmatched = 0
    total_units = 0
    total_amount = 0.0

    for r in payload.rows:
        if r.product_id:
            matched += 1
            qty = max(0, r.quantity)
            sales_by_product[r.product_id] = sales_by_product.get(r.product_id, 0) + qty
            total_units += qty
            total_amount += max(0.0, r.sales_amount)

            if r.save_alias and ((r.external_code and r.external_code.strip()) or (r.external_name and r.external_name.strip())):
                ext_code = r.external_code.strip().upper() if r.external_code and r.external_code.strip() else None
                ext_name = (r.external_name or "").strip()[:200]
                alias = db.query(ProductCodeAlias).filter(
                    ProductCodeAlias.warehouse_id == warehouse_id,
                    ProductCodeAlias.product_id == r.product_id,
                    ProductCodeAlias.external_code == ext_code,
                    ProductCodeAlias.external_name == ext_name
                ).first()
                if not alias:
                    db.add(ProductCodeAlias(
                        warehouse_id=warehouse_id,
                        external_code=ext_code,
                        external_name=ext_name,
                        product_id=r.product_id
                    ))
        else:
            unmatched += 1

    records = db.query(DailyReconciliationRecord).filter(
        DailyReconciliationRecord.session_id == session.id
    ).all()
    for rec in records:
        if rec.product_id in sales_by_product:
            rec.sales_qty = sales_by_product[rec.product_id]
            recalculate_record(rec, rec.product)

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
        total_sales_amount=total_amount
    ))
    db.commit()

    return {
        "status": "success",
        "matched_rows": matched,
        "unmatched_rows": unmatched,
        "total_units_sold": total_units,
        "message": f"Daily sales Excel applied ({total_units:,} units across {matched} products)."
    }


@router.get("/sales-uploads")
def list_sales_uploads(
    warehouse_id: int,
    upload_type: str = "DAILY",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    logs = db.query(SalesUploadLog).filter(
        SalesUploadLog.warehouse_id == warehouse_id,
        SalesUploadLog.upload_type == upload_type
    ).order_by(SalesUploadLog.created_at.desc()).limit(10).all()

    return [
        {
            "id": l.id,
            "filename": l.filename,
            "target_date": str(l.target_date) if l.target_date else None,
            "matched_rows": l.matched_rows,
            "unmatched_rows": l.unmatched_rows,
            "total_units_sold": l.total_units_sold,
            "total_sales_amount": float(l.total_sales_amount or 0),
            "uploaded_by": l.uploader.full_name if l.uploader else "Staff",
            "created_at": l.created_at.strftime("%Y-%m-%d %H:%M") if l.created_at else ""
        }
        for l in logs
    ]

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

