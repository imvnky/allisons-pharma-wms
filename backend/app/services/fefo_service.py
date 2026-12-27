import calendar
from datetime import date, timedelta
from typing import Dict, List, Optional, Any
from sqlalchemy.orm import Session
from sqlalchemy import func, or_, not_

from app.models.entities import (
    Product,
    DailyReconciliationRecord,
    InventorySession,
    MonthlyInventoryCycle,
    MonthlyInventoryItem,
    PhysicalCount,
    ShipmentArrival,
    ShipmentArrivalItem,
    Transfer,
    TransferItem,
    Warehouse,
    WarehouseOpeningStock,
    WarehouseOpeningStockLot,
)


def _compute_urgency(expiry_date: Optional[date], remaining: int, today: date) -> str:
    if remaining <= 0:
        return "DEPLETED"
    if not expiry_date:
        return "NO_EXPIRY"
    days_left = (expiry_date - today).days
    if days_left < 0:
        return "EXPIRED"
    if days_left <= 30:
        return "CRITICAL"
    if days_left <= 60:
        return "WARNING"
    if days_left <= 90:
        return "NOTICE"
    return "OK"


def _parse_expiry_date_safe(exp_raw: Any) -> Optional[date]:
    if not exp_raw:
        return None
    if isinstance(exp_raw, date):
        return exp_raw.date() if hasattr(exp_raw, "hour") else exp_raw
    s = str(exp_raw).strip()
    if not s:
        return None
    try:
        if len(s) == 7 and s[4] == "-":
            yr, mo = int(s[:4]), int(s[5:7])
            _, last_day = calendar.monthrange(yr, mo)
            return date(yr, mo, last_day)
        return date.fromisoformat(s[:10])
    except Exception:
        return None


def _extract_monthly_cycle_expiry_pools(
    db: Session,
    cycle: MonthlyInventoryCycle,
    anchor_date: date,
    pack_by_prod: Dict[int, int],
) -> Dict[int, List[Dict[str, Any]]]:
    """
    Extracts verified expiry lot pools from a MonthlyInventoryCycle:
      1. If MonthlyInventoryItem is rectified with rectified_carton_lots / rectified_loose_lots -> uses those lots
         independently per stream so partial rectification preserves the other stream's PhysicalCount expiries.
      2. Else aggregates PhysicalCount rows (expiry_date IS NOT NULL) linked to cycle.id.
    """
    m_items = (
        db.query(MonthlyInventoryItem)
        .filter(MonthlyInventoryItem.cycle_id == cycle.id)
        .all()
    )
    count_rows = (
        db.query(PhysicalCount)
        .filter(
            PhysicalCount.monthly_cycle_id == cycle.id,
            PhysicalCount.expiry_date.isnot(None),
        )
        .order_by(PhysicalCount.expiry_date.asc(), PhysicalCount.id.asc())
        .all()
    )
    counted_by_prod: Dict[int, Dict[tuple, int]] = {}
    for pc in count_rows:
        if not pc.expiry_date:
            continue
        pack = pack_by_prod.get(pc.product_id, 1)
        if pc.count_type == "CARTON":
            units = int(pc.quantity or 0) * pack
        elif pc.count_type == "LOOSE":
            units = int(pc.quantity or 0)
        else:
            continue
        if units > 0:
            key = (pc.expiry_date, pc.count_type)
            prod_b = counted_by_prod.setdefault(pc.product_id, {})
            prod_b[key] = prod_b.get(key, 0) + units

    pools_by_prod: Dict[int, List[Dict[str, Any]]] = {}
    for it in m_items:
        pid = it.product_id
        pack = pack_by_prod.get(pid, 1)
        lots: List[Dict[str, Any]] = []
        is_rect = bool(getattr(it, "is_rectified", False))
        rect_c = getattr(it, "rectified_carton_lots", None)
        rect_l = getattr(it, "rectified_loose_lots", None)
        cnt_map = counted_by_prod.get(pid, {})

        # Cartons stream
        if is_rect and rect_c is not None:
            for idx, l in enumerate(rect_c):
                exp_d = _parse_expiry_date_safe(l.get("expiry_date"))
                c_qty = int(l.get("cartons") or 0)
                if exp_d and c_qty > 0:
                    lots.append({
                        "id": f"mrect-c-{it.id}-{idx}",
                        "batch_number": f"MONTHLY-{cycle.cycle_month}",
                        "expiry_date": exp_d,
                        "lot_date": anchor_date,
                        "initial_units": c_qty * pack,
                        "source": "MONTHLY_RECTIFIED",
                    })
        else:
            for idx, ((exp_d, ctype), units) in enumerate(sorted(cnt_map.items())):
                if ctype == "CARTON" and units > 0:
                    lots.append({
                        "id": f"mcnt-{cycle.id}-{pid}-CARTON-{idx}",
                        "batch_number": f"MONTHLY-{cycle.cycle_month}",
                        "expiry_date": exp_d,
                        "lot_date": anchor_date,
                        "initial_units": units,
                        "source": "MONTHLY_COUNT",
                    })

        # Loose stream
        if is_rect and rect_l is not None:
            for idx, l in enumerate(rect_l):
                exp_d = _parse_expiry_date_safe(l.get("expiry_date"))
                l_qty = int(l.get("loose") or 0)
                if exp_d and l_qty > 0:
                    lots.append({
                        "id": f"mrect-l-{it.id}-{idx}",
                        "batch_number": f"MONTHLY-{cycle.cycle_month}",
                        "expiry_date": exp_d,
                        "lot_date": anchor_date,
                        "initial_units": l_qty,
                        "source": "MONTHLY_RECTIFIED",
                    })
        else:
            for idx, ((exp_d, ctype), units) in enumerate(sorted(cnt_map.items())):
                if ctype == "LOOSE" and units > 0:
                    lots.append({
                        "id": f"mcnt-{cycle.id}-{pid}-LOOSE-{idx}",
                        "batch_number": f"MONTHLY-{cycle.cycle_month}",
                        "expiry_date": exp_d,
                        "lot_date": anchor_date,
                        "initial_units": units,
                        "source": "MONTHLY_COUNT",
                    })

        if lots:
            # Consolidate Carton + Loose entries that share the same (batch_number, expiry_date)
            merged_by_key: Dict[tuple, Dict[str, Any]] = {}
            for lt in lots:
                m_key = (lt.get("batch_number") or "", lt.get("expiry_date"))
                if m_key not in merged_by_key:
                    merged_by_key[m_key] = dict(lt)
                else:
                    merged_by_key[m_key]["initial_units"] += int(lt.get("initial_units") or 0)
            pools_by_prod[pid] = list(merged_by_key.values())

    return pools_by_prod


