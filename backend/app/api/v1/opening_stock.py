from datetime import date
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy.sql import func

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.entities import (
    User, Warehouse, Product, ProductCodeAlias, WarehouseOpeningStock,
    InventorySession, DailyReconciliationRecord, MonthlyInventoryCycle,
    MonthlyInventoryItem, PhysicalCount
)
from app.schemas.dto import OpeningStockSaveRequest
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


def _propagate_opening_stock_baselines(
    db: Session,
    warehouse_id: int,
    opening_date: date,
    opening_map: Dict[int, WarehouseOpeningStock],
):
    """
    Applies locked Go-Live opening stock cleanly into:
      1) Daily Approx Summary session on opening_date + any open subsequent daily sessions.
      2) Any currently ACTIVE Monthly Physical Inventory cycle for this warehouse.
    """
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

        wh_list.append({
            "warehouse_id": w.id,
            "warehouse_code": w.code,
            "warehouse_name": w.name,
            "opening_stock_locked": bool(getattr(w, "opening_stock_locked", False)),
            "opening_stock_date": str(w.opening_stock_date) if getattr(w, "opening_stock_date", None) else None,
            "locked_by_name": w.opening_locker.full_name if getattr(w, "opening_locker", None) else None,
            "locked_at": str(w.opening_stock_locked_at) if getattr(w, "opening_stock_locked_at", None) else None,
            "total_active_products": total_active_products,
            "entered_products_count": entered_count,
            "total_opening_units": total_units,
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

    items = []
    for p in products:
        row = saved_rows.get(p.id)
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
            "remarks": (row.remarks or "") if row else "",
            "has_entry": row is not None,
        })

    return {
        "warehouse": {
            "warehouse_id": wh.id,
            "warehouse_code": wh.code,
            "warehouse_name": wh.name,
            "opening_stock_locked": bool(getattr(wh, "opening_stock_locked", False)),
            "opening_stock_date": str(wh.opening_stock_date) if getattr(wh, "opening_stock_date", None) else str(date.today()),
            "locked_by_name": wh.opening_locker.full_name if getattr(wh, "opening_locker", None) else None,
            "locked_at": str(wh.opening_stock_locked_at) if getattr(wh, "opening_stock_locked_at", None) else None,
        },
        "items": items,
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

        rec = existing_map.get(prod.id)
        if rec:
            rec.opening_date = payload.opening_date
            rec.carton_qty = c_qty
            rec.loose_qty = l_qty
            rec.display_qty = d_qty
            rec.total_units = tot_units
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
                remarks=(item.remarks or "").strip()[:255] or None,
                entered_by=current_user.id,
            )
            db.add(rec)
            existing_map[prod.id] = rec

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
        _propagate_opening_stock_baselines(db, warehouse_id, payload.opening_date, existing_map)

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
