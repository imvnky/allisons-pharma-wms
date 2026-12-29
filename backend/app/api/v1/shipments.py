from datetime import date, datetime
from typing import Optional, List, Dict, Any, Tuple
from fastapi import APIRouter, Depends, HTTPException, Body, Query, status
from sqlalchemy.orm import Session
from sqlalchemy.sql import func
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, ShipmentArrival, ShipmentArrivalItem, ShipmentArrivalAuditLog,
    Transfer, TransferItem, Warehouse, Product,
    InventorySession, DailyReconciliationRecord
)
from app.schemas.dto import (
    ShipmentArrivalCreate, ShipmentArrivalUpdate,
    ShipmentArrivalDeleteRequest, TransferCreate, TransferUpdate, TransferVerifyApproveRequest,
    normalize_month_year_expiry,
)
from app.api.v1.reconciliation import recalculate_record, sync_session_calculations
from app.services.fefo_service import (
    calculate_warehouse_fefo_state,
    allocate_transfer_fefo_splits,
    get_separated_arrivals_maps,
)

router = APIRouter(prefix="/shipments", tags=["Shipments & Transfers"])


# ----------------- SHARED HELPERS -----------------
def _generate_next_shipment_number(db: Session, ref_date: Optional[date] = None) -> str:
    """Compute the next sequential NN/YY shipment number across all recorded arrivals for the year."""
    target_date = ref_date or date.today()
    yy = target_date.strftime("%y")
    suffix = f"/{yy}"
    existing = (
        db.query(ShipmentArrival.shipment_number)
        .filter(ShipmentArrival.shipment_number.like(f"%{suffix}"))
        .all()
    )
    max_seq = 0
    for (num_str,) in existing:
        if not num_str:
            continue
        prefix = num_str.split("/")[0].strip()
        if prefix.isdigit():
            max_seq = max(max_seq, int(prefix))
    next_seq = max_seq + 1
    while db.query(ShipmentArrival).filter(ShipmentArrival.shipment_number == f"{next_seq:02d}{suffix}").first():
        next_seq += 1
    return f"{next_seq:02d}{suffix}"


def _generate_next_transfer_number(db: Session, ref_date: Optional[date] = None) -> str:
    """Compute the next sequential NN/YY transfer note number for the given reference year."""
    target_date = ref_date or date.today()
    yy = target_date.strftime("%y")
    suffix = f"/{yy}"
    existing = (
        db.query(Transfer.transfer_number)
        .filter(Transfer.transfer_number.like(f"%{suffix}"))
        .all()
    )
    max_seq = 0
    for (num_str,) in existing:
        if not num_str:
            continue
        prefix = num_str.split("/")[0].strip()
        if prefix.isdigit():
            max_seq = max(max_seq, int(prefix))
    next_seq = max_seq + 1
    while db.query(Transfer).filter(Transfer.transfer_number == f"{next_seq:02d}{suffix}").first():
        next_seq += 1
    return f"{next_seq:02d}{suffix}"


def _parse_month_bounds(month_str: Optional[str]) -> Optional[Tuple[date, date]]:
    """Parses 'YYYY-MM' into inclusive (start_date, end_date)."""
    if not month_str or month_str.lower() == "all":
        return None
    try:
        parts = month_str.strip().split("-")
        year = int(parts[0])
        month = int(parts[1])
        start_d = date(year, month, 1)
        if month == 12:
            end_d = date(year + 1, 1, 1)
        else:
            end_d = date(year, month + 1, 1)
        return start_d, end_d
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid month filter format. Expected YYYY-MM.")