def _parse_date_only(dt_val) -> Optional[date]:
    if dt_val is None:
        return None
    if isinstance(dt_val, date) and not hasattr(dt_val, "hour"):
        return dt_val
    return dt_val.date()


def calculate_warehouse_fefo_state(
    db: Session,
    warehouse_id: int,
    as_of_date: Optional[date] = None,
    include_depleted: bool = False,
    include_undated: bool = False,
    fallback_transfer_expiry: bool = False,
    exclude_transfer_id: Optional[int] = None,
) -> Dict[int, List[Dict[str, Any]]]:
    """
    Computes remaining active stock lots per product in a warehouse using strict
    FEFO (First-Expired, First-Out) dynamic depletion.

    When a COMPLETED MonthlyInventoryCycle has verified expiry lots (via
    Rectify or counting staff PhysicalCounts) for a product at/before as_of_date,
    that physical baseline supersedes pre-cycle undated stock and only post-cycle
    movements (date > cycle reset date) add to or deplete those lots.

    Otherwise falls back cleanly to Opening Lots + Arrivals + Inward Transfers
    (and active-cycle counted expiries if no dated lots exist yet) minus Sales
    and Outward Transfers.
    """
    today = date.today()
    wh = db.query(Warehouse).filter(Warehouse.id == warehouse_id).first()
    products = db.query(Product).filter(Product.is_active == True).all()
    pack_by_prod = {p.id: max(1, int(p.units_per_carton or 1)) for p in products}

    # Check latest COMPLETED MonthlyInventoryCycle for verified monthly expiry baseline
    completed_cycle = (
        db.query(MonthlyInventoryCycle)
        .filter(
            MonthlyInventoryCycle.warehouse_id == warehouse_id,
            MonthlyInventoryCycle.status == "COMPLETED",
        )
        .order_by(
            MonthlyInventoryCycle.stopped_at.desc().nullslast(),
            MonthlyInventoryCycle.period_end_date.desc().nullslast(),
            MonthlyInventoryCycle.id.desc(),
        )
        .first()
    )
    completed_reset_date: Optional[date] = None
    completed_lots_by_prod: Dict[int, List[Dict[str, Any]]] = {}
    if completed_cycle:
        reset_sess = (
            db.query(InventorySession.audit_date)
            .filter(
                InventorySession.warehouse_id == warehouse_id,
                InventorySession.audit_cycle_number == completed_cycle.cycle_code,
            )
            .order_by(InventorySession.audit_date.desc(), InventorySession.id.desc())
            .first()
        )
        if reset_sess and reset_sess[0]:
            completed_reset_date = reset_sess[0]
        else:
            stop_d = _parse_date_only(completed_cycle.stopped_at)
            p_end = completed_cycle.period_end_date
            if stop_d and p_end:
                completed_reset_date = min(stop_d, p_end)
            else:
                completed_reset_date = p_end or stop_d or today

        if as_of_date is None or completed_reset_date <= as_of_date:
            completed_lots_by_prod = _extract_monthly_cycle_expiry_pools(
                db, completed_cycle, completed_reset_date, pack_by_prod
            )

    # Check ACTIVE cycle expiries for fallback if a product has no dated batches elsewhere yet
    active_cycle = (
        db.query(MonthlyInventoryCycle)
        .filter(
            MonthlyInventoryCycle.warehouse_id == warehouse_id,
            MonthlyInventoryCycle.status == "ACTIVE",
        )
        .order_by(MonthlyInventoryCycle.started_at.desc(), MonthlyInventoryCycle.id.desc())
        .first()
    )
    active_lots_by_prod: Dict[int, List[Dict[str, Any]]] = {}
    if active_cycle:
        active_anchor = _parse_date_only(active_cycle.started_at) or today
        active_lots_by_prod = _extract_monthly_cycle_expiry_pools(
            db, active_cycle, active_anchor, pack_by_prod
        )

    has_opening_baseline = bool(
        wh
        and (getattr(wh, "opening_stock_locked", False) or getattr(wh, "opening_stock_amended", False))
        and getattr(wh, "opening_stock_date", None) is not None
        and (as_of_date is None or as_of_date >= wh.opening_stock_date)
    )
    baseline_start = wh.opening_stock_date if has_opening_baseline else None

    sales_q = (
        db.query(
            DailyReconciliationRecord.product_id,
            func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0),
        )
        .join(InventorySession, DailyReconciliationRecord.session_id == InventorySession.id)
        .filter(InventorySession.warehouse_id == warehouse_id)
    )
    if baseline_start:
        sales_q = sales_q.filter(InventorySession.audit_date >= baseline_start)
    if as_of_date:
        sales_q = sales_q.filter(InventorySession.audit_date <= as_of_date)
    sales_by_product = dict(sales_q.group_by(DailyReconciliationRecord.product_id).all())

    out_trf_q = (
        db.query(
            TransferItem.product_id,
            func.coalesce(func.sum(TransferItem.dispatched_qty), 0),
        )
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.from_warehouse_id == warehouse_id,
            TransferItem.product_id.isnot(None),
        )
    )
    if baseline_start:
        out_trf_q = out_trf_q.filter(
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) >= baseline_start
        )
    if as_of_date:
        out_trf_q = out_trf_q.filter(
            func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) <= as_of_date
        )
    if exclude_transfer_id is not None:
        out_trf_q = out_trf_q.filter(Transfer.id != exclude_transfer_id)
    outward_trf_by_product = dict(out_trf_q.group_by(TransferItem.product_id).all())

    # Post-completed-cycle outflows (strictly AFTER completed_reset_date)
    post_sales_by_product: Dict[int, int] = {}
    post_out_trf_by_product: Dict[int, int] = {}
    if completed_reset_date and completed_lots_by_prod:
        ps_q = (
            db.query(
                DailyReconciliationRecord.product_id,
                func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0),
            )
            .join(InventorySession, DailyReconciliationRecord.session_id == InventorySession.id)
            .filter(
                InventorySession.warehouse_id == warehouse_id,
                InventorySession.audit_date > completed_reset_date,
            )
        )
        if as_of_date:
            ps_q = ps_q.filter(InventorySession.audit_date <= as_of_date)
        post_sales_by_product = dict(ps_q.group_by(DailyReconciliationRecord.product_id).all())

        po_q = (
            db.query(
                TransferItem.product_id,
                func.coalesce(func.sum(TransferItem.dispatched_qty), 0),
            )
            .join(Transfer, TransferItem.transfer_id == Transfer.id)
            .filter(
                Transfer.from_warehouse_id == warehouse_id,
                TransferItem.product_id.isnot(None),
                func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) > completed_reset_date,
            )
        )
        if as_of_date:
            po_q = po_q.filter(
                func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) <= as_of_date
            )
        if exclude_transfer_id is not None:
            po_q = po_q.filter(Transfer.id != exclude_transfer_id)
        post_out_trf_by_product = dict(po_q.group_by(TransferItem.product_id).all())

    # Pre-load Opening Stock & Split Opening Lots for this warehouse (only after initial lock)
    opening_lots_map: Dict[int, List[WarehouseOpeningStockLot]] = {}
    if wh and (getattr(wh, "opening_stock_locked", False) or getattr(wh, "opening_stock_amended", False)):
        os_lots_q = db.query(WarehouseOpeningStockLot).filter(
            WarehouseOpeningStockLot.warehouse_id == warehouse_id
        )
        if as_of_date:
            os_lots_q = os_lots_q.filter(WarehouseOpeningStockLot.opening_date <= as_of_date)
        for lot in os_lots_q.all():
            opening_lots_map.setdefault(lot.product_id, []).append(lot)

        os_rows_q = db.query(WarehouseOpeningStock).filter(
            WarehouseOpeningStock.warehouse_id == warehouse_id,
            WarehouseOpeningStock.total_units > 0,
        )
        if as_of_date:
            os_rows_q = os_rows_q.filter(WarehouseOpeningStock.opening_date <= as_of_date)
        opening_rows_map = {r.product_id: r for r in os_rows_q.all()}
    else:
        opening_rows_map = {}

    # Pre-load Verified Arrivals for this warehouse
    arr_q = (
        db.query(ShipmentArrivalItem, ShipmentArrival.received_date)
        .join(ShipmentArrival, ShipmentArrivalItem.arrival_id == ShipmentArrival.id)
        .filter(
            ShipmentArrival.warehouse_id == warehouse_id,
            ShipmentArrival.status == "VERIFIED",
            ShipmentArrival.is_deleted == False,
            ShipmentArrivalItem.units_received > 0,
        )
    )
    if baseline_start:
        arr_q = arr_q.filter(ShipmentArrival.received_date >= baseline_start)
    if as_of_date:
        arr_q = arr_q.filter(ShipmentArrival.received_date <= as_of_date)
    arr_by_prod: Dict[int, List[Any]] = {}
    for item_obj, rec_date in arr_q.all():
        arr_by_prod.setdefault(item_obj.product_id, []).append((item_obj, rec_date))

    # Pre-load Approved Inward Transfers for this warehouse
    in_trf_q = (
        db.query(TransferItem, Transfer.approved_at, Transfer.transfer_date)
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(
            Transfer.to_warehouse_id == warehouse_id,
            TransferItem.product_id.isnot(None),
            Transfer.status == "APPROVED",
        )
    )
    if baseline_start:
        in_trf_q = in_trf_q.filter(
            func.coalesce(Transfer.transfer_date, func.date(Transfer.approved_at)) >= baseline_start
        )
    if as_of_date:
        in_trf_q = in_trf_q.filter(
            func.coalesce(Transfer.transfer_date, func.date(Transfer.approved_at)) <= as_of_date
        )
    in_trf_by_prod: Dict[int, List[Any]] = {}
    for trf_item, app_at, trf_d in in_trf_q.all():
        in_trf_by_prod.setdefault(trf_item.product_id, []).append((trf_item, app_at, trf_d))

    # Cache arrival batch -> expiry fallback map for legacy transfers without expiry_date
    batch_exp_cache: Dict[str, Optional[date]] = {}

    state_by_product: Dict[int, List[Dict[str, Any]]] = {}

    for prod in products:
        if (prod.product_type or "Medicines") == "Promotional Articles":
            continue

        batch_pools: List[Dict[str, Any]] = []

        if prod.id in completed_lots_by_prod and completed_reset_date:
            # Verified physical expiry lots from latest COMPLETED monthly cycle supersede pre-cycle stock
            total_outflow = int(post_sales_by_product.get(prod.id, 0) or 0) + int(
                post_out_trf_by_product.get(prod.id, 0) or 0
            )
            batch_pools.extend(completed_lots_by_prod[prod.id])

            for it, rec_date in arr_by_prod.get(prod.id, []):
                if rec_date and rec_date > completed_reset_date:
                    batch_pools.append({
                        "id": it.id,
                        "batch_number": it.batch_number or "ARRIVAL",
                        "expiry_date": it.expiry_date,
                        "lot_date": rec_date,
                        "initial_units": int(it.units_received or 0),
                        "source": "ARRIVAL",
                    })

            for trf_item, app_at, trf_d in in_trf_by_prod.get(prod.id, []):
                eff_d = trf_d or _parse_date_only(app_at) or today
                if eff_d <= completed_reset_date:
                    continue
                exp_date = getattr(trf_item, "expiry_date", None)
                if not exp_date and trf_item.batch_number:
                    b_key = trf_item.batch_number.strip()
                    if b_key not in batch_exp_cache:
                        orig = (
                            db.query(ShipmentArrivalItem.expiry_date)
                            .filter(
                                ShipmentArrivalItem.batch_number == b_key,
                                ShipmentArrivalItem.expiry_date.isnot(None),
                            )
                            .first()
                        )
                        batch_exp_cache[b_key] = orig[0] if orig else None
                    exp_date = batch_exp_cache[b_key]
                if not exp_date and fallback_transfer_expiry:
                    exp_date = today + timedelta(days=365)

                qty_in = int(trf_item.received_qty or trf_item.dispatched_qty or 0)
                if qty_in > 0:
                    batch_pools.append({
                        "id": f"trf-{trf_item.id}",
                        "batch_number": trf_item.batch_number or "TRF-BATCH",
                        "expiry_date": exp_date,
                        "lot_date": eff_d,
                        "initial_units": qty_in,
                        "source": "TRANSFER_IN",
                    })
        else:
            total_outflow = int(sales_by_product.get(prod.id, 0) or 0) + int(
                outward_trf_by_product.get(prod.id, 0) or 0
            )

            # 1. Opening Stock Lots
            if prod.id in opening_lots_map:
                for o_lot in opening_lots_map[prod.id]:
                    if o_lot.total_units > 0:
                        batch_pools.append({
                            "id": f"op-lot-{o_lot.id}",
                            "batch_number": o_lot.batch_number or "OPENING",
                            "expiry_date": o_lot.expiry_date,
                            "lot_date": o_lot.opening_date,
                            "initial_units": int(o_lot.total_units),
                            "source": "OPENING",
                        })
            elif prod.id in opening_rows_map:
                o_row = opening_rows_map[prod.id]
                if o_row.total_units > 0:
                    batch_pools.append({
                        "id": f"op-{o_row.id}",
                        "batch_number": getattr(o_row, "batch_number", None) or "OPENING",
                        "expiry_date": getattr(o_row, "expiry_date", None),
                        "lot_date": o_row.opening_date,
                        "initial_units": int(o_row.total_units),
                        "source": "OPENING",
                    })

            # 2. Verified Arrivals
            for it, rec_date in arr_by_prod.get(prod.id, []):
                batch_pools.append({
                    "id": it.id,
                    "batch_number": it.batch_number or "ARRIVAL",
                    "expiry_date": it.expiry_date,
                    "lot_date": rec_date,
                    "initial_units": int(it.units_received or 0),
                    "source": "ARRIVAL",
                })

            # 3. Approved Inward Transfers
            for trf_item, app_at, trf_d in in_trf_by_prod.get(prod.id, []):
                exp_date = getattr(trf_item, "expiry_date", None)
                if not exp_date and trf_item.batch_number:
                    b_key = trf_item.batch_number.strip()
                    if b_key not in batch_exp_cache:
                        orig = (
                            db.query(ShipmentArrivalItem.expiry_date)
                            .filter(
                                ShipmentArrivalItem.batch_number == b_key,
                                ShipmentArrivalItem.expiry_date.isnot(None),
                            )
                            .first()
                        )
                        batch_exp_cache[b_key] = orig[0] if orig else None
                    exp_date = batch_exp_cache[b_key]
                if not exp_date and fallback_transfer_expiry:
                    exp_date = today + timedelta(days=365)

                qty_in = int(trf_item.received_qty or trf_item.dispatched_qty or 0)
                if qty_in > 0:
                    lot_d = app_at.date() if app_at else (trf_d or today)
                    batch_pools.append({
                        "id": f"trf-{trf_item.id}",
                        "batch_number": trf_item.batch_number or "TRF-BATCH",
                        "expiry_date": exp_date,
                        "lot_date": lot_d,
                        "initial_units": qty_in,
                        "source": "TRANSFER_IN",
                    })

            # Active-cycle fallback: if no dated lots exist yet from opening/arrivals/transfers,
            # surface expiries already entered during the ACTIVE Monthly Inventory cycle.
            if not any(b.get("expiry_date") for b in batch_pools) and prod.id in active_lots_by_prod:
                batch_pools = [dict(l) for l in active_lots_by_prod[prod.id]]
                total_outflow = 0

        # Merge dated lots sharing exact same (batch_number, expiry_date) so Carton & Loose never split
        merged_pools: List[Dict[str, Any]] = []
        dated_merged: Dict[tuple, Dict[str, Any]] = {}
        for b in batch_pools:
            if b["expiry_date"] is None:
                merged_pools.append(b)
                continue
            b_norm = (b.get("batch_number") or "").strip().upper()
            m_key = (b_norm, b["expiry_date"])
            if m_key not in dated_merged:
                dated_merged[m_key] = dict(b)
            else:
                dated_merged[m_key]["initial_units"] += int(b.get("initial_units") or 0)
                if b.get("lot_date") and (
                    not dated_merged[m_key].get("lot_date")
                    or b["lot_date"] < dated_merged[m_key]["lot_date"]
                ):
                    dated_merged[m_key]["lot_date"] = b["lot_date"]
        merged_pools.extend(dated_merged.values())
        batch_pools = merged_pools

        # Sort strictly by FEFO (earliest expiry first; un-dated opening stock last)
        batch_pools.sort(
            key=lambda b: (
                b["expiry_date"] is None,
                b["expiry_date"] or date.max,
                b["lot_date"] or date.max,
                str(b["id"]),
            )
        )

        remaining_outflow = total_outflow
        prod_lots: List[Dict[str, Any]] = []
        pack = max(1, int(prod.units_per_carton or 1))

        for b in batch_pools:
            avail = b["initial_units"]
            if remaining_outflow >= avail:
                depleted = avail
                remaining_outflow -= avail
                remaining = 0
            else:
                depleted = remaining_outflow
                remaining = avail - remaining_outflow
                remaining_outflow = 0

            if not include_depleted and remaining <= 0:
                continue
            if not include_undated and b["expiry_date"] is None:
                continue

            exp_d = b["expiry_date"]
            days_left = (exp_d - today).days if exp_d else None
            urgency = _compute_urgency(exp_d, remaining, today)
            cartons = remaining // pack
            loose = remaining % pack

            prod_lots.append({
                "id": b["id"],
                "sku": prod.sku,
                "product_name": prod.name,
                "category": prod.category,
                "batch_number": b["batch_number"],
                "expiry_date": str(exp_d) if exp_d else None,
                "days_remaining": days_left,
                "urgency": urgency,
                "initial_units": avail,
                "depleted_units": depleted,
                "remaining_units": remaining,
                "remaining_cartons": cartons,
                "loose_units": loose,
                "units": remaining,
                "value_usd": remaining * float(prod.unit_price or 0),
                "source": b["source"],
            })

        if prod_lots:
            state_by_product[prod.id] = prod_lots

    return state_by_product


