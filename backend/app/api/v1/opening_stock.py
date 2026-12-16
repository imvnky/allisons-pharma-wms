from datetime import date, datetime
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy.sql import func

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import (
    User, Warehouse, Product, ProductCodeAlias, WarehouseOpeningStock,
    WarehouseOpeningStockLot, WarehouseOpeningStockAuditLog, InventorySession,
    DailyReconciliationRecord, MonthlyInventoryCycle, MonthlyInventoryItem, PhysicalCount
)
from app.schemas.dto import OpeningStockSaveRequest, OpeningStockUnlockRequest
from app.api.v1.reconciliation import get_or_create_session, recalculate_record
from app.api.v1.inventory_cycles import _recalc_monthly_item
from app.services.excel_sales_parser import _normalize_text, _read_excel_rows, _find_col

router = APIRouter(prefix="/opening-stock", tags=["Initial Opening Stock Setup"])


def _require_super_admin(current_user: User):
    if not current_user or not current_user.role or current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Super Admin can configure or lock initial warehouse opening stock."
        )


def _compute_total_units(
    cartons: int, loose: int, display: int, units_per_carton: int, direct_total: Optional[int]
) -> int:
    if direct_total is not None and int(direct_total) >= 0 and (int(cartons or 0) == 0 and int(loose or 0) == 0 and int(display or 0) == 0):
        return max(0, int(direct_total))
    c = max(0, int(cartons or 0))
    l = max(0, int(loose or 0))
    d = max(0, int(display or 0))
    if direct_total is not None and int(direct_total) > 0:
        return max(0, int(direct_total))
    if c > 0 or l > 0 or d > 0:
        return (c * max(1, int(units_per_carton or 1))) + l + d
    return 0


def _parse_optional_date(val: Any) -> Optional[date]:
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    # Excel numeric serial date fallback (e.g. xlrd .xls dates)
    if isinstance(val, (int, float)) and val > 20000:
        try:
            from datetime import timedelta
            return date(1899, 12, 30) + timedelta(days=int(val))
        except Exception:
            pass
    s = str(val).strip()
    if not s or s in ("—", "-", "N/A", "null", "None"):
        return None
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%m/%d/%Y"):
        try:
            return datetime.strptime(s[:10], fmt).date()
        except ValueError:
            continue
    return None


def _build_opening_snapshot(
    opening_date: Optional[date],
    opening_map: Dict[int, WarehouseOpeningStock],
    product_map: Dict[int, Product],
    lots_map: Optional[Dict[int, List[WarehouseOpeningStockLot]]] = None,
) -> Dict[str, Any]:
    sku_totals: Dict[str, Any] = {}
    for pid, row in opening_map.items():
        prod = product_map.get(pid)
        p_lots = (lots_map or {}).get(pid, [])
        lot_list = [
            {
                "batch_number": l.batch_number or "",
                "expiry_date": str(l.expiry_date) if l.expiry_date else None,
                "total_units": int(l.total_units or 0),
            }
            for l in p_lots
            if int(l.total_units or 0) > 0
        ]
        lot_list.sort(key=lambda x: (x["expiry_date"] or "9999-12-31", x["batch_number"]))
        row_exp = str(row.expiry_date) if getattr(row, "expiry_date", None) else None
        if prod and (row.total_units > 0 or row_exp or lot_list):
            sku_totals[prod.sku] = {
                "product_id": pid,
                "product_name": prod.name,
                "total_units": row.total_units,
                "expiry_date": row_exp,
                "batch_number": getattr(row, "batch_number", None) or "",
                "lots": lot_list,
            }
    return {
        "opening_date": str(opening_date) if opening_date else None,
        "total_units": sum(r.total_units for r in opening_map.values()),
        "non_zero_skus": len(sku_totals),
        "sku_totals": sku_totals,
    }