def _serialize_arrival(a: ShipmentArrival) -> Dict[str, Any]:
    items_count = len(a.items)
    total_units = sum(i.units_received for i in a.items)
    total_manifest_units = sum(
        (i.total_units if getattr(i, "total_units", None) is not None else i.units_received) for i in a.items
    )
    total_cartons = sum(i.cartons_received for i in a.items)
    total_shortage = sum(getattr(i, "shortage_units", 0) or 0 for i in a.items)
    total_surplus = sum(
        max(0, (i.units_received or 0) - (i.total_units if getattr(i, "total_units", None) is not None else i.units_received))
        for i in a.items
    )
    net_variance = total_units - total_manifest_units
    display_num = getattr(a, "shipment_number", None) or f"{a.id:02d}/26"

    return {
        "id": a.id,
        "warehouse_id": a.warehouse_id,
        "arrival_number": f"ARR-2026-{a.id:03d}",
        "shipment_number": display_num,
        "invoice_number": getattr(a, "invoice_number", None) or "INV-N/A",
        "lot_size": getattr(a, "lot_size", None) or "N/A",
        "freight_type": getattr(a, "freight_type", None) or "CONTAINER",
        "warehouse_name": a.warehouse.name if a.warehouse else f"Warehouse #{a.warehouse_id}",
        "arrival_type": a.arrival_type,
        "vessel_name": a.vessel_name or "Cargo Freight",
        "tracking_bl_number": a.tracking_bl_number or "N/A",
        "container_number": a.container_number or "N/A",
        "supplier_name": a.supplier_name or "N/A",
        "received_date": str(a.received_date),
        "status": "DELETED" if getattr(a, "is_deleted", False) else a.status,
        "is_edited": bool(getattr(a, "is_edited", False)),
        "edit_count": int(getattr(a, "edit_count", 0) or 0),
        "edited_by_name": a.editor.full_name if getattr(a, "editor", None) else None,
        "edited_at": str(a.edited_at) if getattr(a, "edited_at", None) else None,
        "edit_reason": getattr(a, "edit_reason", None) or "",
        "is_deleted": bool(getattr(a, "is_deleted", False)),
        "deleted_by_name": a.deleter.full_name if getattr(a, "deleter", None) else None,
        "deleted_at": str(a.deleted_at) if getattr(a, "deleted_at", None) else None,
        "delete_reason": getattr(a, "delete_reason", None) or "",
        "items_count": items_count,
        "total_cartons": total_cartons,
        "total_units": total_units,
        "total_manifest_units": total_manifest_units,
        "total_shortage_units": total_shortage,
        "total_surplus_units": total_surplus,
        "net_variance_units": net_variance,
        "items": [
            {
                "product_id": i.product_id,
                "product_name": i.product.name if i.product else "Product",
                "sku": i.product.sku if i.product else "",
                "product_type": (i.product.product_type or "Medicines") if i.product else "Medicines",
                "product_packaging": (i.product.product_packaging or "") if i.product else "",
                "category": (i.product.category or "") if i.product else "",
                "unit_of_measure": (i.product.unit_of_measure or "") if i.product else "",
                "packaging": i.product.units_per_carton if i.product else 1,
                "batch_number": i.batch_number or "",
                "expiry_date": str(i.expiry_date) if i.expiry_date else "",
                "total_cartons": i.total_cartons if getattr(i, "total_cartons", None) is not None else i.cartons_received,
                "total_units": i.total_units if getattr(i, "total_units", None) is not None else i.units_received,
                "cartons_received": i.cartons_received,
                "units_received": i.units_received,
                "shortage_units": getattr(i, "shortage_units", 0) or 0,
                "surplus_units": max(
                    0,
                    (i.units_received or 0)
                    - (i.total_units if getattr(i, "total_units", None) is not None else i.units_received),
                ),
                "variance_units": (i.units_received or 0)
                - (i.total_units if getattr(i, "total_units", None) is not None else i.units_received),
                "remarks": getattr(i, "remarks", "") or "",
            }
            for i in a.items
        ],
    }


def _validate_and_build_arrival_items(
    db: Session,
    arrival_id: int,
    raw_items: List[Dict[str, Any]],
    allow_existing_product_ids: Optional[set] = None
) -> List[ShipmentArrivalItem]:
    if not raw_items:
        raise HTTPException(status_code=400, detail="At least one product item is required.")

    built: List[ShipmentArrivalItem] = []
    for it in raw_items:
        prod = db.query(Product).filter(Product.id == it.get("product_id")).first()
        if not prod:
            raise HTTPException(status_code=404, detail=f"Product ID {it.get('product_id')} not found.")
        if not prod.is_active and (not allow_existing_product_ids or prod.id not in allow_existing_product_ids):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Product '{prod.name}' is discontinued and disabled for selection."
            )

        is_medicine = (prod.product_type or "Medicines") != "Promotional Articles"
        batch_val = (it.get("batch_number") or "").strip()
        expiry_raw = it.get("expiry_date")

        if is_medicine:
            if not batch_val:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Batch number is mandatory for medicine '{prod.name}'."
                )
            if not expiry_raw:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Expiry date is mandatory for medicine '{prod.name}'."
                )

        parsed_expiry = None
        if expiry_raw:
            try:
                parsed_expiry = normalize_month_year_expiry(expiry_raw)
            except ValueError:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Invalid expiry date '{expiry_raw}' for product '{prod.name}'."
                )

        units_per_carton = int(prod.units_per_carton or 1)
        total_cartons = int(it.get("total_cartons", 0) or 0)
        cartons_received = int(it.get("cartons_received", 0) or 0)
        total_units = total_cartons * units_per_carton
        units_received = cartons_received * units_per_carton
        shortage_units = max(0, total_units - units_received)

        built.append(ShipmentArrivalItem(
            arrival_id=arrival_id,
            product_id=prod.id,
            batch_number=batch_val if batch_val else None,
            expiry_date=parsed_expiry,
            total_cartons=total_cartons,
            total_units=total_units,
            cartons_received=cartons_received,
            units_received=units_received,
            shortage_units=shortage_units,
            remarks=(it.get("remarks") or "").strip(),
        ))
    return built


