import calendar
from datetime import date, timedelta
from typing import Optional, List, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import func
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import (
    User, DailyReconciliationRecord, InventorySession, ShipmentArrivalItem,
    ShipmentArrival, Product, Transfer, TransferItem, Warehouse
)
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from app.services.fefo_service import calculate_warehouse_fefo_state

router = APIRouter(prefix="/alerts", tags=["Quality & Alerts"])


def add_months(base_date: date, months: int) -> date:
    """Adds calendar months to base_date (clamping to month end)."""
    month_idx = base_date.month - 1 + months
    year = base_date.year + month_idx // 12
    month = month_idx % 12 + 1
    day = min(base_date.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def resolve_warehouse_scope(
    warehouse_id: Optional[str],
    current_user: User,
    db: Session,
) -> Tuple[List[Warehouse], bool]:
    """
    Resolves either all active warehouses (when Admin selects 'ALL' / None)
    or a single target warehouse. Non-admins stay pinned to their branch.
    """
    role_code = current_user.role.code if current_user.role else ""
    is_admin = role_code in ["SUPER_ADMIN", "HQ_ADMIN"]

    if is_admin:
        raw = str(warehouse_id or "").strip().upper()
        if not raw or raw == "ALL" or raw == "0":
            whs = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
            return whs, True
        try:
            wh_int = int(raw)
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid warehouse_id '{warehouse_id}'")
        wh = db.query(Warehouse).filter(Warehouse.id == wh_int, Warehouse.is_active == True).first()
        if not wh:
            raise HTTPException(status_code=404, detail="Warehouse not found")
        return [wh], False

    wh_id = current_user.warehouse_id or 1
    wh = db.query(Warehouse).filter(Warehouse.id == wh_id).first()
    return ([wh] if wh else []), False


def _classify_expiry_tier(exp_date: date, today: date) -> str:
    """Classifies expiry into 3-month (Red), 6-month (Orange), or 8-month (Yellow) urgency tiers."""
    if exp_date <= add_months(today, 3):
        return "RED_3M"
    if exp_date <= add_months(today, 6):
        return "ORANGE_6M"
    return "YELLOW_8M"


def calculate_warehouse_fefo_batches(
    db: Session,
    warehouse_id: int,
    days_threshold: Optional[int] = None,
    include_depleted: bool = False,
    months: Optional[int] = None,
    warehouse_obj: Optional[Warehouse] = None,
) -> List[dict]:
    """
    Computes real-time remaining physical stock for each pharmaceutical batch
    using First-Expired, First-Out (FEFO) dynamic depletion via shared fefo_service.
    Supports either calendar `months` (8/6/3) or `days_threshold`.
    """
    today = date.today()
    if months is not None:
        limit_date = add_months(today, int(months))
    else:
        limit_date = today + timedelta(days=int(days_threshold if days_threshold is not None else 240))

    if warehouse_obj is None:
        warehouse_obj = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first()
    wh_name = warehouse_obj.name if warehouse_obj else f"Warehouse {warehouse_id}"
    wh_code = warehouse_obj.code if warehouse_obj else ""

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
                tier = _classify_expiry_tier(exp_d, today)
                result.append({
                    "id": b["id"],
                    "product_id": prod_id,
                    "warehouse_id": warehouse_id,
                    "warehouse_code": wh_code,
                    "warehouse_name": wh_name,
                    "sku": b["sku"],
                    "product_name": b["product_name"],
                    "category": b["category"],
                    "batch_number": b["batch_number"],
                    "expiry_date": exp_str,
                    "days_remaining": b["days_remaining"],
                    "urgency": b["urgency"],
                    "expiry_tier": tier,
                    "initial_units": b["initial_units"],
                    "depleted_units": b["depleted_units"],
                    "remaining_units": b["remaining_units"],
                    "cartons": b["remaining_cartons"],
                    "loose_units": b["loose_units"],
                    "units": b["remaining_units"],
                    "value_usd": b["value_usd"],
                    "source": b["source"],
                })
    result.sort(key=lambda x: (x["days_remaining"], x["sku"], x["warehouse_id"]))
    return result


@router.get("/differences")
def get_product_differences(
    warehouse_id: Optional[str] = None,
    current_user: User = Depends(require_permission("PRODUCT_DIFFERENCES", "VIEW")),
    db: Session = Depends(get_db)
):
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)
    today = date.today()
    result = []
    by_warehouse = []

    for wh in warehouses:
        session = get_or_create_session(db, wh.id, today)
        if session.status != "INVENTORY_DONE":
            sync_session_calculations(db, session)

        records = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(
                DailyReconciliationRecord.session_id == session.id,
                DailyReconciliationRecord.difference != 0,
            )
            .all()
        )
        fefo_map = calculate_warehouse_fefo_state(db, wh.id, include_depleted=False, include_undated=False)

        wh_items_count = 0
        wh_net_diff = 0
        for r in records:
            price = float(r.product.unit_price or 0) if r.product else 0.0
            impact = r.difference * price
            var_pct = round((r.difference / r.required_stock * 100), 2) if r.required_stock else 0
            wh_items_count += 1
            wh_net_diff += int(r.difference or 0)

            result.append({
                "record_id": r.id,
                "warehouse_id": wh.id,
                "warehouse_code": wh.code,
                "warehouse_name": wh.name,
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

        by_warehouse.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "discrepancy_count": wh_items_count,
            "net_difference": wh_net_diff,
        })

    result.sort(key=lambda x: (-abs(int(x["difference"] or 0)), x["product_name"], x["warehouse_id"]))

    return {
        "is_consolidated": is_consolidated,
        "warehouse_name": (
            "All Warehouses (Consolidated)"
            if is_consolidated
            else (warehouses[0].name if warehouses else "Warehouse")
        ),
        "total_discrepancies": len(result),
        "by_warehouse": by_warehouse,
        "items": result,
    }