def _compute_snapshot_diff(
    prev_snap: Optional[Dict[str, Any]],
    new_snap: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    if not prev_snap or not new_snap:
        return {"date_changed": False, "changed_items": []}
    prev_date = prev_snap.get("opening_date")
    new_date = new_snap.get("opening_date")
    prev_skus = prev_snap.get("sku_totals") or {}
    new_skus = new_snap.get("sku_totals") or {}
    all_skus = sorted(set(prev_skus.keys()) | set(new_skus.keys()))
    changed_items = []
    for sku in all_skus:
        old_obj = prev_skus.get(sku) or {}
        new_obj = new_skus.get(sku) or {}
        old_u = int(old_obj.get("total_units") or 0)
        new_u = int(new_obj.get("total_units") or 0)
        old_exp = old_obj.get("expiry_date")
        new_exp = new_obj.get("expiry_date")
        old_lots = old_obj.get("lots") or []
        new_lots = new_obj.get("lots") or []
        if old_u != new_u or old_exp != new_exp or old_lots != new_lots:
            name = (new_obj or old_obj).get("product_name") or sku
            changed_items.append({
                "sku": sku,
                "product_name": name,
                "old_units": old_u,
                "new_units": new_u,
                "delta": new_u - old_u,
                "old_expiry": old_exp,
                "new_expiry": new_exp,
                "expiry_changed": (old_exp != new_exp or old_lots != new_lots),
                "old_lots": old_lots,
                "new_lots": new_lots,
            })
    return {
        "date_changed": prev_date != new_date,
        "previous_date": prev_date,
        "new_date": new_date,
        "previous_total_units": int(prev_snap.get("total_units") or 0),
        "new_total_units": int(new_snap.get("total_units") or 0),
        "changed_items": changed_items,
    }


def _propagate_opening_stock_baselines(
    db: Session,
    warehouse_id: int,
    opening_date: date,
    opening_map: Dict[int, WarehouseOpeningStock],
    previous_opening_date: Optional[date] = None,
):
    """
    Applies locked Go-Live opening stock cleanly into:
      1) Clears stale baseline values on open sessions if opening_date moved forward.
      2) Daily Approx Summary session on opening_date + any open subsequent daily sessions.
      3) Any currently ACTIVE Monthly Physical Inventory cycle for this warehouse.
    """
    if previous_opening_date and previous_opening_date < opening_date:
        stale_sessions = db.query(InventorySession).filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date >= previous_opening_date,
            InventorySession.audit_date < opening_date,
        ).order_by(InventorySession.audit_date.asc()).all()
        for ss in stale_sessions:
            if ss.status == "INVENTORY_DONE":
                continue
            prior = db.query(InventorySession).filter(
                InventorySession.warehouse_id == warehouse_id,
                InventorySession.audit_date < ss.audit_date,
            ).order_by(InventorySession.audit_date.desc()).first()
            prior_recs = (
                {
                    r.product_id: r
                    for r in db.query(DailyReconciliationRecord).filter(
                        DailyReconciliationRecord.session_id == prior.id
                    ).all()
                }
                if prior
                else {}
            )
            stale_recs = db.query(DailyReconciliationRecord).filter(
                DailyReconciliationRecord.session_id == ss.id
            ).all()
            for sr in stale_recs:
                pr = prior_recs.get(sr.product_id)
                if pr:
                    has_phys = bool(pr.physical_stock > 0 or pr.carton_count > 0 or pr.loose_count > 0)
                    use_phys = bool(pr.is_physical_reset or (prior.status == "INVENTORY_DONE" and has_phys))
                    sr.opening_stock = pr.physical_stock if use_phys else pr.required_stock
                else:
                    sr.opening_stock = 0
                recalculate_record(sr, sr.product)

    base_session = get_or_create_session(db, warehouse_id, opening_date)
    if base_session.status != "INVENTORY_DONE":
        base_records = db.query(DailyReconciliationRecord).filter(
            DailyReconciliationRecord.session_id == base_session.id
        ).all()
        for r in base_records:
            entry = opening_map.get(r.product_id)
            if entry:
                r.opening_stock = entry.total_units
                if entry.display_qty > 0:
                    r.display_count = entry.display_qty
                recalculate_record(r, r.product)

    # Forward-propagate through any open daily sessions created after opening_date
    subsequent_sessions = db.query(InventorySession).filter(
        InventorySession.warehouse_id == warehouse_id,
        InventorySession.audit_date > opening_date,
    ).order_by(InventorySession.audit_date.asc()).all()

    prev_sess = base_session
    for next_sess in subsequent_sessions:
        if next_sess.status == "INVENTORY_DONE":
            prev_sess = next_sess
            continue

        prev_recs = {
            rec.product_id: rec
            for rec in db.query(DailyReconciliationRecord).filter(
                DailyReconciliationRecord.session_id == prev_sess.id
            ).all()
        }
        next_recs = db.query(DailyReconciliationRecord).filter(
            DailyReconciliationRecord.session_id == next_sess.id
        ).all()
        for nr in next_recs:
            pr = prev_recs.get(nr.product_id)
            if pr:
                has_phys = bool(pr.physical_stock > 0 or pr.carton_count > 0 or pr.loose_count > 0)
                use_phys = bool(pr.is_physical_reset or (prev_sess.status == "INVENTORY_DONE" and has_phys))
                nr.opening_stock = pr.physical_stock if use_phys else pr.required_stock
                recalculate_record(nr, nr.product)
        prev_sess = next_sess

    # Update active Monthly Physical Inventory cycle if one is open for this warehouse
    active_cycle = db.query(MonthlyInventoryCycle).filter(
        MonthlyInventoryCycle.warehouse_id == warehouse_id,
        MonthlyInventoryCycle.status == "ACTIVE",
    ).first()
    if active_cycle:
        m_items = db.query(MonthlyInventoryItem).filter(
            MonthlyInventoryItem.cycle_id == active_cycle.id
        ).all()
        for mi in m_items:
            entry = opening_map.get(mi.product_id)
            if entry:
                mi.opening_stock = entry.total_units
                has_floor_display = db.query(PhysicalCount).filter(
                    PhysicalCount.monthly_cycle_id == active_cycle.id,
                    PhysicalCount.product_id == mi.product_id,
                    PhysicalCount.count_type == "DISPLAY",
                ).first()
                if not has_floor_display and entry.display_qty > 0:
                    mi.display_count = entry.display_qty
                _recalc_monthly_item(mi, mi.product)