def _assess_arrival_impact(db: Session, arrival: ShipmentArrival) -> Dict[str, Any]:
    """Inspects finalized reconciliation session lock and downstream consumption risk."""
    session = db.query(InventorySession).filter(
        InventorySession.warehouse_id == arrival.warehouse_id,
        InventorySession.audit_date == arrival.received_date,
    ).first()
    is_finalized = bool(session and session.status == "INVENTORY_DONE")

    outflow_warnings = []
    for it in arrival.items:
        if (it.units_received or 0) <= 0:
            continue
        total_arrived = db.query(func.coalesce(func.sum(ShipmentArrivalItem.units_received), 0)).join(ShipmentArrival).filter(
            ShipmentArrival.warehouse_id == arrival.warehouse_id,
            ShipmentArrival.is_deleted == False,
            ShipmentArrival.status == "VERIFIED",
            ShipmentArrivalItem.product_id == it.product_id,
        ).scalar() or 0

        total_sales = db.query(func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0)).join(InventorySession).filter(
            InventorySession.warehouse_id == arrival.warehouse_id,
            DailyReconciliationRecord.product_id == it.product_id,
        ).scalar() or 0

        total_outward_trf = db.query(func.coalesce(func.sum(TransferItem.dispatched_qty), 0)).join(Transfer).filter(
            Transfer.from_warehouse_id == arrival.warehouse_id,
            TransferItem.product_id == it.product_id,
        ).scalar() or 0

        remaining_after = total_arrived - (it.units_received or 0)
        consumed = total_sales + total_outward_trf
        if remaining_after < consumed:
            outflow_warnings.append({
                "product_id": it.product_id,
                "sku": it.product.sku if it.product else "",
                "product_name": it.product.name if it.product else "Product",
                "arrival_units": it.units_received,
                "remaining_arrivals_after": remaining_after,
                "consumed_units": consumed,
            })

    return {
        "arrival_id": arrival.id,
        "shipment_number": arrival.shipment_number,
        "received_date": str(arrival.received_date),
        "warehouse_name": arrival.warehouse.name if arrival.warehouse else "",
        "is_finalized_session": is_finalized,
        "outflow_warnings": outflow_warnings,
    }


def _resync_arrival_reconciliation(db: Session, warehouse_id: int, target_dates: List[date]):
    """Recalculates arrivals_qty, transfers_qty, required_stock, and difference on open OR overridden sessions."""
    seen = set()
    for target_date in target_dates:
        if not target_date or target_date in seen:
            continue
        seen.add(target_date)

        session = db.query(InventorySession).filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date == target_date,
        ).first()
        if not session:
            continue

        if session.status != "INVENTORY_DONE":
            sync_session_calculations(db, session)
        else:
            # Controlled override recalculation for finalized session: update arrivals_qty & math only
            sea_map, air_map, in_trf_map = get_separated_arrivals_maps(db, warehouse_id, target_date)
            records = db.query(DailyReconciliationRecord).filter(
                DailyReconciliationRecord.session_id == session.id
            ).all()
            for r in records:
                new_sea = int(sea_map.get(r.product_id, 0) or 0)
                new_air = int(air_map.get(r.product_id, 0) or 0)
                new_internal = int(in_trf_map.get(r.product_id, 0) or 0)
                r.sea_arrivals_qty = new_sea
                r.air_arrivals_qty = new_air
                r.internal_arrivals_qty = new_internal
                r.arrivals_qty = new_sea + new_air + new_internal

                outward_trf = db.query(func.coalesce(func.sum(TransferItem.dispatched_qty), 0)).join(Transfer).filter(
                    Transfer.from_warehouse_id == warehouse_id,
                    func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) == target_date,
                    TransferItem.product_id == r.product_id,
                ).scalar() or 0
                r.transfers_qty = outward_trf

                recalculate_record(r, r.product)


# ----------------- ARRIVALS -----------------
@router.get("/arrivals/next-number")
def get_next_shipment_number(
    arrival_date: Optional[date] = None,
    current_user: User = Depends(require_permission("SHIPMENTS_ARRIVALS", "VIEW")),
    db: Session = Depends(get_db)
):
    return {"shipment_number": _generate_next_shipment_number(db, arrival_date)}


@router.get("/arrivals")
def list_arrivals(
    month: Optional[str] = Query(None, description="Optional YYYY-MM filter"),
    warehouse_id: Optional[str] = Query(None, description="Warehouse ID or ALL for Admins"),
    current_user: User = Depends(require_permission("SHIPMENTS_ARRIVALS", "VIEW")),
    db: Session = Depends(get_db)
):
    query = db.query(ShipmentArrival)
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        query = query.filter(ShipmentArrival.warehouse_id == current_user.warehouse_id)
    elif warehouse_id and str(warehouse_id).strip().upper() not in ("ALL", "0", ""):
        try:
            query = query.filter(ShipmentArrival.warehouse_id == int(warehouse_id))
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")

    bounds = _parse_month_bounds(month)
    if bounds:
        start_d, end_d = bounds
        query = query.filter(ShipmentArrival.received_date >= start_d, ShipmentArrival.received_date < end_d)

    # Latest entry at bottom (chronological ascending)
    arrivals = query.order_by(ShipmentArrival.received_date.asc(), ShipmentArrival.created_at.asc(), ShipmentArrival.id.asc()).all()
    return [_serialize_arrival(a) for a in arrivals]


