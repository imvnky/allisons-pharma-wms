from datetime import date
from fastapi import APIRouter, Depends, HTTPException, status
from starlette.requests import Request
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import User, PhysicalCount, Product, InventorySession, MonthlyInventoryCycle
from app.schemas.dto import CountSubmission
from app.api.v1.reconciliation import get_or_create_session
from app.services.fefo_service import calculate_warehouse_fefo_state, get_counting_carryover_expiries

router = APIRouter(prefix="/counts", tags=["Stock Counting"])

@router.post("/submit")
def submit_physical_count(
    payload: CountSubmission,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if not current_user.warehouse_id:
        raise HTTPException(status_code=400, detail="User must be assigned to a warehouse to submit counts")

    # Verify role permissions
    if payload.count_type == "CARTON" and current_user.role.code not in ["CARTON_STAFF", "SUPERVISOR", "SUPER_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Carton Staff or Supervisor can log carton counts")
    if payload.count_type == "LOOSE" and current_user.role.code not in ["LOOSE_STAFF", "SUPERVISOR", "SUPER_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Loose Staff or Supervisor can log loose counts")
    if payload.count_type == "DISPLAY" and current_user.role.code not in ["DISPLAY_STAFF", "SUPERVISOR", "SUPER_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Display Staff or Supervisor can log display counts")

    product = db.query(Product).filter(Product.id == payload.product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")
    if not product.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Product '{product.name}' is discontinued and disabled for selection."
        )

    # Monthly Physical Inventory Toggle Guard: Floor counting is only allowed when Super Admin starts Monthly Inventory
    active_cycle = db.query(MonthlyInventoryCycle).filter(
        MonthlyInventoryCycle.warehouse_id == current_user.warehouse_id,
        MonthlyInventoryCycle.status == "ACTIVE"
    ).order_by(MonthlyInventoryCycle.started_at.desc()).first()

    if not active_cycle:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Monthly Physical Inventory is currently CLOSED. Ask Super Admin to start the Monthly Inventory cycle before submitting counts."
        )

    session = get_or_create_session(db, current_user.warehouse_id, date.today())
    if session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot submit counts: Today's inventory session has already been finalized by the supervisor."
        )

    # Extract correlation trace ID
    req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
    is_medicine = (product.product_type or "Medicines") != "Promotional Articles"

    if payload.entries and len(payload.entries) > 0:
        entry_rows = payload.entries
        if payload.count_type in ("CARTON", "LOOSE") and is_medicine:
            for idx, en in enumerate(entry_rows, start=1):
                if en.expiry_date is None:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Row #{idx}: Expiry date is mandatory for {payload.count_type.lower()} counts."
                    )
    else:
        if payload.quantity is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Quantity is required."
            )
        entry_rows = [type("SingleEntry", (), {"quantity": payload.quantity, "expiry_date": payload.expiry_date})()]

    created_entries = []
    for en in entry_rows:
        qty_val = max(0, int(en.quantity or 0))
        c_entry = PhysicalCount(
            session_id=session.id,
            monthly_cycle_id=active_cycle.id,
            product_id=product.id,
            submitted_by=current_user.id,
            count_type=payload.count_type,
            quantity=qty_val,
            expiry_date=en.expiry_date if payload.count_type in ("CARTON", "LOOSE") else None,
            change_reason_key=payload.change_reason_key,
            request_id=req_id
        )
        db.add(c_entry)
        db.flush()
        c_entry.ticket_number = f"CNT-2026-{c_entry.id:04d}"
        created_entries.append(c_entry)

    db.commit()
    for ce in created_entries:
        db.refresh(ce)

    first_entry = created_entries[0]
    total_qty = sum(ce.quantity for ce in created_entries)

    return {
        "status": "success",
        "count_id": first_entry.id,
        "count_ids": [ce.id for ce in created_entries],
        "ticket_number": first_entry.ticket_number,
        "request_id": req_id,
        "product_name": product.name,
        "count_type": first_entry.count_type,
        "quantity": total_qty,
        "entries_logged": len(created_entries),
        "submitted_by": current_user.full_name
    }