@router.get("/status")
def get_opening_stock_status(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    _require_super_admin(current_user)

    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
    total_active_products = db.query(Product).filter(Product.is_active == True).count()

    wh_list = []
    for w in warehouses:
        entries = db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == w.id
        ).all()
        entered_count = len(entries)
        total_units = sum(e.total_units for e in entries)
        finalized_daily = db.query(InventorySession).filter(
            InventorySession.warehouse_id == w.id,
            InventorySession.status == "INVENTORY_DONE",
        ).count()
        completed_monthly = db.query(MonthlyInventoryCycle).filter(
            MonthlyInventoryCycle.warehouse_id == w.id,
            MonthlyInventoryCycle.status == "COMPLETED",
        ).count()
        effective_date = getattr(w, "opening_stock_date", None)
        if not effective_date and entries:
            effective_date = entries[0].opening_date

        wh_list.append({
            "warehouse_id": w.id,
            "warehouse_code": w.code,
            "warehouse_name": w.name,
            "opening_stock_locked": bool(getattr(w, "opening_stock_locked", False)),
            "opening_stock_date": str(effective_date) if effective_date else None,
            "locked_by_name": w.opening_locker.full_name if getattr(w, "opening_locker", None) else None,
            "locked_at": str(w.opening_stock_locked_at) if getattr(w, "opening_stock_locked_at", None) else None,
            "opening_stock_amended": bool(getattr(w, "opening_stock_amended", False)),
            "opening_stock_edit_count": int(getattr(w, "opening_stock_edit_count", 0) or 0),
            "last_unlocked_by_name": w.opening_unlocker.full_name if getattr(w, "opening_unlocker", None) else None,
            "last_unlocked_at": str(w.opening_stock_last_unlocked_at) if getattr(w, "opening_stock_last_unlocked_at", None) else None,
            "last_unlock_reason": getattr(w, "opening_stock_last_unlock_reason", None),
            "total_active_products": total_active_products,
            "entered_products_count": entered_count,
            "total_opening_units": total_units,
            "finalized_daily_count": finalized_daily,
            "completed_monthly_count": completed_monthly,
            "has_finalized_history": (finalized_daily + completed_monthly) > 0,
        })

    return {
        "warehouses": wh_list,
        "all_warehouses_locked": bool(wh_list) and all(w["opening_stock_locked"] for w in wh_list),
    }