@router.post("/arrivals")
def create_arrival(
    payload: ShipmentArrivalCreate,
    current_user: User = Depends(require_permission("SHIPMENTS_ARRIVALS", "SUBMIT")),
    db: Session = Depends(get_db)
):
    wh_id = (
        payload.warehouse_id or current_user.warehouse_id
        if current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"]
        else current_user.warehouse_id
    )
    if not wh_id:
        raise HTTPException(status_code=400, detail="User must belong to or select a warehouse to record arrivals")

    if not payload.items:
        raise HTTPException(status_code=400, detail="At least one product item is required.")

    requested_num = (payload.shipment_number or "").strip()
    if requested_num:
        duplicate = db.query(ShipmentArrival).filter(ShipmentArrival.shipment_number == requested_num).first()
        shipment_num = _generate_next_shipment_number(db, payload.received_date) if duplicate else requested_num
    else:
        shipment_num = _generate_next_shipment_number(db, payload.received_date)

    arrival = ShipmentArrival(
        warehouse_id=wh_id,
        shipment_number=shipment_num,
        invoice_number=payload.invoice_number,
        lot_size=payload.lot_size,
        freight_type=payload.freight_type or "CONTAINER",
        arrival_type=payload.arrival_type or ("SEA_SHIPMENT" if payload.freight_type == "CONTAINER" else "AIR_FREIGHT"),
        vessel_name=payload.vessel_name or payload.supplier_name or "Cargo Freight",
        tracking_bl_number=payload.tracking_bl_number,
        container_number=payload.container_number,
        supplier_name=payload.supplier_name,
        received_by=current_user.id,
        received_date=payload.received_date,
        status="VERIFIED",
        is_edited=False,
        edit_count=0,
        is_deleted=False,
    )
    db.add(arrival)
    db.flush()

    built_items = _validate_and_build_arrival_items(db, arrival.id, payload.items)
    for item in built_items:
        db.add(item)

    db.flush()
    _resync_arrival_reconciliation(db, wh_id, [payload.received_date])
    db.commit()
    return {"status": "success", "arrival_id": arrival.id, "shipment_number": shipment_num, "message": "Shipment arrival logged into stock!"}