def allocate_transfer_fefo_splits(
    db: Session,
    warehouse_id: int,
    product: Product,
    requested_cartons: int,
    requested_units: int,
    explicit_batch: Optional[str] = None,
    explicit_expiry: Optional[date] = None,
) -> List[Dict[str, Any]]:
    """
    Splits an outbound inter-warehouse transfer line strictly in FEFO order across
    active warehouse lots (e.g., 50 ctns Exp Sep 2026 + 10 ctns Exp Apr 2027).
    Falls back gracefully with remainder if un-batched/legacy stock is transferred.
    """
    pack = max(1, int(product.units_per_carton or 1))
    if explicit_expiry is not None:
        return [{
            "batch_number": (explicit_batch or "BAT-MANUAL").strip() or "BAT-MANUAL",
            "expiry_date": explicit_expiry,
            "cartons_dispatched": requested_cartons,
            "dispatched_qty": requested_units,
        }]

    fefo_map = calculate_warehouse_fefo_state(
        db, warehouse_id, include_depleted=False, include_undated=False
    )
    active_lots = fefo_map.get(product.id, [])

    if not active_lots or requested_units <= 0:
        return [{
            "batch_number": (explicit_batch or "BAT-DEFAULT").strip() or "BAT-DEFAULT",
            "expiry_date": None,
            "cartons_dispatched": requested_cartons,
            "dispatched_qty": requested_units,
        }]

    splits: List[Dict[str, Any]] = []
    remaining_to_take = requested_units

    for lot in active_lots:
        if remaining_to_take <= 0:
            break
        lot_avail = int(lot["remaining_units"] or 0)
        if lot_avail <= 0:
            continue
        take_units = min(remaining_to_take, lot_avail)
        take_ctns = take_units // pack if pack > 0 else take_units
        exp_val = date.fromisoformat(lot["expiry_date"]) if lot.get("expiry_date") else None
        splits.append({
            "batch_number": lot.get("batch_number") or "BAT-FEFO",
            "expiry_date": exp_val,
            "cartons_dispatched": take_ctns,
            "dispatched_qty": take_units,
        })
        remaining_to_take -= take_units

    if remaining_to_take > 0:
        rem_ctns = remaining_to_take // pack if pack > 0 else remaining_to_take
        splits.append({
            "batch_number": (explicit_batch or "BAT-DEFAULT").strip() or "BAT-DEFAULT",
            "expiry_date": None,
            "cartons_dispatched": rem_ctns,
            "dispatched_qty": remaining_to_take,
        })

    # Reconcile integer carton sum when partial-carton lots split across rows
    allocated_ctns = sum(sp["cartons_dispatched"] for sp in splits)
    if requested_cartons > 0 and allocated_ctns < requested_cartons and splits:
        diff = requested_cartons - allocated_ctns
        by_rem = sorted(
            range(len(splits)),
            key=lambda i: (splits[i]["dispatched_qty"] % pack, splits[i]["dispatched_qty"]),
            reverse=True,
        )
        for i in range(diff):
            splits[by_rem[i % len(splits)]]["cartons_dispatched"] += 1

    return splits