@router.get("/{warehouse_id}")
def get_warehouse_opening_stock(
    warehouse_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    _require_super_admin(current_user)

    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")

    products = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc()).all()
    saved_rows = {
        row.product_id: row
        for row in db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == warehouse_id
        ).all()
    }
    saved_lots_map: Dict[int, List[WarehouseOpeningStockLot]] = {}
    for lot in db.query(WarehouseOpeningStockLot).filter(
        WarehouseOpeningStockLot.warehouse_id == warehouse_id
    ).order_by(WarehouseOpeningStockLot.expiry_date.asc().nullslast(), WarehouseOpeningStockLot.id.asc()).all():
        saved_lots_map.setdefault(lot.product_id, []).append(lot)

    items = []
    for p in products:
        row = saved_rows.get(p.id)
        p_lots = saved_lots_map.get(p.id, [])
        serialized_lots = [
            {
                "batch_number": l.batch_number or "",
                "expiry_date": str(l.expiry_date) if l.expiry_date else "",
                "total_units": int(l.total_units or 0),
                "remarks": l.remarks or "",
            }
            for l in p_lots
        ]
        eff_exp = None
        if serialized_lots:
            dated = [l["expiry_date"] for l in serialized_lots if l["expiry_date"]]
            eff_exp = min(dated) if dated else None
        elif row and getattr(row, "expiry_date", None):
            eff_exp = str(row.expiry_date)

        items.append({
            "product_id": p.id,
            "sku": p.sku,
            "product_name": p.name,
            "product_type": p.product_type or "Medicines",
            "category": p.category or "",
            "units_per_carton": p.units_per_carton or 1,
            "carton_qty": row.carton_qty if row else 0,
            "loose_qty": row.loose_qty if row else 0,
            "display_qty": row.display_qty if row else 0,
            "total_units": row.total_units if row else 0,
            "batch_number": (getattr(row, "batch_number", None) or "") if row else "",
            "expiry_date": eff_exp or "",
            "lots": serialized_lots,
            "remarks": (row.remarks or "") if row else "",
            "has_entry": row is not None,
        })

    finalized_daily = db.query(InventorySession).filter(
        InventorySession.warehouse_id == wh.id,
        InventorySession.status == "INVENTORY_DONE",
    ).count()
    completed_monthly = db.query(MonthlyInventoryCycle).filter(
        MonthlyInventoryCycle.warehouse_id == wh.id,
        MonthlyInventoryCycle.status == "COMPLETED",
    ).count()

    effective_date = getattr(wh, "opening_stock_date", None)
    if not effective_date and saved_rows:
        effective_date = next(iter(saved_rows.values())).opening_date

    raw_logs = db.query(WarehouseOpeningStockAuditLog).filter(
        WarehouseOpeningStockAuditLog.warehouse_id == wh.id
    ).order_by(WarehouseOpeningStockAuditLog.id.desc()).limit(25).all()

    audit_logs = []
    for lg in raw_logs:
        audit_logs.append({
            "id": lg.id,
            "action": lg.action,
            "actor_name": lg.actor.full_name if lg.actor else "Super Admin",
            "performed_at": str(lg.performed_at) if lg.performed_at else None,
            "reason": lg.reason or "",
            "previous_snapshot": lg.previous_snapshot,
            "new_snapshot": lg.new_snapshot,
            "diff": _compute_snapshot_diff(lg.previous_snapshot, lg.new_snapshot) if lg.action == "RECOMMIT_LOCK" else None,
        })

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "opening_stock_locked": bool(getattr(wh, "opening_stock_locked", False)),
            "opening_stock_date": str(effective_date) if effective_date else str(date.today()),
            "locked_by_name": wh.opening_locker.full_name if getattr(wh, "opening_locker", None) else None,
            "locked_at": str(wh.opening_stock_locked_at) if getattr(wh, "opening_stock_locked_at", None) else None,
            "opening_stock_amended": bool(getattr(wh, "opening_stock_amended", False)),
            "opening_stock_edit_count": int(getattr(wh, "opening_stock_edit_count", 0) or 0),
            "last_unlocked_by_name": wh.opening_unlocker.full_name if getattr(wh, "opening_unlocker", None) else None,
            "last_unlocked_at": str(wh.opening_stock_last_unlocked_at) if getattr(wh, "opening_stock_last_unlocked_at", None) else None,
            "last_unlock_reason": getattr(wh, "opening_stock_last_unlock_reason", None),
            "finalized_daily_count": finalized_daily,
            "completed_monthly_count": completed_monthly,
            "has_finalized_history": (finalized_daily + completed_monthly) > 0,
        },
        "items": items,
        "audit_logs": audit_logs,
    }