@router.get("/arrivals/{arrival_id}/impact-check")
def check_arrival_impact(
    arrival_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only Super Admin can inspect or modify arrival entries")
    arrival = db.query(ShipmentArrival).filter(ShipmentArrival.id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Shipment arrival not found")
    return _assess_arrival_impact(db, arrival)


@router.put("/arrivals/{arrival_id}")
def update_arrival(
    arrival_id: int,
    payload: ShipmentArrivalUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only Super Admin can edit shipment arrival entries")

    arrival = db.query(ShipmentArrival).filter(ShipmentArrival.id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Shipment arrival not found")
    if getattr(arrival, "is_deleted", False):
        raise HTTPException(status_code=400, detail="Cannot edit a deleted shipment arrival")
    if not payload.edit_reason or not payload.edit_reason.strip():
        raise HTTPException(status_code=400, detail="Audit reason is mandatory when editing an arrival")

    old_date = arrival.received_date
    new_date = payload.received_date or old_date

    # Check if either old_date or new_date is finalized
    impact = _assess_arrival_impact(db, arrival)
    new_date_finalized = False
    if new_date != old_date:
        new_sess = db.query(InventorySession).filter(
            InventorySession.warehouse_id == arrival.warehouse_id,
            InventorySession.audit_date == new_date,
        ).first()
        new_date_finalized = bool(new_sess and new_sess.status == "INVENTORY_DONE")

    if (impact["is_finalized_session"] or new_date_finalized) and not payload.confirm_finalized_override:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "FINALIZED_OVERRIDE_REQUIRED",
                "message": (
                    f"Daily Reconciliation for {impact['warehouse_name']} on {old_date} is already finalized "
                    f"(INVENTORY_DONE). Confirm override to recalculate ledger and record forensic audit."
                ),
            },
        )

    previous_snapshot = _serialize_arrival(arrival)
    existing_prod_ids = {i.product_id for i in arrival.items}

    if payload.invoice_number is not None:
        arrival.invoice_number = payload.invoice_number
    if payload.lot_size is not None:
        arrival.lot_size = payload.lot_size
    if payload.freight_type is not None:
        arrival.freight_type = payload.freight_type
        arrival.arrival_type = payload.arrival_type or ("SEA_SHIPMENT" if payload.freight_type == "CONTAINER" else "AIR_FREIGHT")
    elif payload.arrival_type is not None:
        arrival.arrival_type = payload.arrival_type
    if payload.container_number is not None:
        arrival.container_number = payload.container_number
    if payload.tracking_bl_number is not None:
        arrival.tracking_bl_number = payload.tracking_bl_number
    if payload.supplier_name is not None:
        arrival.supplier_name = payload.supplier_name
    if payload.vessel_name is not None:
        arrival.vessel_name = payload.vessel_name
    if payload.received_date is not None:
        arrival.received_date = payload.received_date

    if payload.items is not None:
        built_items = _validate_and_build_arrival_items(
            db, arrival.id, payload.items, allow_existing_product_ids=existing_prod_ids
        )
        arrival.items.clear()
        db.flush()
        for item in built_items:
            arrival.items.append(item)

    arrival.is_edited = True
    arrival.edit_count = (arrival.edit_count or 0) + 1
    arrival.edited_by = current_user.id
    arrival.edited_at = func.now()
    arrival.edit_reason = payload.edit_reason.strip()

    db.flush()
    _resync_arrival_reconciliation(db, arrival.warehouse_id, [old_date, new_date])
    db.flush()

    new_snapshot = _serialize_arrival(arrival)
    db.add(ShipmentArrivalAuditLog(
        arrival_id=arrival.id,
        action="EDIT",
        performed_by=current_user.id,
        reason=payload.edit_reason.strip(),
        previous_snapshot=previous_snapshot,
        new_snapshot=new_snapshot,
    ))
    db.flush()
    db.commit()
    db.refresh(arrival)
    return {"status": "success", "arrival": _serialize_arrival(arrival), "message": f"Arrival {arrival.shipment_number} updated with forensic audit trail."}


@router.delete("/arrivals/{arrival_id}")
def soft_delete_arrival(
    arrival_id: int,
    payload: Optional[ShipmentArrivalDeleteRequest] = Body(None),
    delete_reason: Optional[str] = Query(None),
    confirm_finalized_override: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(status_code=403, detail="Only Super Admin can delete shipment arrival entries")

    arrival = db.query(ShipmentArrival).filter(ShipmentArrival.id == arrival_id).first()
    if not arrival:
        raise HTTPException(status_code=404, detail="Shipment arrival not found")
    if getattr(arrival, "is_deleted", False):
        raise HTTPException(status_code=400, detail="Shipment arrival is already marked as deleted")

    reason_text = ((payload.delete_reason if payload else None) or delete_reason or "").strip()
    if not reason_text:
        raise HTTPException(status_code=400, detail="Audit reason is mandatory when deleting an arrival")

    override_confirmed = (payload.confirm_finalized_override if payload else False) or confirm_finalized_override
    impact = _assess_arrival_impact(db, arrival)
    if impact["is_finalized_session"] and not override_confirmed:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "FINALIZED_OVERRIDE_REQUIRED",
                "message": (
                    f"Daily Reconciliation for {impact['warehouse_name']} on {arrival.received_date} is already finalized "
                    f"(INVENTORY_DONE). Confirm override to reverse stock entries and record audit log."
                ),
            },
        )

    previous_snapshot = _serialize_arrival(arrival)
    arrival.is_deleted = True
    arrival.status = "DELETED"
    arrival.deleted_by = current_user.id
    arrival.deleted_at = func.now()
    arrival.delete_reason = reason_text

    db.flush()
    _resync_arrival_reconciliation(db, arrival.warehouse_id, [arrival.received_date])
    db.flush()

    new_snapshot = _serialize_arrival(arrival)
    db.add(ShipmentArrivalAuditLog(
        arrival_id=arrival.id,
        action="SOFT_DELETE",
        performed_by=current_user.id,
        reason=reason_text,
        previous_snapshot=previous_snapshot,
        new_snapshot=new_snapshot,
    ))
    db.flush()
    db.commit()
    db.refresh(arrival)
    return {
        "status": "success",
        "arrival": _serialize_arrival(arrival),
        "outflow_warnings": impact["outflow_warnings"],
        "message": f"Arrival {arrival.shipment_number} marked deleted and stock entries reversed."
    }


# ----------------- TRANSFERS -----------------
@router.get("/transfers/next-number")
def get_next_transfer_number(
    transfer_date: Optional[date] = None,
    current_user: User = Depends(require_permission("TRANSFERS", "VIEW")),
    db: Session = Depends(get_db)
):
    return {"transfer_number": _generate_next_transfer_number(db, transfer_date)}


def _serialize_transfer(t: Transfer, viewer_warehouse_id: Optional[int]) -> Dict[str, Any]:
    med_items = []
    gift_items = []
    med_cartons = 0
    gift_cartons = 0
    total_qty = 0

    for i in t.items:
        cat = getattr(i, "item_category", None) or "MEDICINE"
        packing = getattr(i, "carton_packing", None) or (i.product.units_per_carton if i.product else 1)
        ctns = getattr(i, "cartons_dispatched", 0) or 0
        prod_name = i.product.name if i.product else (getattr(i, "custom_item_name", None) or "Promotional / Gift Article")
        sku_val = i.product.sku if i.product else "GIFT"

        row = {
            "id": i.id,
            "product_id": i.product_id,
            "sku": sku_val,
            "product_name": prod_name,
            "item_category": cat,
            "custom_item_name": getattr(i, "custom_item_name", None) or prod_name,
            "batch_number": i.batch_number or "BAT-GEN",
            "expiry_date": str(i.expiry_date) if getattr(i, "expiry_date", None) else "",
            "carton_packing": packing,
            "cartons_dispatched": ctns,
            "sent_loose_qty": getattr(i, "sent_loose_qty", 0) or 0,
            "dispatched_qty": i.dispatched_qty,
            "received_cartons": getattr(i, "received_cartons", None),
            "received_loose_qty": getattr(i, "received_loose_qty", None),
            "received_qty": i.received_qty,
            "variance_units": getattr(i, "variance_units", None),
            "verification_status": getattr(i, "verification_status", None),
        }
        if cat == "GIFT_ARTICLE":
            gift_items.append(row)
            gift_cartons += ctns
        else:
            med_items.append(row)
            med_cartons += ctns
            total_qty += i.dispatched_qty

    trf_date = str(t.transfer_date) if getattr(t, "transfer_date", None) else str(t.dispatched_at.date()) if t.dispatched_at else str(date.today())

    return {
        "id": t.id,
        "transfer_number": t.transfer_number,
        "from_warehouse_id": t.from_warehouse_id,
        "from_warehouse_name": t.from_warehouse.name if t.from_warehouse else "",
        "from_warehouse_city": t.from_warehouse.city if t.from_warehouse else "",
        "to_warehouse_id": t.to_warehouse_id,
        "to_warehouse_name": t.to_warehouse.name if t.to_warehouse else "",
        "to_warehouse_city": t.to_warehouse.city if t.to_warehouse else "",
        "transfer_date": trf_date,
        "lot_size": getattr(t, "lot_size", None) or "",
        "driver_name": t.driver_name or "Assigned Carrier",
        "vehicle_plate": t.vehicle_plate or "LD-AO",
        "status": t.status,
        "notes": t.notes or "",
        "dispatched_at": str(t.dispatched_at),
        "approved_at": str(t.approved_at) if t.approved_at else None,
        "verified_by_name": t.verifier.full_name if getattr(t, "verifier", None) else (t.approver.full_name if getattr(t, "approver", None) else None),
        "verified_at": str(t.verified_at) if getattr(t, "verified_at", None) else (str(t.approved_at) if t.approved_at else None),
        "verification_status": getattr(t, "verification_status", None) or ("MATCHED" if t.status == "APPROVED" else None),
        "verification_notes": getattr(t, "verification_notes", None) or "",
        "medicine_cartons": med_cartons,
        "gift_cartons": gift_cartons,
        "total_cartons": med_cartons + gift_cartons,
        "total_units": total_qty,
        "is_incoming": t.to_warehouse_id == viewer_warehouse_id,
        "items": med_items,
        "gift_items": gift_items,
    }


@router.get("/warehouse-lots")
def get_warehouse_active_lots(
    warehouse_id: Optional[int] = Query(None),
    product_id: Optional[int] = Query(None),
    exclude_transfer_id: Optional[int] = Query(None),
    current_user: User = Depends(require_permission("TRANSFERS", "VIEW")),
    db: Session = Depends(get_db)
):
    """Returns active FEFO expiry lots for the given warehouse so Create/Edit Transfer previews FEFO splits."""
    wh_id = (
        warehouse_id or current_user.warehouse_id
        if current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"]
        else current_user.warehouse_id
    )
    if not wh_id:
        wh_id = 1
    fefo_map = calculate_warehouse_fefo_state(
        db,
        wh_id,
        include_depleted=False,
        include_undated=False,
        exclude_transfer_id=exclude_transfer_id,
    )
    if product_id is not None:
        return {"warehouse_id": wh_id, "product_id": product_id, "lots": fefo_map.get(product_id, [])}
    return {"warehouse_id": wh_id, "lots_by_product": fefo_map}


def _transfer_sort_key(t: Transfer):
    num_str = (t.transfer_number or "").strip()
    parts = num_str.split("/")
    if len(parts) == 2 and parts[0].strip().isdigit() and parts[1].strip().isdigit():
        return (0, int(parts[1].strip()), int(parts[0].strip()), t.dispatched_at or datetime.min, t.id)
    return (1, 9999, 999999, t.dispatched_at or datetime.min, t.id)


@router.get("/transfers")
def list_transfers(
    month: Optional[str] = Query(None, description="Optional YYYY-MM filter"),
    warehouse_id: Optional[str] = Query(None, description="Warehouse ID or ALL for Admins"),
    current_user: User = Depends(require_permission("TRANSFERS", "VIEW")),
    db: Session = Depends(get_db)
):
    query = db.query(Transfer)
    viewer_wh_id = current_user.warehouse_id
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        query = query.filter(
            (Transfer.from_warehouse_id == current_user.warehouse_id) |
            (Transfer.to_warehouse_id == current_user.warehouse_id)
        )
    elif warehouse_id and str(warehouse_id).strip().upper() not in ("ALL", "0", ""):
        try:
            wh_int = int(warehouse_id)
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")
        viewer_wh_id = wh_int
        query = query.filter(
            (Transfer.from_warehouse_id == wh_int) |
            (Transfer.to_warehouse_id == wh_int)
        )

    bounds = _parse_month_bounds(month)
    if bounds:
        start_d, end_d = bounds
        query = query.filter(
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) >= start_d,
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) < end_d,
        )

    transfers = sorted(query.all(), key=_transfer_sort_key)
    return [_serialize_transfer(t, viewer_wh_id) for t in transfers]