def get_national_fefo_lots_by_product(
    db: Session, warehouse_ids: List[int]
) -> Dict[int, List[Dict[str, Any]]]:
    """Aggregates active FEFO lots per product across multiple warehouses (HQ Master View)."""
    merged: Dict[int, Dict[tuple, Dict[str, Any]]] = {}
    today = date.today()
    for wid in warehouse_ids:
        wh_lots = calculate_warehouse_fefo_state(db, wid, include_depleted=False, include_undated=False)
        for pid, lots in wh_lots.items():
            prod_buckets = merged.setdefault(pid, {})
            for lot in lots:
                key = (lot.get("expiry_date") or "", lot.get("batch_number") or "")
                if key not in prod_buckets:
                    prod_buckets[key] = {
                        "batch_number": lot.get("batch_number"),
                        "expiry_date": lot.get("expiry_date"),
                        "days_remaining": lot.get("days_remaining"),
                        "urgency": lot.get("urgency"),
                        "remaining_units": 0,
                        "remaining_cartons": 0,
                        "loose_units": 0,
                    }
                prod_buckets[key]["remaining_units"] += int(lot.get("remaining_units") or 0)
                prod_buckets[key]["remaining_cartons"] += int(lot.get("remaining_cartons") or 0)
                prod_buckets[key]["loose_units"] += int(lot.get("loose_units") or 0)

    out: Dict[int, List[Dict[str, Any]]] = {}
    for pid, buckets in merged.items():
        lst = list(buckets.values())
        lst.sort(key=lambda b: (b["expiry_date"] or "9999-12-31", b["batch_number"] or ""))
        out[pid] = lst
    return out