@router.get("/near-expiry")
def get_near_expiry_goods(
    days_threshold: Optional[int] = None,
    months: Optional[int] = None,
    warehouse_id: Optional[str] = None,
    include_depleted: bool = False,
    current_user: User = Depends(require_permission("NEAR_EXPIRY", "VIEW")),
    db: Session = Depends(get_db)
):
    warehouses, is_consolidated = resolve_warehouse_scope(warehouse_id, current_user, db)
    if months is None and days_threshold is None:
        months = 8

    all_items = []
    by_warehouse = []
    for wh in warehouses:
        wh_items = calculate_warehouse_fefo_batches(
            db,
            wh.id,
            days_threshold=days_threshold,
            include_depleted=include_depleted,
            months=months,
            warehouse_obj=wh,
        )
        all_items.extend(wh_items)
        by_warehouse.append({
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "total_batches": len(wh_items),
            "red_3m": sum(1 for i in wh_items if i["expiry_tier"] == "RED_3M"),
            "orange_6m": sum(1 for i in wh_items if i["expiry_tier"] == "ORANGE_6M"),
            "yellow_8m": sum(1 for i in wh_items if i["expiry_tier"] == "YELLOW_8M"),
            "items": wh_items,
        })

    all_items.sort(key=lambda x: (x["days_remaining"], x["sku"], x["warehouse_id"]))

    return {
        "is_consolidated": is_consolidated,
        "warehouse_id": None if is_consolidated else (warehouses[0].id if warehouses else None),
        "warehouse_name": (
            "All Warehouses (Consolidated)"
            if is_consolidated
            else (warehouses[0].name if warehouses else "Warehouse")
        ),
        "months": months,
        "days_threshold": days_threshold,
        "total_batches": len(all_items),
        "tier_counts": {
            "red_3m": sum(1 for i in all_items if i["expiry_tier"] == "RED_3M"),
            "orange_6m": sum(1 for i in all_items if i["expiry_tier"] == "ORANGE_6M"),
            "yellow_8m": sum(1 for i in all_items if i["expiry_tier"] == "YELLOW_8M"),
            "total": len(all_items),
        },
        "by_warehouse": by_warehouse,
        "items": all_items,
    }