def _populate_transfer_items(
    db: Session,
    transfer: Transfer,
    from_wh_id: int,
    raw_items: List[Dict[str, Any]],
    allow_existing_product_ids: Optional[set] = None,
) -> int:
    """Validates and populates medicine (with FEFO split) and gift lines onto a Transfer."""
    allowed_existing = allow_existing_product_ids or set()
    added_count = 0
    for it in raw_items:
        cat = (it.get("item_category") or "MEDICINE").strip().upper()
        if cat not in ("MEDICINE", "GIFT_ARTICLE"):
            cat = "MEDICINE"

        prod_id = it.get("product_id")
        if prod_id:
            prod = db.query(Product).filter(Product.id == prod_id).first()
            if not prod:
                raise HTTPException(status_code=404, detail=f"Product ID {prod_id} not found.")
            if not prod.is_active and prod.id not in allowed_existing:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Product '{prod.name}' is discontinued and disabled for selection."
                )
            packing = int(prod.units_per_carton or it.get("carton_packing") or 1)
            cartons = int(it.get("cartons_dispatched", 0) or 0)
            dispatched_units = int(it.get("dispatched_qty", 0) or (cartons * packing))

            exp_raw = it.get("expiry_date")
            explicit_exp = None
            if exp_raw:
                try:
                    explicit_exp = date.fromisoformat(str(exp_raw)[:10])
                except ValueError:
                    explicit_exp = None

            if cat == "MEDICINE":
                splits = allocate_transfer_fefo_splits(
                    db=db,
                    warehouse_id=from_wh_id,
                    product=prod,
                    requested_cartons=cartons,
                    requested_units=dispatched_units,
                    explicit_batch=it.get("batch_number"),
                    explicit_expiry=explicit_exp,
                )
            else:
                splits = [{
                    "batch_number": it.get("batch_number", "BAT-DEFAULT"),
                    "expiry_date": explicit_exp,
                    "cartons_dispatched": cartons,
                    "dispatched_qty": dispatched_units,
                }]

            for sp in splits:
                transfer.items.append(TransferItem(
                    product_id=prod.id,
                    item_category=cat,
                    custom_item_name=it.get("custom_item_name") or prod.name,
                    batch_number=sp["batch_number"],
                    expiry_date=sp["expiry_date"],
                    carton_packing=packing,
                    cartons_dispatched=sp["cartons_dispatched"],
                    dispatched_qty=sp["dispatched_qty"],
                    received_qty=None,
                ))
                added_count += 1
        elif cat == "GIFT_ARTICLE":
            gift_name = (it.get("custom_item_name") or "").strip()
            if not gift_name:
                continue
            cartons = int(it.get("cartons_dispatched", 0) or 0)
            transfer.items.append(TransferItem(
                product_id=None,
                item_category="GIFT_ARTICLE",
                custom_item_name=gift_name,
                batch_number=None,
                carton_packing=1,
                cartons_dispatched=cartons,
                dispatched_qty=cartons,
                received_qty=None,
            ))
            added_count += 1
    return added_count