@router.post("/{warehouse_id}/unlock")
def unlock_warehouse_opening_stock(
    warehouse_id: int,
    payload: OpeningStockUnlockRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    _require_super_admin(current_user)

    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    if not getattr(wh, "opening_stock_locked", False):
        raise HTTPException(status_code=400, detail="Opening stock for this warehouse is not locked.")

    reason = (payload.reason or "").strip()
    if len(reason) < 5:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a valid audit reason (minimum 5 characters) to unlock opening stock."
        )

    products = db.query(Product).filter(Product.is_active == True).all()
    product_map = {p.id: p for p in products}
    existing_map = {
        row.product_id: row
        for row in db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == warehouse_id
        ).all()
    }
    unlock_lots_map: Dict[int, List[WarehouseOpeningStockLot]] = {}
    for lot in db.query(WarehouseOpeningStockLot).filter(
        WarehouseOpeningStockLot.warehouse_id == warehouse_id
    ).all():
        unlock_lots_map.setdefault(lot.product_id, []).append(lot)
    snap = _build_opening_snapshot(wh.opening_stock_date, existing_map, product_map, unlock_lots_map)

    db.add(WarehouseOpeningStockAuditLog(
        warehouse_id=wh.id,
        action="UNLOCK",
        performed_by=current_user.id,
        reason=reason[:255],
        previous_snapshot=snap,
        new_snapshot=None,
    ))

    wh.opening_stock_locked = False
    wh.opening_stock_last_unlocked_by = current_user.id
    wh.opening_stock_last_unlocked_at = func.now()
    wh.opening_stock_last_unlock_reason = reason[:255]
    db.commit()

    return {
        "status": "success",
        "locked": False,
        "warehouse_id": wh.id,
        "reason": reason[:255],
        "message": f"Opening stock unlocked for {wh.name}. Edit figures or baseline date, then click Commit & Lock.",
    }