def get_counting_carryover_expiries(
    db: Session,
    warehouse_id: int,
    count_type: str = "CARTON",
    target_date: Optional[date] = None,
) -> Dict[int, Dict[str, List[Dict[str, Any]]]]:
    """
    For Floor Counting (CARTON / LOOSE):
      1. Finds each product's latest prior PhysicalCount day (< today) that recorded expiry dates.
      2. Merges verified arrivals / approved inward transfers on/after that day up to today.
      3. Depletes by cumulative sales + outward transfers on/after that day in strict FEFO order.
      4. Returns ONLY active expiry lots whose remaining stock > 0 as `prefill_expiries`,
         plus combined unique options (`expiry_options`) for UI dropdowns.
    """
    today = target_date or date.today()
    c_type = (count_type or "CARTON").upper()
    fefo_map = calculate_warehouse_fefo_state(
        db, warehouse_id, as_of_date=today, include_depleted=False, include_undated=False
    )

    if c_type not in ("CARTON", "LOOSE"):
        return {
            pid: {"prefill_expiries": [], "expiry_options": lots}
            for pid, lots in fefo_map.items()
        }

    products = db.query(Product).filter(Product.is_active == True).all()
    prod_map = {p.id: p for p in products}

    # Fetch all prior PhysicalCounts for this warehouse + count_type with an expiry_date
    prior_rows = (
        db.query(PhysicalCount, InventorySession.audit_date)
        .join(InventorySession, PhysicalCount.session_id == InventorySession.id)
        .filter(
            InventorySession.warehouse_id == warehouse_id,
            InventorySession.audit_date < today,
            PhysicalCount.count_type == c_type,
            PhysicalCount.expiry_date.isnot(None),
        )
        .order_by(InventorySession.audit_date.desc(), PhysicalCount.id.asc())
        .all()
    )

    latest_date_by_prod: Dict[int, date] = {}
    counted_lots_by_prod: Dict[int, Dict[date, int]] = {}
    for pc, audit_d in prior_rows:
        pid = pc.product_id
        if pid not in latest_date_by_prod:
            latest_date_by_prod[pid] = audit_d
        if audit_d == latest_date_by_prod[pid]:
            bucket = counted_lots_by_prod.setdefault(pid, {})
            bucket[pc.expiry_date] = bucket.get(pc.expiry_date, 0) + int(pc.quantity or 0)

    # Check if CARTON counts exist when evaluating LOOSE carryover (so whole-carton sales don't wipe loose shelf bottles)
    carton_total_by_prod_date: Dict[int, int] = {}
    if c_type == "LOOSE" and latest_date_by_prod:
        for pid, l_date in latest_date_by_prod.items():
            c_units = (
                db.query(func.coalesce(func.sum(PhysicalCount.quantity), 0))
                .join(InventorySession, PhysicalCount.session_id == InventorySession.id)
                .filter(
                    InventorySession.warehouse_id == warehouse_id,
                    InventorySession.audit_date == l_date,
                    PhysicalCount.product_id == pid,
                    PhysicalCount.count_type == "CARTON",
                )
                .scalar()
                or 0
            )
            pack = max(1, int((prod_map.get(pid).units_per_carton if prod_map.get(pid) else 1) or 1))
            carton_total_by_prod_date[pid] = int(c_units) * pack

    result: Dict[int, Dict[str, List[Dict[str, Any]]]] = {}

    for prod in products:
        pid = prod.id
        pack = max(1, int(prod.units_per_carton or 1))
        fefo_lots = fefo_map.get(pid, [])
        prefill_list: List[Dict[str, Any]] = []

        if pid in latest_date_by_prod:
            l_date = latest_date_by_prod[pid]
            lot_map = counted_lots_by_prod.get(pid, {})

            # Convert counted qty to units
            pools: Dict[date, int] = {}
            for exp_d, qty in lot_map.items():
                pools[exp_d] = (qty * pack) if c_type == "CARTON" else qty

            # Include verified arrivals & approved inward transfers strictly after l_date up to today
            extra_arrs = (
                db.query(ShipmentArrivalItem.expiry_date, func.coalesce(func.sum(ShipmentArrivalItem.units_received), 0))
                .join(ShipmentArrival, ShipmentArrivalItem.arrival_id == ShipmentArrival.id)
                .filter(
                    ShipmentArrival.warehouse_id == warehouse_id,
                    ShipmentArrival.status == "VERIFIED",
                    ShipmentArrival.is_deleted == False,
                    ShipmentArrival.received_date > l_date,
                    ShipmentArrival.received_date <= today,
                    ShipmentArrivalItem.product_id == pid,
                    ShipmentArrivalItem.expiry_date.isnot(None),
                    ShipmentArrivalItem.units_received > 0,
                )
                .group_by(ShipmentArrivalItem.expiry_date)
                .all()
            )
            for exp_d, units in extra_arrs:
                if exp_d:
                    add_u = (int(units) // pack) * pack if c_type == "CARTON" else (int(units) % pack)
                    if add_u > 0:
                        pools[exp_d] = pools.get(exp_d, 0) + add_u

            # Outflows from l_date onward (inclusive: end-of-day sales on l_date + later days up to today)
            sales_since = (
                db.query(func.coalesce(func.sum(DailyReconciliationRecord.sales_qty), 0))
                .join(InventorySession, DailyReconciliationRecord.session_id == InventorySession.id)
                .filter(
                    InventorySession.warehouse_id == warehouse_id,
                    InventorySession.audit_date >= l_date,
                    InventorySession.audit_date <= today,
                    DailyReconciliationRecord.product_id == pid,
                )
                .scalar()
                or 0
            )
            out_trf_since = (
                db.query(func.coalesce(func.sum(TransferItem.dispatched_qty), 0))
                .join(Transfer, TransferItem.transfer_id == Transfer.id)
                .filter(
                    Transfer.from_warehouse_id == warehouse_id,
                    TransferItem.product_id == pid,
                    func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) >= l_date,
                    func.coalesce(Transfer.transfer_date, func.date(Transfer.dispatched_at)) <= today,
                )
                .scalar()
                or 0
            )
            total_outflow = int(sales_since) + int(out_trf_since)

            if c_type == "LOOSE" and carton_total_by_prod_date.get(pid, 0) > 0 and pack > 1:
                # Only remainder units beyond full cartons deplete loose stock unless overall cartons ran out
                c_pool_units = carton_total_by_prod_date[pid]
                if total_outflow <= c_pool_units:
                    total_outflow = total_outflow % pack
                else:
                    total_outflow = total_outflow - c_pool_units

            # Deplete in strict FEFO order
            rem_out = total_outflow
            for exp_d in sorted(pools.keys()):
                avail = pools[exp_d]
                if rem_out >= avail:
                    rem_out -= avail
                    rem = 0
                else:
                    rem = avail - rem_out
                    rem_out = 0
                if rem > 0 and (c_type != "CARTON" or (rem // pack) > 0):
                    days_left = (exp_d - today).days
                    prefill_list.append({
                        "expiry_date": str(exp_d),
                        "days_remaining": days_left,
                        "urgency": _compute_urgency(exp_d, rem, today),
                        "remaining_units": rem,
                        "remaining_cartons": rem // pack if c_type == "CARTON" else 0,
                        "loose_units": rem if c_type == "LOOSE" else (rem % pack),
                        "source": "PREVIOUS_COUNT",
                    })

        # Merge prefill_list + fefo_lots for dropdown options (deduped by expiry_date)
        by_exp: Dict[str, Dict[str, Any]] = {}
        for opt in prefill_list + fefo_lots:
            e_str = opt.get("expiry_date")
            if not e_str:
                continue
            if e_str not in by_exp:
                by_exp[e_str] = opt

        options_sorted = sorted(by_exp.values(), key=lambda x: x.get("expiry_date") or "9999-12-31")
        if prefill_list or options_sorted:
            result[pid] = {
                "prefill_expiries": prefill_list,
                "expiry_options": options_sorted,
            }

    return result


def get_separated_arrivals_maps(
    db: Session,
    warehouse_id: int,
    start_date: date,
    end_date: Optional[date] = None,
):
    """
    Returns (sea_map, air_map, internal_map) of received units per product_id
    for a warehouse on a single date (end_date=None) or inclusive date range.
    """
    is_air_expr = or_(
        func.coalesce(ShipmentArrival.freight_type, "") == "AIRLOT",
        func.coalesce(ShipmentArrival.arrival_type, "") == "AIR_FREIGHT",
    )
    arr_filters = [
        ShipmentArrival.warehouse_id == warehouse_id,
        ShipmentArrival.status == "VERIFIED",
        ShipmentArrival.is_deleted == False,
    ]
    trf_date_expr = func.coalesce(Transfer.transfer_date, func.date(Transfer.approved_at))
    trf_filters = [
        Transfer.to_warehouse_id == warehouse_id,
        Transfer.status == "APPROVED",
        TransferItem.product_id.isnot(None),
    ]
    if end_date is not None:
        arr_filters.extend([
            ShipmentArrival.received_date >= start_date,
            ShipmentArrival.received_date <= end_date,
        ])
        trf_filters.extend([trf_date_expr >= start_date, trf_date_expr <= end_date])
    else:
        arr_filters.append(ShipmentArrival.received_date == start_date)
        trf_filters.append(trf_date_expr == start_date)

    sea_map = dict(
        db.query(
            ShipmentArrivalItem.product_id,
            func.coalesce(func.sum(ShipmentArrivalItem.units_received), 0),
        )
        .join(ShipmentArrival, ShipmentArrivalItem.arrival_id == ShipmentArrival.id)
        .filter(*arr_filters, not_(is_air_expr))
        .group_by(ShipmentArrivalItem.product_id)
        .all()
    )
    air_map = dict(
        db.query(
            ShipmentArrivalItem.product_id,
            func.coalesce(func.sum(ShipmentArrivalItem.units_received), 0),
        )
        .join(ShipmentArrival, ShipmentArrivalItem.arrival_id == ShipmentArrival.id)
        .filter(*arr_filters, is_air_expr)
        .group_by(ShipmentArrivalItem.product_id)
        .all()
    )
    internal_map = dict(
        db.query(
            TransferItem.product_id,
            func.coalesce(func.sum(TransferItem.received_qty), 0),
        )
        .join(Transfer, TransferItem.transfer_id == Transfer.id)
        .filter(*trf_filters)
        .group_by(TransferItem.product_id)
        .all()
    )
    return sea_map, air_map, internal_map