@router.post("/transfers")
def create_transfer(
    payload: TransferCreate,
    current_user: User = Depends(require_permission("TRANSFERS", "SUBMIT")),
    db: Session = Depends(get_db)
):
    wh_id = (
        payload.warehouse_id or current_user.warehouse_id
        if current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"]
        else current_user.warehouse_id
    )
    if not wh_id:
        raise HTTPException(status_code=400, detail="User must belong to or select a warehouse to dispatch transfers")
    if wh_id == payload.to_warehouse_id:
        raise HTTPException(status_code=400, detail="Source and destination warehouse cannot be the same")

    trf_date = payload.transfer_date or date.today()
    requested_num = (payload.transfer_number or "").strip()
    if requested_num:
        dup = db.query(Transfer).filter(Transfer.transfer_number == requested_num).first()
        trf_num = _generate_next_transfer_number(db, trf_date) if dup else requested_num
    else:
        trf_num = _generate_next_transfer_number(db, trf_date)

    transfer = Transfer(
        transfer_number=trf_num,
        from_warehouse_id=wh_id,
        to_warehouse_id=payload.to_warehouse_id,
        dispatched_by=current_user.id,
        transfer_date=trf_date,
        dispatched_at=datetime.now(),
        lot_size=(payload.lot_size or "").strip() or None,
        driver_name=payload.driver_name,
        vehicle_plate=payload.vehicle_plate,
        notes=payload.notes,
        status="IN_TRANSIT",
    )
    db.add(transfer)
    db.flush()

    _populate_transfer_items(db, transfer, wh_id, payload.items)

    db.flush()
    _resync_arrival_reconciliation(db, wh_id, [trf_date])
    db.commit()
    db.refresh(transfer)
    return {
        "status": "success",
        "transfer_number": trf_num,
        "transfer_id": transfer.id,
        "message": "Transfer dispatched successfully!",
        "transfer": _serialize_transfer(transfer, wh_id),
    }