@router.post("/{warehouse_id}/preview-excel")
async def preview_opening_stock_excel(
    warehouse_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    _require_super_admin(current_user)

    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    if getattr(wh, "opening_stock_locked", False):
        raise HTTPException(status_code=400, detail="Opening stock is already finalized and locked for this warehouse.")

    ext = (file.filename or "").lower().rsplit(".", 1)[-1]
    if ext not in ("xls", "xlsx"):
        raise HTTPException(status_code=400, detail="Only Excel files (.xls or .xlsx) are supported.")

    content = await file.read()
    try:
        raw_rows = _read_excel_rows(content, file.filename)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to read Excel file: {str(exc)}")

    if not raw_rows or len(raw_rows) < 2:
        raise HTTPException(status_code=400, detail="Excel file is empty or has no data rows.")

    import unicodedata

    def _clean_hdr(v: Any) -> str:
        s = unicodedata.normalize("NFKD", str(v or "")).encode("ascii", "ignore").decode("ascii")
        return s.strip().lower()

    header_idx = 0
    for r_idx in range(min(10, len(raw_rows))):
        row_str = " ".join(_clean_hdr(c) for c in raw_rows[r_idx])
        if ("sku" in row_str or "code" in row_str or "product" in row_str or "produto" in row_str) and (
            "unit" in row_str or "carton" in row_str or "opening" in row_str or "qtd" in row_str or "qty" in row_str or "caixa" in row_str or "unidad" in row_str
        ):
            header_idx = r_idx
            break

    headers = [_clean_hdr(c) for c in raw_rows[header_idx]]
    # Avoid confusing packing ratio columns ("Units/Carton", "Unid./Caixa") with quantities
    qty_headers = [
        "" if ("units/carton" in h or "unid./caixa" in h or "units_per_carton" in h or "units/ctn" in h) else h
        for h in headers
    ]
    sku_col = _find_col(headers, ["sku", "product code", "item code", "codigo", "code"])
    name_col = _find_col(headers, ["product name", "item description", "description", "nome do produto", "produto", "name"])
    carton_col = _find_col(qty_headers, ["cartons", "carton", "caixas", "ctns"])
    loose_col = _find_col(qty_headers, ["loose units", "loose", "avulso"])
    display_col = _find_col(qty_headers, ["display units", "display", "mostruario", "exposicao"])
    total_col = _find_col(qty_headers, ["total opening units", "total unidades abertura", "total units", "total unidades", "opening stock", "opening", "total", "qty", "quantity", "unidades"])
    batch_col = _find_col(headers, ["batch #", "batch", "lot / batch", "lote", "batch number"])
    expiry_col = _find_col(headers, ["expiry date", "data de validade", "validade", "expiry", "exp date", "exp"])
    remarks_col = _find_col(headers, ["remarks", "remark", "observacoes", "notes"])

    if sku_col == -1 and name_col == -1:
        raise HTTPException(status_code=400, detail="Could not detect 'SKU' or 'Product Name' column in Excel.")

    products = db.query(Product).filter(Product.is_active == True).all()
    sku_map = {p.sku.strip().upper(): p for p in products if p.sku}
    norm_name_map = {_normalize_text(p.name): p for p in products}

    # Load warehouse-scoped aliases first, then global aliases
    wh_aliases = db.query(ProductCodeAlias).filter(ProductCodeAlias.warehouse_id == warehouse_id).all()
    global_aliases = db.query(ProductCodeAlias).filter(ProductCodeAlias.warehouse_id.is_(None)).all()

    alias_code_map: Dict[str, Product] = {}
    alias_name_map: Dict[str, Product] = {}
    for a in global_aliases + wh_aliases:
        if not a.product or not a.product.is_active:
            continue
        if a.external_code:
            alias_code_map[a.external_code.strip().upper()] = a.product
        if a.external_name:
            alias_name_map[_normalize_text(a.external_name)] = a.product

    def _to_int(val: Any) -> int:
        try:
            return max(0, int(round(float(val or 0))))
        except (ValueError, TypeError):
            return 0

    matched_rows = []
    matched_count = 0
    unmatched_count = 0

    for r_idx in range(header_idx + 1, len(raw_rows)):
        row = raw_rows[r_idx]
        if not row:
            continue
        raw_sku = str(row[sku_col] if sku_col != -1 and sku_col < len(row) else "").strip()
        raw_name = str(row[name_col] if name_col != -1 and name_col < len(row) else "").strip()
        if not raw_sku and not raw_name:
            continue
        if raw_sku.lower() in ("total", "grand total") or raw_name.lower() in ("total", "grand total"):
            continue

        prod = None
        match_source = "UNMATCHED"
        sku_up = raw_sku.upper()
        norm_desc = _normalize_text(raw_name)

        if sku_up and sku_up in sku_map:
            prod = sku_map[sku_up]
            match_source = "EXACT_SKU"
        elif sku_up and sku_up in alias_code_map:
            prod = alias_code_map[sku_up]
            match_source = "ALIAS_CODE"
        elif norm_desc and norm_desc in alias_name_map:
            prod = alias_name_map[norm_desc]
            match_source = "ALIAS_NAME"
        elif norm_desc and norm_desc in norm_name_map:
            prod = norm_name_map[norm_desc]
            match_source = "EXACT_NAME"

        c_qty = _to_int(row[carton_col]) if carton_col != -1 and carton_col < len(row) else 0
        l_qty = _to_int(row[loose_col]) if loose_col != -1 and loose_col < len(row) else 0
        d_qty = _to_int(row[display_col]) if display_col != -1 and display_col < len(row) else 0
        raw_tot = _to_int(row[total_col]) if total_col != -1 and total_col < len(row) else 0
        batch_val = str(row[batch_col] if batch_col != -1 and batch_col < len(row) else "").strip()[:50]
        exp_parsed = _parse_optional_date(row[expiry_col]) if expiry_col != -1 and expiry_col < len(row) else None
        rem = str(row[remarks_col] if remarks_col != -1 and remarks_col < len(row) else "").strip()

        if prod:
            matched_count += 1
            tot_units = _compute_total_units(c_qty, l_qty, d_qty, prod.units_per_carton or 1, raw_tot)
        else:
            unmatched_count += 1
            tot_units = raw_tot

        matched_rows.append({
            "row_number": r_idx + 1,
            "excel_sku": raw_sku,
            "excel_name": raw_name,
            "matched_product_id": prod.id if prod else None,
            "matched_sku": prod.sku if prod else None,
            "matched_name": prod.name if prod else None,
            "match_source": match_source,
            "carton_qty": c_qty,
            "loose_qty": l_qty,
            "display_qty": d_qty,
            "total_units": tot_units,
            "batch_number": batch_val,
            "expiry_date": str(exp_parsed) if exp_parsed else "",
            "remarks": rem,
        })

    return {
        "filename": file.filename,
        "total_rows": len(matched_rows),
        "matched_rows": matched_count,
        "unmatched_rows": unmatched_count,
        "rows": matched_rows,
    }


@router.post("/{warehouse_id}/save")
def save_warehouse_opening_stock(
    warehouse_id: int,
    payload: OpeningStockSaveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    _require_super_admin(current_user)

    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id, Warehouse.is_active == True).first()
    if not wh:
        raise HTTPException(status_code=404, detail="Warehouse not found.")
    if getattr(wh, "opening_stock_locked", False):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Opening stock for {wh.name} is already finalized and locked (one-time setup complete)."
        )

    active_products = db.query(Product).filter(Product.is_active == True).all()
    product_map = {p.id: p for p in active_products}
    existing_map = {
        row.product_id: row
        for row in db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == warehouse_id
        ).all()
    }

    for item in payload.items:
        prod = product_map.get(item.product_id)
        if not prod:
            continue
        c_qty = max(0, int(item.carton_qty or 0))
        l_qty = max(0, int(item.loose_qty or 0))
        d_qty = max(0, int(item.display_qty or 0))
        tot_units = _compute_total_units(c_qty, l_qty, d_qty, prod.units_per_carton or 1, item.total_units)

        # Sync split expiry lots if supplied
        db.query(WarehouseOpeningStockLot).filter(
            WarehouseOpeningStockLot.warehouse_id == warehouse_id,
            WarehouseOpeningStockLot.product_id == prod.id,
        ).delete()

        clean_batch = (item.batch_number or "").strip()[:50] or None
        eff_exp = item.expiry_date
        if item.lots:
            valid_lots = [lt for lt in item.lots if max(0, int(lt.total_units or 0)) > 0]
            if valid_lots:
                tot_units = sum(max(0, int(lt.total_units or 0)) for lt in valid_lots)
                dated_exps = [lt.expiry_date for lt in valid_lots if lt.expiry_date]
                if dated_exps:
                    eff_exp = min(dated_exps)
                for lt in valid_lots:
                    db.add(WarehouseOpeningStockLot(
                        warehouse_id=warehouse_id,
                        product_id=prod.id,
                        opening_date=payload.opening_date,
                        batch_number=(lt.batch_number or "").strip()[:50] or None,
                        expiry_date=lt.expiry_date,
                        total_units=max(0, int(lt.total_units or 0)),
                        remarks=(item.remarks or "").strip()[:255] or None,
                    ))

        rec = existing_map.get(prod.id)
        if rec:
            rec.opening_date = payload.opening_date
            rec.carton_qty = c_qty
            rec.loose_qty = l_qty
            rec.display_qty = d_qty
            rec.total_units = tot_units
            rec.batch_number = clean_batch
            rec.expiry_date = eff_exp
            rec.remarks = (item.remarks or "").strip()[:255] or None
            rec.entered_by = current_user.id
        else:
            rec = WarehouseOpeningStock(
                warehouse_id=warehouse_id,
                product_id=prod.id,
                opening_date=payload.opening_date,
                carton_qty=c_qty,
                loose_qty=l_qty,
                display_qty=d_qty,
                total_units=tot_units,
                batch_number=clean_batch,
                expiry_date=eff_exp,
                remarks=(item.remarks or "").strip()[:255] or None,
                entered_by=current_user.id,
            )
            db.add(rec)
            existing_map[prod.id] = rec

    # Persist selected date on warehouse even when saving draft so it survives reload
    wh.opening_stock_date = payload.opening_date

    if payload.finalize_and_lock:
        # Ensure every active product in the catalog has an entry (defaulting omitted items to 0)
        for p in active_products:
            if p.id not in existing_map:
                zero_rec = WarehouseOpeningStock(
                    warehouse_id=warehouse_id,
                    product_id=p.id,
                    opening_date=payload.opening_date,
                    carton_qty=0,
                    loose_qty=0,
                    display_qty=0,
                    total_units=0,
                    remarks=None,
                    entered_by=current_user.id,
                )
                db.add(zero_rec)
                existing_map[p.id] = zero_rec
            else:
                existing_map[p.id].opening_date = payload.opening_date

        db.flush()

        last_log = db.query(WarehouseOpeningStockAuditLog).filter(
            WarehouseOpeningStockAuditLog.warehouse_id == warehouse_id
        ).order_by(WarehouseOpeningStockAuditLog.id.desc()).first()
        is_recommit = bool(last_log and last_log.action == "UNLOCK")

        prev_locked_date: Optional[date] = None
        if is_recommit and last_log.previous_snapshot and last_log.previous_snapshot.get("opening_date"):
            try:
                prev_locked_date = datetime.strptime(last_log.previous_snapshot["opening_date"], "%Y-%m-%d").date()
            except ValueError:
                prev_locked_date = None

        _propagate_opening_stock_baselines(
            db,
            warehouse_id,
            payload.opening_date,
            existing_map,
            previous_opening_date=prev_locked_date,
        )

        new_lots_map: Dict[int, List[WarehouseOpeningStockLot]] = {}
        for lot in db.query(WarehouseOpeningStockLot).filter(
            WarehouseOpeningStockLot.warehouse_id == warehouse_id
        ).all():
            new_lots_map.setdefault(lot.product_id, []).append(lot)
        new_snap = _build_opening_snapshot(payload.opening_date, existing_map, product_map, new_lots_map)
        if is_recommit:
            wh.opening_stock_amended = True
            wh.opening_stock_edit_count = int(getattr(wh, "opening_stock_edit_count", 0) or 0) + 1
            reason_text = (payload.amendment_reason or wh.opening_stock_last_unlock_reason or "Amended and re-locked")[:255]
            db.add(WarehouseOpeningStockAuditLog(
                warehouse_id=wh.id,
                action="RECOMMIT_LOCK",
                performed_by=current_user.id,
                reason=reason_text,
                previous_snapshot=last_log.previous_snapshot,
                new_snapshot=new_snap,
            ))
        else:
            db.add(WarehouseOpeningStockAuditLog(
                warehouse_id=wh.id,
                action="COMMIT_LOCK",
                performed_by=current_user.id,
                reason="Initial Go-Live / Baseline Opening Stock Lock",
                previous_snapshot=None,
                new_snapshot=new_snap,
            ))

        wh.opening_stock_locked = True
        wh.opening_stock_date = payload.opening_date
        wh.opening_stock_locked_by = current_user.id
        wh.opening_stock_locked_at = func.now()

    db.commit()
    return {
        "status": "success",
        "locked": bool(wh.opening_stock_locked),
        "warehouse_id": wh.id,
        "entered_count": len(existing_map),
        "total_opening_units": sum(r.total_units for r in existing_map.values()),
        "message": (
            f"Opening stock committed and locked for {wh.name}! Daily and Monthly ledgers updated."
            if payload.finalize_and_lock
            else f"Opening stock draft saved for {wh.name}."
        ),
    }