@router.get("/my-submissions")
def get_my_submissions(
    count_type: str = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if not current_user.warehouse_id:
        return []

    session = get_or_create_session(db, current_user.warehouse_id, date.today())
    query = db.query(PhysicalCount).filter(
        PhysicalCount.session_id == session.id,
        PhysicalCount.submitted_by == current_user.id
    )

    if count_type:
        query = query.filter(PhysicalCount.count_type == count_type)

    submissions = query.order_by(PhysicalCount.created_at.desc()).all()
    fefo_map = calculate_warehouse_fefo_state(db, current_user.warehouse_id, include_depleted=False, include_undated=False)

    return [
        {
            "id": s.id,
            "product_id": s.product_id,
            "sku": s.product.sku,
            "product_name": s.product.name,
            "category": s.product.category,
            "units_per_carton": s.product.units_per_carton,
            "count_type": s.count_type,
            "quantity": s.quantity,
            "expiry_date": str(s.expiry_date) if getattr(s, "expiry_date", None) else "",
            "change_reason": s.change_reason_key,
            "ticket_number": getattr(s, "ticket_number", None) or f"CNT-2026-{s.id:04d}",
            "request_id": getattr(s, "request_id", None) or "",
            "created_at": s.created_at.strftime("%H:%M:%S") if s.created_at else "",
            "submitted_at": s.created_at.strftime("%H:%M:%S") if s.created_at else "",
            "expiry_lots": fefo_map.get(s.product_id, []),
        }
        for s in submissions
    ]

@router.put("/{count_id}")
def update_physical_count(
    count_id: int,
    payload: CountSubmission,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    count_entry = db.query(PhysicalCount).filter(PhysicalCount.id == count_id).first()
    if not count_entry:
        raise HTTPException(status_code=404, detail="Count submission not found")

    if count_entry.session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot modify count: Today's inventory session is finalized."
        )

    # Staff can only edit their own submissions unless Super Admin / Supervisor
    if current_user.role.code not in ["SUPER_ADMIN", "SUPERVISOR"] and count_entry.submitted_by != current_user.id:
        raise HTTPException(status_code=403, detail="Cannot edit another staff member's count submission")

    if payload.quantity is not None:
        count_entry.quantity = max(0, payload.quantity)
    if payload.expiry_date is not None:
        count_entry.expiry_date = payload.expiry_date
    if payload.change_reason_key:
        count_entry.change_reason_key = payload.change_reason_key

    db.commit()
    db.refresh(count_entry)

    return {
        "status": "success",
        "count_id": count_entry.id,
        "quantity": count_entry.quantity,
        "change_reason": count_entry.change_reason_key
    }

@router.delete("/{count_id}")
def delete_physical_count(
    count_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    count_entry = db.query(PhysicalCount).filter(PhysicalCount.id == count_id).first()
    if not count_entry:
        raise HTTPException(status_code=404, detail="Count submission not found")

    if count_entry.session.status == "INVENTORY_DONE":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete count: Today's inventory session is finalized."
        )

    if current_user.role.code not in ["SUPER_ADMIN", "SUPERVISOR"] and count_entry.submitted_by != current_user.id:
        raise HTTPException(status_code=403, detail="Cannot delete another staff member's count submission")

    db.delete(count_entry)
    db.commit()

    return {"status": "success", "message": "Count entry deleted successfully"}

@router.get("/cycle-status")
def get_counting_cycle_status(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if not current_user.warehouse_id:
        active_any = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.status == "ACTIVE"
        ).first()
        return {
            "is_open": active_any is not None,
            "cycle_code": active_any.cycle_code if active_any else None,
            "cycle_month": active_any.cycle_month if active_any else None,
        }

    active_cycle = db.query(MonthlyInventoryCycle).filter(
        MonthlyInventoryCycle.warehouse_id == current_user.warehouse_id,
        MonthlyInventoryCycle.status == "ACTIVE"
    ).order_by(MonthlyInventoryCycle.started_at.desc()).first()

    return {
        "is_open": active_cycle is not None,
        "cycle_id": active_cycle.id if active_cycle else None,
        "cycle_code": active_cycle.cycle_code if active_cycle else None,
        "cycle_month": active_cycle.cycle_month if active_cycle else None,
        "started_at": str(active_cycle.started_at) if active_cycle else None
    }

@router.get("/products")
def get_counting_products(
    category: str = None,
    count_type: str = "CARTON",
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    query = db.query(Product).filter(Product.is_active == True)
    if category and category != "All":
        query = query.filter(Product.category == category)
    products = query.order_by(Product.name).all()
    wh_id = current_user.warehouse_id
    fefo_map = (
        calculate_warehouse_fefo_state(db, wh_id, include_depleted=False, include_undated=False)
        if wh_id
        else {}
    )
    carryover_map = (
        get_counting_carryover_expiries(db, wh_id, count_type=count_type)
        if wh_id
        else {}
    )

    return [
        {
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "product_type": p.product_type or "Medicines",
            "category": p.category,
            "units_per_carton": p.units_per_carton,
            "unit_of_measure": p.unit_of_measure,
            "expiry_lots": fefo_map.get(p.id, []),
            "prefill_expiries": (carryover_map.get(p.id) or {}).get("prefill_expiries", []),
            "expiry_options": (carryover_map.get(p.id) or {}).get("expiry_options", fefo_map.get(p.id, [])),
        }
        for p in products
    ]

