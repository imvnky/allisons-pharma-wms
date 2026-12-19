from datetime import date, timedelta
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, DailyReconciliationRecord, InventorySession, ShipmentArrivalItem,
    ShipmentArrival, Product, Transfer, TransferItem, Warehouse
)
from app.api.v1.reconciliation import get_or_create_session
from app.services.fefo_service import calculate_warehouse_fefo_state

router = APIRouter(prefix="/alerts", tags=["Quality & Alerts"])


def calculate_warehouse_fefo_batches(
    db: Session,
    warehouse_id: int,
    days_threshold: int = 90,
    include_depleted: bool = False
) -> List[dict]:
    """
    Computes real-time remaining physical stock for each pharmaceutical batch
    using First-Expired, First-Out (FEFO) dynamic depletion via shared fefo_service.
    """
    today = date.today()
    limit_date = today + timedelta(days=days_threshold)
    state_by_prod = calculate_warehouse_fefo_state(
        db,
        warehouse_id,
        include_depleted=include_depleted,
        include_undated=False,
        fallback_transfer_expiry=True,
    )
    result = []
    for prod_id, lots in state_by_prod.items():
        for b in lots:
            exp_str = b.get("expiry_date")
            if not exp_str:
                continue
            exp_d = date.fromisoformat(exp_str)
            if exp_d <= limit_date:
                result.append({
                    "id": b["id"],
                    "sku": b["sku"],
                    "product_name": b["product_name"],
                    "category": b["category"],
                    "batch_number": b["batch_number"],
                    "expiry_date": exp_str,
                    "days_remaining": b["days_remaining"],
                    "urgency": b["urgency"],
                    "initial_units": b["initial_units"],
                    "depleted_units": b["depleted_units"],
                    "remaining_units": b["remaining_units"],
                    "cartons": b["remaining_cartons"],
                    "loose_units": b["loose_units"],
                    "units": b["remaining_units"],
                    "value_usd": b["value_usd"],
                    "source": b["source"],
                })
    result.sort(key=lambda x: (x["days_remaining"], x["sku"]))
    return result


@router.get("/differences")
def get_product_differences(
    warehouse_id: Optional[int] = None,
    current_user: User = Depends(require_permission("PRODUCT_DIFFERENCES", "VIEW")),
    db: Session = Depends(get_db)
):
    wh_id = (
        warehouse_id
        if (current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"] and warehouse_id)
        else current_user.warehouse_id
    )
    if not wh_id:
        wh_id = 1 # default to Mulemba if HQ

    session = get_or_create_session(db, wh_id, date.today())
    
    # Filter strictly for difference != 0
    records = db.query(DailyReconciliationRecord).filter(
        DailyReconciliationRecord.session_id == session.id,
        DailyReconciliationRecord.difference != 0
    ).all()

    fefo_map = calculate_warehouse_fefo_state(db, wh_id, include_depleted=False, include_undated=False)

    result = []
    for r in records:
        price = float(r.product.unit_price or 0)
        impact = r.difference * price
        var_pct = round((r.difference / r.required_stock * 100), 2) if r.required_stock else 0

        result.append({
            "record_id": r.id,
            "product_id": r.product.id,
            "sku": r.product.sku,
            "product_name": r.product.name,
            "category": r.product.category,
            "required_stock": r.required_stock,
            "physical_stock": r.physical_stock,
            "difference": r.difference,
            "variance_pct": var_pct,
            "financial_impact_usd": impact,
            "remarks": r.remarks or "Remarks pending",
            "status": "Documented" if r.remarks else "Pending Review",
            "expiry_lots": fefo_map.get(r.product.id, []),
        })

    return {
        "warehouse_name": session.warehouse.name,
        "total_discrepancies": len(result),
        "items": result
    }


@router.get("/near-expiry")
def get_near_expiry_goods(
    days_threshold: int = 90,
    warehouse_id: Optional[int] = None,
    include_depleted: bool = False,
    current_user: User = Depends(require_permission("NEAR_EXPIRY", "VIEW")),
    db: Session = Depends(get_db)
):
    wh_id = warehouse_id if (current_user.role.code in ["SUPER_ADMIN", "HQ_ADMIN"] and warehouse_id) else current_user.warehouse_id
    if not wh_id:
        wh_id = 1

    wh = db.query(Warehouse).filter(Warehouse.id == wh_id).first()
    items = calculate_warehouse_fefo_batches(db, wh_id, days_threshold, include_depleted)

    return {
        "warehouse_id": wh_id,
        "warehouse_name": wh.name if wh else "Warehouse",
        "days_threshold": days_threshold,
        "total_batches": len(items),
        "items": items
    }