@router.put("/transfers/{transfer_id}")
def update_transfer(
    transfer_id: int,
    payload: TransferUpdate,
    current_user: User = Depends(require_permission("TRANSFERS", "EDIT_OWN")),
    db: Session = Depends(get_db)
):
    transfer = db.query(Transfer).filter(Transfer.id == transfer_id).first()
    if not transfer:
        raise HTTPException(status_code=404, detail="Transfer not found")

    is_super_admin = current_user.role.code == "SUPER_ADMIN"
    is_initiating_manager = (
        current_user.role.code == "SUPERVISOR"
        and current_user.warehouse_id == transfer.from_warehouse_id
    )
    if not (is_super_admin or is_initiating_manager):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the initiating warehouse manager or Super Admin can edit this transfer."
        )

    if transfer.status != "IN_TRANSIT":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Transfer is already approved by the receiving warehouse and is locked against edits."
        )

    if payload.to_warehouse_id == transfer.from_warehouse_id:
        raise HTTPException(status_code=400, detail="Source and destination warehouse cannot be the same")

    if not payload.items:
        raise HTTPException(status_code=400, detail="At least one transfer item is required.")

    old_date = transfer.transfer_date
    new_date = payload.transfer_date or old_date
    existing_prod_ids = {i.product_id for i in transfer.items if i.product_id}

    transfer.to_warehouse_id = payload.to_warehouse_id
    transfer.transfer_date = new_date
    transfer.lot_size = (payload.lot_size or "").strip() or None
    if payload.driver_name is not None:
        transfer.driver_name = payload.driver_name
    if payload.vehicle_plate is not None:
        transfer.vehicle_plate = payload.vehicle_plate
    if payload.notes is not None:
        transfer.notes = payload.notes

    # Clear existing items and flush BEFORE FEFO allocation so prior quantities are freed first
    transfer.items.clear()
    db.flush()

    added_count = _populate_transfer_items(
        db,
        transfer,
        transfer.from_warehouse_id,
        payload.items,
        allow_existing_product_ids=existing_prod_ids,
    )
    if added_count == 0:
        raise HTTPException(status_code=400, detail="At least one valid medicine or gift item is required.")

    db.flush()
    _resync_arrival_reconciliation(db, transfer.from_warehouse_id, [old_date, new_date])
    db.commit()
    db.refresh(transfer)
    return {
        "status": "success",
        "transfer_id": transfer.id,
        "transfer_number": transfer.transfer_number,
        "message": f"Transfer {transfer.transfer_number} updated successfully!",
        "transfer": _serialize_transfer(transfer, current_user.warehouse_id or transfer.from_warehouse_id),
    }


@router.post("/transfers/{transfer_id}/approve")
def approve_transfer(
    transfer_id: int,
    payload: Optional[TransferVerifyApproveRequest] = Body(default=None),
    current_user: User = Depends(require_permission("TRANSFERS", "APPROVE")),
    db: Session = Depends(get_db)
):
    transfer = db.query(Transfer).filter(Transfer.id == transfer_id).first()
    if not transfer:
        raise HTTPException(status_code=404, detail="Transfer not found")

    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        if transfer.to_warehouse_id != current_user.warehouse_id:
            raise HTTPException(status_code=403, detail="Only the receiving warehouse supervisor can approve this transfer")

    if transfer.status == "APPROVED":
        raise HTTPException(status_code=400, detail="Transfer has already been approved")

    item_inputs = {it.item_id: it for it in (payload.items or [])} if payload and payload.items else {}
    any_mismatch = False

    for item in transfer.items:
        cat = getattr(item, "item_category", None) or "MEDICINE"
        packing = max(1, int(getattr(item, "carton_packing", 1) or 1))
        sent_ctns = int(getattr(item, "cartons_dispatched", 0) or 0)
        sent_loose = int(getattr(item, "sent_loose_qty", 0) or 0)
        sent_units = int(item.dispatched_qty or 0)

        if item.id in item_inputs:
            inp = item_inputs[item.id]
            rec_ctns = max(0, int(inp.received_cartons or 0))
            rec_loose = max(0, int(inp.received_loose_qty or 0))
            rec_units = (rec_ctns * packing + rec_loose) if cat == "MEDICINE" else (rec_ctns + rec_loose)
        else:
            rec_ctns = sent_ctns
            rec_loose = sent_loose
            rec_units = sent_units

        variance = rec_units - sent_units
        if variance == 0:
            v_status = "MATCHED"
        elif variance < 0:
            v_status = "SHORTAGE"
            any_mismatch = True
        else:
            v_status = "SURPLUS"
            any_mismatch = True

        item.received_cartons = rec_ctns
        item.received_loose_qty = rec_loose
        item.received_qty = rec_units
        item.variance_units = variance
        item.verification_status = v_status

    clean_notes = (payload.verification_notes or "").strip() if payload and payload.verification_notes else ""
    if any_mismatch and len(clean_notes) < 3:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Approver comments are required when verified received quantities do not match dispatched quantities."
        )

    now_local = datetime.now()
    transfer.status = "APPROVED"
    transfer.approved_by = current_user.id
    transfer.approved_at = now_local
    transfer.verified_by = current_user.id
    transfer.verified_at = now_local
    transfer.verification_status = "DISCREPANCY" if any_mismatch else "MATCHED"
    transfer.verification_notes = clean_notes or None
    db.flush()

    _resync_arrival_reconciliation(
        db,
        transfer.to_warehouse_id,
        [transfer.transfer_date, now_local.date()],
    )

    db.commit()
    db.refresh(transfer)
    return {
        "status": "success",
        "verification_status": transfer.verification_status,
        "message": f"Transfer {transfer.transfer_number} verified & approved ({transfer.verification_status})!",
        "transfer": _serialize_transfer(transfer, current_user.warehouse_id),
    }
