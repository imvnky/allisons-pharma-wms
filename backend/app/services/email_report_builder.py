import html as html_lib
import io
import os
import calendar
from datetime import date, datetime
from zoneinfo import ZoneInfo
from typing import Dict, Any, List, Optional, Tuple
from sqlalchemy.orm import Session, joinedload
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side

from app.core.config import settings
from app.models.entities import (
    NotificationRule, NotificationRecipient, EmailDispatchJob, EmailDispatchRecipient,
    Warehouse, User, Product, InventorySession, DailyReconciliationRecord,
    MonthlyInventoryCycle, MonthlyInventoryItem
)
from app.services.email_service import send_email_batch, is_smtp_configured

ARCHIVE_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "storage",
    "email_archives",
)
os.makedirs(ARCHIVE_DIR, exist_ok=True)


def _render_template(tpl: str, ctx: Dict[str, Any]) -> str:
    out = tpl or ""
    for k, v in ctx.items():
        out = out.replace(f"{{{{{k}}}}}", str(v))
    return out


def _build_xlsx_bytes(title: str, headers: List[str], rows: List[List[Any]]) -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title[:31]

    hdr_fill = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    hdr_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

    ws.append(headers)
    for col_idx in range(1, len(headers) + 1):
        c = ws.cell(row=1, column=col_idx)
        c.fill = hdr_fill
        c.font = hdr_font
        c.alignment = Alignment(horizontal="center", vertical="center")

    for r in rows:
        ws.append(r)

    for col in ws.columns:
        max_len = max(len(str(cell.value or "")) for cell in col)
        ws.column_dimensions[col[0].column_letter].width = min(max(max_len + 3, 12), 45)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _fmt_short_date_val(d_val: Any) -> str:
    if not d_val:
        return "—"
    s = str(d_val)[:10]
    parts = s.split("-")
    return f"{parts[2]}/{parts[1]}/{parts[0]}" if len(parts) == 3 else s


def _fmt_expiry_month_year_val(exp_val: Any) -> str:
    if not exp_val:
        return "—"
    s = str(exp_val).strip()
    if len(s) >= 7 and s[4] == "-":
        return f"{s[5:7]}/{s[:4]}"
    return s


def _format_daily_book_expiry_lines(lots: List[Dict[str, Any]], is_pt: bool = False, show_cartons: bool = False) -> Tuple[str, int]:
    if not lots:
        return "—", 1
    ctn_lbl = "cx" if is_pt else "ctn"
    lines: List[str] = []
    for lot in lots:
        exp_str = _fmt_expiry_month_year_val(lot.get("expiry_date"))
        units_num = int(lot.get("remaining_units") or 0)
        units_str = f"{units_num:,}"
        cartons_num = int(lot.get("remaining_cartons") or 0)
        if show_cartons and cartons_num > 0:
            qty_str = f"{cartons_num:,} {ctn_lbl} ({units_str} un)"
        else:
            qty_str = f"{units_str} un"
        lines.append(f"{exp_str} — {qty_str}")
    return "\n".join(lines), max(1, len(lines))


def _merge_national_fefo_from_by_wh(fefo_by_wh: Dict[int, Dict[int, List[Dict[str, Any]]]], wh_ids: List[int]) -> Dict[int, List[Dict[str, Any]]]:
    merged: Dict[int, Dict[tuple, Dict[str, Any]]] = {}
    for wid in wh_ids:
        for pid, lots in (fefo_by_wh.get(wid) or {}).items():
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


def _write_daily_book_worksheet(
    ws,
    *,
    records: List[Dict[str, Any]],
    flags: Dict[str, bool],
    warehouse_name: str,
    audit_date: date,
    wh_columns: List[Dict[str, Any]],
    is_detailed_sheet: bool,
    is_consolidated_scope: bool,
    is_pt: bool = False,
):
    thin_side = Side(style="thin", color="334155")
    grid_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    fill_sky = PatternFill(start_color="BAE6FD", end_color="BAE6FD", fill_type="solid")
    fill_slate_light = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    fill_slate_dark = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")

    font_title = Font(name="Calibri", size=10, bold=True, color="0F172A")
    font_header = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    font_cell = Font(name="Calibri", size=10, color="0F172A")

    headers = [
        "SKU",
        "Produto" if is_pt else "Product",
        "Abertura" if is_pt else "Opening",
        *(["Chegada Mar" if is_pt else "Sea Arrival"] if flags["show_sea"] else []),
        *(["Chegada Ar" if is_pt else "Air Arrival"] if flags["show_air"] else []),
        *(["Entradas Internas" if is_pt else "Internal WH Arrivals"] if flags["show_internal"] else []),
        *(["Transferências" if is_pt else "Transfers Out"] if flags["show_transfers"] else []),
        ("Vendas Globais" if is_pt else "Overall Sales") if is_detailed_sheet else ("Vendas" if is_pt else "Sales"),
        *(
            [f"Vendas {w['label']}" if is_pt else f"{w['label']} Sales" for w in wh_columns]
            if (is_detailed_sheet and is_consolidated_scope)
            else (["Detalhe por Armazém" if is_pt else "Warehouse Breakdown"] if is_detailed_sheet else [])
        ),
        ("Stock Contab. Global" if is_pt else "Overall Book Stock") if is_detailed_sheet else ("Stock Contab." if is_pt else "Book Stock"),
        *(
            [f"Stock {w['label']}" if is_pt else f"{w['label']} Book Stock" for w in wh_columns]
            if (is_detailed_sheet and is_consolidated_scope)
            else []
        ),
        "Validade (FEFO)" if is_pt else "Expiry (FEFO)",
    ]

    num_cols = len(headers)
    tot_open = sum(int(r.get("opening_stock") or 0) for r in records)
    tot_sea = sum(int(r.get("sea_arrivals_qty") or 0) for r in records)
    tot_air = sum(int(r.get("air_arrivals_qty") or 0) for r in records)
    tot_int = sum(int(r.get("internal_arrivals_qty") or 0) for r in records)
    tot_trf = sum(int(r.get("transfers_qty") or 0) for r in records)
    tot_sales = sum(int(r.get("sales_qty") or 0) for r in records)
    tot_book = sum(int(r.get("required_stock") or 0) for r in records)

    scope_label = (
        ("Todos os Armazéns (Consolidado)" if is_pt else "All Warehouses (Consolidated)")
        if is_consolidated_scope
        else warehouse_name
    )
    mode_label = (
        ("Stock Contabilístico Diário — Detalhado" if is_pt else "Daily Book Stock Report — Detailed")
        if is_detailed_sheet
        else ("Stock Contabilístico Diário — Consolidado" if is_pt else "Daily Book Stock Report — Consolidated")
    )

    fill_navy = PatternFill(start_color="1E3A8A", end_color="1E3A8A", fill_type="solid")
    font_banner_main = Font(name="Calibri", size=12, bold=True, color="FFFFFF")
    font_banner_sub = Font(name="Calibri", size=10, bold=True, color="1E293B")

    row1 = [f"AMALDINA • ALISONS IMS  —  {mode_label}"] + [""] * max(0, num_cols - 1)
    ws.append(row1[:num_cols])
    ws.row_dimensions[1].height = 28
    if num_cols > 1:
        ws.merge_cells(start_row=1, start_column=1, end_row=1, end_column=num_cols)
    for c_idx in range(1, num_cols + 1):
        cell = ws.cell(row=1, column=c_idx)
        cell.font = font_banner_main
        cell.fill = fill_navy
        cell.border = grid_border
        cell.alignment = Alignment(horizontal="center", vertical="center")

    meta_line = (
        f"{'Âmbito' if is_pt else 'Scope'}: {scope_label}   |   "
        f"{'Data' if is_pt else 'Audit Date'}: {_fmt_short_date_val(audit_date)}   |   "
        f"{'Total SKUs'}: {len(records)}"
    )
    row2 = [meta_line] + [""] * max(0, num_cols - 1)
    ws.append(row2[:num_cols])
    ws.row_dimensions[2].height = 22
    if num_cols > 1:
        ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=num_cols)
    for c_idx in range(1, num_cols + 1):
        cell = ws.cell(row=2, column=c_idx)
        cell.font = font_banner_sub
        cell.fill = fill_slate_light
        cell.border = grid_border
        cell.alignment = Alignment(horizontal="center", vertical="center")

    ws.append(headers)
    ws.row_dimensions[3].height = 24
    for c_idx in range(1, num_cols + 1):
        cell = ws.cell(row=3, column=c_idx)
        cell.font = font_header
        cell.fill = fill_slate_dark
        cell.border = grid_border
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)

    br_sales_totals: Dict[int, int] = {w["id"]: 0 for w in wh_columns}
    br_book_totals: Dict[int, int] = {w["id"]: 0 for w in wh_columns}

    for r_offset, rec in enumerate(records):
        row_num = 4 + r_offset
        exp_text, exp_lines = _format_daily_book_expiry_lines(
            rec.get("expiry_lots") or [],
            is_pt=is_pt,
            show_cartons=is_detailed_sheet,
        )
        row_vals: List[Any] = [
            rec.get("sku") or "",
            rec.get("product_name") or "",
            int(rec.get("opening_stock") or 0),
        ]
        if flags["show_sea"]:
            row_vals.append(int(rec.get("sea_arrivals_qty") or 0))
        if flags["show_air"]:
            row_vals.append(int(rec.get("air_arrivals_qty") or 0))
        if flags["show_internal"]:
            row_vals.append(int(rec.get("internal_arrivals_qty") or 0))
        if flags["show_transfers"]:
            row_vals.append(int(rec.get("transfers_qty") or 0))

        row_vals.append(int(rec.get("sales_qty") or 0))

        if is_detailed_sheet:
            if is_consolidated_scope:
                br_map = {b["warehouse_id"]: b for b in (rec.get("warehouse_breakdown") or [])}
                for w in wh_columns:
                    v = int((br_map.get(w["id"]) or {}).get("sales_qty") or 0)
                    br_sales_totals[w["id"]] += v
                    row_vals.append(v)
            else:
                moves = rec.get("day_movements") or []
                bd_parts = []
                for m in moves:
                    doc_part = f"({m.get('doc')})" if m.get("doc") else ""
                    sign_part = "+" if m.get("direction") == "IN" else "-"
                    bd_parts.append(f"{m.get('kind')}{doc_part}: {sign_part}{m.get('units')}")
                bd_str = " | ".join(bd_parts) or "—"
                row_vals.append(bd_str)

        row_vals.append(int(rec.get("required_stock") or 0))

        if is_detailed_sheet and is_consolidated_scope:
            br_map = {b["warehouse_id"]: b for b in (rec.get("warehouse_breakdown") or [])}
            for w in wh_columns:
                v = int((br_map.get(w["id"]) or {}).get("required_stock") or 0)
                br_book_totals[w["id"]] += v
                row_vals.append(v)

        row_vals.append(exp_text)
        ws.append(row_vals)
        ws.row_dimensions[row_num].height = max(20, exp_lines * 14 + 4)

        for c_idx in range(1, num_cols + 1):
            cell = ws.cell(row=row_num, column=c_idx)
            cell.font = font_cell
            cell.border = grid_border
            if c_idx == 1:
                cell.alignment = Alignment(horizontal="center", vertical="center")
            elif c_idx == 2 or c_idx == num_cols or (is_detailed_sheet and not is_consolidated_scope and c_idx == num_cols - 2):
                cell.alignment = Alignment(
                    horizontal="left",
                    vertical="center",
                    wrap_text=(c_idx == num_cols),
                )
            else:
                cell.alignment = Alignment(horizontal="right", vertical="center")

    total_row_num = 4 + len(records)
    total_vals: List[Any] = [
        "",
        "Total Geral" if is_pt else "Grand Total",
        tot_open,
        *([tot_sea] if flags["show_sea"] else []),
        *([tot_air] if flags["show_air"] else []),
        *([tot_int] if flags["show_internal"] else []),
        *([tot_trf] if flags["show_transfers"] else []),
        tot_sales,
    ]
    if is_detailed_sheet:
        if is_consolidated_scope:
            total_vals.extend([br_sales_totals[w["id"]] for w in wh_columns])
        else:
            total_vals.append("")
    total_vals.append(tot_book)
    if is_detailed_sheet and is_consolidated_scope:
        total_vals.extend([br_book_totals[w["id"]] for w in wh_columns])
    total_vals.append("")

    ws.append(total_vals)
    ws.row_dimensions[total_row_num].height = 22
    for c_idx in range(1, num_cols + 1):
        cell = ws.cell(row=total_row_num, column=c_idx)
        cell.font = font_title
        cell.fill = fill_slate_light
        cell.border = grid_border
        cell.alignment = Alignment(horizontal="right", vertical="center")

    ws.freeze_panes = "A4"

    # Set clean readable column widths
    for c_idx, col in enumerate(ws.columns, start=1):
        col_letter = openpyxl.utils.get_column_letter(c_idx)
        if c_idx == num_cols:
            ws.column_dimensions[col_letter].width = 30
        elif c_idx == 2:
            ws.column_dimensions[col_letter].width = 34
        elif c_idx == 1:
            max_len = max((len(str(cell.value or "")) for cell in col[2:]), default=10)
            ws.column_dimensions[col_letter].width = min(max(max_len + 3, 24), 38)
        else:
            max_len = max((len(str(cell.value or "")) for cell in col[2:]), default=10)
            ws.column_dimensions[col_letter].width = min(max(max_len + 3, 13), 38)


def _build_daily_book_report_payload(
    db: Session,
    wh_filter_ids: Optional[List[int]],
    audit_date: date,
    wh_name: str,
    is_pt: bool = False,
) -> Dict[str, Any]:
    from app.api.v1.reconciliation import (
        get_or_create_session,
        sync_session_calculations,
        _get_day_movements_by_product,
    )
    from app.services.fefo_service import calculate_warehouse_fefo_state

    wh_q = db.query(Warehouse).filter(Warehouse.is_active == True)
    if wh_filter_ids:
        wh_q = wh_q.filter(Warehouse.id.in_(wh_filter_ids))
    warehouses = wh_q.order_by(Warehouse.id.asc()).all()
    is_consolidated_scope = len(warehouses) > 1
    wh_ids = [w.id for w in warehouses]

    wh_columns = [
        {"id": w.id, "code": w.code, "label": (w.name or w.code or "").split(" ")[0]}
        for w in warehouses
    ]

    fefo_by_wh: Dict[int, Dict[int, List[Dict[str, Any]]]] = {}
    agg: Dict[int, Dict[str, Any]] = {}

    server_today = date.today()
    for w in warehouses:
        if audit_date > server_today:
            sess = (
                db.query(InventorySession)
                .filter(InventorySession.warehouse_id == w.id, InventorySession.audit_date == audit_date)
                .order_by(InventorySession.id.asc())
                .first()
            )
            if not sess:
                continue
        else:
            sess = get_or_create_session(db, w.id, audit_date)
            if sess.status != "INVENTORY_DONE":
                sync_session_calculations(db, sess)
        fefo_by_wh[w.id] = calculate_warehouse_fefo_state(
            db, w.id, as_of_date=audit_date, include_depleted=False, include_undated=False
        )
        day_moves = _get_day_movements_by_product(db, w.id, audit_date) if not is_consolidated_scope else {}

        recs = (
            db.query(DailyReconciliationRecord)
            .options(joinedload(DailyReconciliationRecord.product))
            .filter(DailyReconciliationRecord.session_id == sess.id)
            .all()
        )
        for r in recs:
            p = r.product
            if not p:
                continue
            entry = agg.setdefault(r.product_id, {
                "product_id": p.id,
                "sku": p.sku,
                "product_name": p.name,
                "units_per_carton": int(p.units_per_carton or 1),
                "opening_stock": 0,
                "sea_arrivals_qty": 0,
                "air_arrivals_qty": 0,
                "internal_arrivals_qty": 0,
                "transfers_qty": 0,
                "sales_qty": 0,
                "required_stock": 0,
                "warehouse_breakdown": [],
                "day_movements": day_moves.get(p.id, []) if not is_consolidated_scope else [],
            })
            entry["opening_stock"] += int(r.opening_stock or 0)
            entry["sea_arrivals_qty"] += int(getattr(r, "sea_arrivals_qty", 0) or 0)
            entry["air_arrivals_qty"] += int(getattr(r, "air_arrivals_qty", 0) or 0)
            entry["internal_arrivals_qty"] += int(getattr(r, "internal_arrivals_qty", 0) or 0)
            entry["transfers_qty"] += int(r.transfers_qty or 0)
            entry["sales_qty"] += int(r.sales_qty or 0)
            entry["required_stock"] += int(r.required_stock or 0)
            if is_consolidated_scope:
                entry["warehouse_breakdown"].append({
                    "warehouse_id": w.id,
                    "warehouse_code": w.code,
                    "warehouse_name": w.name,
                    "sales_qty": int(r.sales_qty or 0),
                    "required_stock": int(r.required_stock or 0),
                })

    if is_consolidated_scope:
        national_fefo = _merge_national_fefo_from_by_wh(fefo_by_wh, wh_ids)
        for pid, entry in agg.items():
            entry["expiry_lots"] = national_fefo.get(pid, [])
    elif warehouses:
        single_fefo = fefo_by_wh.get(warehouses[0].id, {})
        for pid, entry in agg.items():
            entry["expiry_lots"] = single_fefo.get(pid, [])

    records = sorted(agg.values(), key=lambda x: ((x.get("product_name") or "").lower(), x.get("sku") or ""))
    flags = {
        "show_sea": any(r["sea_arrivals_qty"] > 0 for r in records),
        "show_air": any(r["air_arrivals_qty"] > 0 for r in records),
        "show_internal": any(r["internal_arrivals_qty"] > 0 for r in records),
        "show_transfers": any(r["transfers_qty"] > 0 for r in records),
    }

    wb = openpyxl.Workbook()
    ws_cons = wb.active
    ws_cons.title = "Consolidado" if is_pt else "Consolidated"
    _write_daily_book_worksheet(
        ws_cons,
        records=records,
        flags=flags,
        warehouse_name=wh_name,
        audit_date=audit_date,
        wh_columns=wh_columns,
        is_detailed_sheet=False,
        is_consolidated_scope=is_consolidated_scope,
        is_pt=is_pt,
    )

    ws_det = wb.create_sheet(title="Detalhado" if is_pt else "Detailed")
    _write_daily_book_worksheet(
        ws_det,
        records=records,
        flags=flags,
        warehouse_name=wh_name,
        audit_date=audit_date,
        wh_columns=wh_columns,
        is_detailed_sheet=True,
        is_consolidated_scope=is_consolidated_scope,
        is_pt=is_pt,
    )

    buf = io.BytesIO()
    wb.save(buf)
    xlsx_bytes = buf.getvalue()

    total_book = sum(r["required_stock"] for r in records)
    total_sales = sum(r["sales_qty"] for r in records)

    # Compact HTML preview headers/rows with conditional arrival/transfer columns
    html_headers = [
        "SKU",
        "Produto" if is_pt else "Product",
        "Abertura" if is_pt else "Opening",
        *(["Chegada Mar" if is_pt else "Sea Arrival"] if flags["show_sea"] else []),
        *(["Chegada Ar" if is_pt else "Air Arrival"] if flags["show_air"] else []),
        *(["Entradas Internas" if is_pt else "Internal WH Arrivals"] if flags["show_internal"] else []),
        *(["Transferências" if is_pt else "Transfers Out"] if flags["show_transfers"] else []),
        "Vendas" if is_pt else "Sales",
        "Stock Contab." if is_pt else "Book Stock",
        "Validade (FEFO)" if is_pt else "Expiry (FEFO)",
    ]
    html_rows: List[List[Any]] = []
    for r in records:
        exp_txt, _ = _format_daily_book_expiry_lines(r.get("expiry_lots") or [], is_pt=is_pt, show_cartons=False)
        html_rows.append([
            r["sku"],
            r["product_name"],
            r["opening_stock"],
            *([r["sea_arrivals_qty"]] if flags["show_sea"] else []),
            *([r["air_arrivals_qty"]] if flags["show_air"] else []),
            *([r["internal_arrivals_qty"]] if flags["show_internal"] else []),
            *([r["transfers_qty"]] if flags["show_transfers"] else []),
            r["sales_qty"],
            r["required_stock"],
            exp_txt.replace("\n", " | "),
        ])

    scope_code = "ALL" if is_consolidated_scope else (warehouses[0].code if warehouses else "WH")
    filename = (
        f"Stock_Contabilistico_Diario_{scope_code}_{audit_date}.xlsx"
        if is_pt
        else f"Daily_Book_Stock_{scope_code}_{audit_date}.xlsx"
    )
    return {
        "headers": html_headers,
        "rows": html_rows,
        "kpis": [
            ("Scope", wh_name),
            ("Total Book Stock", f"{total_book:,} units"),
            ("Daily Sales", f"{total_sales:,} units"),
        ],
        "xlsx_bytes": xlsx_bytes,
        "xlsx_name": filename,
    }


DEFAULT_SIGNATURE_HTML = (
    "<p style='margin:0;'>Best regards,<br/>"
    "<strong>Amaldina • Alisons IMS</strong><br/>"
    "<span style='color:#64748b;font-size:12px;'>Inventory &amp; Distribution Operations</span></p>"
)


def _wrap_html_email(
    title: str,
    intro: str,
    signature_html: str = "",
    attachment_filename: Optional[str] = None,
    footer_note: str = "",
) -> str:
    portal_url = (settings.FRONTEND_URL or "https://inventory.amaldina.com").strip().rstrip("/")
    sig_block = (signature_html or "").strip() or DEFAULT_SIGNATURE_HTML
    att_block = (
        f'<div style="margin:18px 0;padding:12px 14px;background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #16a34a;border-radius:8px;font-size:12px;color:#1e293b;">'
        f'<strong>Attached Report File:</strong> <span style="font-family:monospace;color:#0f172a;">{html_lib.escape(attachment_filename)}</span>'
        f"</div>"
        if attachment_filename
        else ""
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html_lib.escape(title)}</title>
</head>
<body style="margin:0;padding:16px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:680px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;">
    <div style="border-bottom:2px solid #1e3a8a;padding-bottom:12px;margin-bottom:18px;">
      <div style="font-size:18px;font-weight:900;color:#1e3a8a;">Amaldina • Alisons IMS</div>
      <div style="font-size:13px;font-weight:700;color:#475569;margin-top:2px;">{html_lib.escape(title)}</div>
    </div>
    <div style="font-size:13.5px;line-height:1.65;color:#1e293b;">{intro}</div>
    {att_block}
    <div style="margin-top:22px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:13px;line-height:1.55;color:#334155;">
      {sig_block}
    </div>
    <div style="margin-top:16px;padding-top:10px;border-top:1px solid #f1f5f9;font-size:11px;color:#64748b;">
      {footer_note or f'Portal: <a href="{portal_url}" style="color:#4f46e5;">{portal_url}</a> • Amaldina Comércio Geral, Lda'}
    </div>
  </div>
</body>
</html>"""


def build_rule_email_content(db: Session, rule: NotificationRule, extra_ctx: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Builds subject, HTML body, and optional Excel attachment bytes for any NotificationRule."""
    tz_name = rule.timezone or "Africa/Luanda"
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        tz = ZoneInfo("UTC")
    now_local = datetime.now(tz)
    today = now_local.date()
    month_str = today.strftime("%Y-%m")
    wh_name = "All Warehouses (Consolidated)"
    wh_filter_ids: Optional[List[int]] = None
    if rule.warehouse_scope and rule.warehouse_scope != "ALL":
        parsed_ids = [int(x.strip()) for x in rule.warehouse_scope.split(",") if x.strip().isdigit()]
        if parsed_ids:
            wh_filter_ids = parsed_ids
            whs = db.query(Warehouse).filter(Warehouse.id.in_(parsed_ids)).order_by(Warehouse.id.asc()).all()
            if whs:
                wh_name = ", ".join(w.name for w in whs)

    portal_url = (settings.FRONTEND_URL or "https://inventory.amaldina.com").strip().rstrip("/")
    ctx = {
        "warehouse_name": wh_name,
        "date": str(today),
        "time": now_local.strftime("%H:%M %Z"),
        "period": month_str,
        "rule_name": rule.rule_name,
        "sender_name": rule.sender_name or settings.SMTP_FROM_NAME or "Amaldina WMS",
        "company_name": "Amaldina Comércio Geral, Lda",
        "portal_url": portal_url,
        "cycle_code": f"INV-SAMPLE-{today.strftime('%d%m%Y')}",
        "status": "ACTIVE",
        "reference": "TR-2026-0001",
        "user_name": "System Scheduler",
        "username": "system",
    }
    if extra_ctx:
        ctx.update(extra_ctx)

    subject = _render_template(rule.subject_template, ctx)
    intro = _render_template(rule.body_intro_template or "", ctx)
    sig_rendered = _render_template(getattr(rule, "signature_html", None) or "", ctx)

    headers: List[str] = []
    rows: List[List[Any]] = []
    kpis: List[Tuple[str, str]] = []
    xlsx_bytes: Optional[bytes] = None
    xlsx_name: Optional[str] = None
    custom_xlsx_bytes: Optional[bytes] = None
    is_pt = str((extra_ctx or {}).get("language") or "en").lower().startswith("pt")

    if rule.rule_code == "REPORT_DAILY_BOOK":
        daily_payload = _build_daily_book_report_payload(
            db=db,
            wh_filter_ids=wh_filter_ids,
            audit_date=today,
            wh_name=wh_name,
            is_pt=is_pt,
        )
        headers = daily_payload["headers"]
        rows = daily_payload["rows"]
        kpis = daily_payload["kpis"]
        custom_xlsx_bytes = daily_payload["xlsx_bytes"]
        xlsx_name = daily_payload["xlsx_name"]

    elif rule.rule_code in ("REPORT_PHYSICAL_MONTHLY", "REPORT_NET_MONTHLY", "REPORT_STOCK_SUMMARY"):
        headers = ["Warehouse", "Cycle Code", "SKU", "Product Name", "Opening", "Arrivals", "Transfers", "Sales", "Book", "Physical", "Variance"]
        c_q = db.query(MonthlyInventoryCycle)
        if wh_filter_ids:
            c_q = c_q.filter(MonthlyInventoryCycle.warehouse_id.in_(wh_filter_ids))
        cycles = c_q.order_by(MonthlyInventoryCycle.started_at.desc()).limit(3).all()
        total_phys = 0
        total_var = 0
        for c in cycles:
            items = db.query(MonthlyInventoryItem).filter(MonthlyInventoryItem.cycle_id == c.id).all()
            for it in items:
                if not it.product:
                    continue
                total_phys += int(it.physical_stock or 0)
                total_var += int(it.variance or 0)
                rows.append([
                    c.warehouse.name if c.warehouse else "", c.cycle_code,
                    it.product.sku, it.product.name,
                    it.opening_stock, it.arrivals_qty, it.transfers_qty, it.sales_qty,
                    it.book_stock, it.physical_stock, it.variance
                ])
        kpis = [("Cycles Included", str(len(cycles))), ("Total Physical", f"{total_phys:,}"), ("Net Variance", f"{total_var:+,}")]
        xlsx_name = f"{rule.rule_code}_{month_str}.xlsx"

    elif rule.rule_code == "REPORT_MONTHLY_SALES":
        year, mo = today.year, today.month
        last_day = calendar.monthrange(year, mo)[1]
        m_start, m_end = date(year, mo, 1), date(year, mo, last_day)
        all_dates = [date(year, mo, d).strftime("%Y-%m-%d") for d in range(1, last_day + 1)]
        headers = ["Sr. No.", "Product Name"] + [f"{d[8:10]}/{d[5:7]}" for d in all_dates] + ["Total Sales"]

        wh_q = db.query(Warehouse).filter(Warehouse.is_active == True)
        if wh_filter_ids:
            wh_q = wh_q.filter(Warehouse.id.in_(wh_filter_ids))
        wh_ids = [w.id for w in wh_q.all()]
        sessions = db.query(InventorySession).filter(
            InventorySession.warehouse_id.in_(wh_ids),
            InventorySession.audit_date >= m_start,
            InventorySession.audit_date <= m_end,
        ).all()
        sess_date_map = {s.id: str(s.audit_date) for s in sessions}
        sales_map: Dict[int, Dict[str, int]] = {}
        if sess_date_map:
            recs = db.query(DailyReconciliationRecord).filter(DailyReconciliationRecord.session_id.in_(list(sess_date_map.keys()))).all()
            for r in recs:
                d_s = sess_date_map.get(r.session_id)
                if d_s:
                    b = sales_map.setdefault(r.product_id, {})
                    b[d_s] = b.get(d_s, 0) + int(r.sales_qty or 0)

        prods = db.query(Product).filter(Product.is_active == True).order_by(Product.name.asc()).all()
        grand_total = 0
        for idx, p in enumerate(prods, start=1):
            p_map = sales_map.get(p.id, {})
            day_vals = [p_map.get(d, 0) for d in all_dates]
            r_tot = sum(day_vals)
            grand_total += r_tot
            rows.append([idx, p.name] + day_vals + [r_tot])
        kpis = [("Month", month_str), ("Products", str(len(prods))), ("Total Units Sold", f"{grand_total:,}")]
        xlsx_name = f"Monthly_Sales_{month_str}.xlsx"

    elif rule.rule_code == "REPORT_ALL_EXPIRIES":
        from app.services.fefo_service import list_warehouse_expiries
        headers = ["Warehouse", "SKU", "Product Name", "Batch", "Expiry Date", "Days Left", "Available Units", "Status"]
        wh_q = db.query(Warehouse).filter(Warehouse.is_active == True)
        if wh_filter_ids:
            wh_q = wh_q.filter(Warehouse.id.in_(wh_filter_ids))
        crit = 0
        for w in wh_q.all():
            for lot in list_warehouse_expiries(db, w.id):
                if lot.get("status") in ("EXPIRED", "CRITICAL_30", "WARNING_90"):
                    crit += 1
                rows.append([
                    w.name, lot.get("sku", ""), lot.get("product_name", ""),
                    lot.get("batch_number", ""), lot.get("expiry_date", ""),
                    lot.get("days_to_expiry", ""), lot.get("available_units", 0), lot.get("status", "")
                ])
        kpis = [("Scope", wh_name), ("Total Lots", str(len(rows))), ("Near/Expired", str(crit))]
        xlsx_name = f"Expiries_FEFO_{today}.xlsx"

    else:
        # Operational Event Preview
        kpis = [("Event Rule", rule.rule_name), ("Warehouse Scope", wh_name), ("Timestamp", datetime.now().strftime("%Y-%m-%d %H:%M"))]

    if rule.attach_excel:
        if custom_xlsx_bytes is not None:
            xlsx_bytes = custom_xlsx_bytes
        elif headers and rows:
            xlsx_bytes = _build_xlsx_bytes(rule.rule_name, headers, rows)

    html_body = _wrap_html_email(
        title=rule.rule_name,
        intro=intro,
        signature_html=sig_rendered,
        attachment_filename=xlsx_name if (rule.attach_excel and xlsx_bytes) else None,
    )

    return {
        "subject": subject,
        "html_body": html_body,
        "attachment_bytes": xlsx_bytes,
        "attachment_filename": xlsx_name,
    }


def dispatch_notification_job(
    db: Session,
    rule: NotificationRule,
    recipients: List[Tuple[str, str]],
    trigger_mode: str = "SCHEDULER",
    triggered_by_user: Optional[User] = None,
    extra_ctx: Optional[Dict[str, Any]] = None,
    request_id: Optional[str] = None,
) -> EmailDispatchJob:
    """Renders email, sends to all recipients, archives attachment on disk, and records Parent-Child audit job."""
    content = build_rule_email_content(db, rule, extra_ctx=extra_ctx)

    job = EmailDispatchJob(
        rule_code=rule.rule_code,
        job_title=f"[{trigger_mode}] {rule.rule_name}",
        triggered_by_user_id=triggered_by_user.id if triggered_by_user else None,
        triggered_by_name=triggered_by_user.full_name if triggered_by_user else "System Scheduler",
        trigger_mode=trigger_mode,
        sender_email=rule.sender_email,
        sender_name=rule.sender_name,
        subject=content["subject"],
        rendered_html=content["html_body"],
        attachment_filename=content["attachment_filename"],
        total_recipients=len(recipients),
        sent_count=0,
        failed_count=0,
        request_id=request_id,
    )
    db.add(job)
    db.flush()

    # Save attachment archive to disk if present
    if content["attachment_bytes"] and content["attachment_filename"]:
        job_dir = os.path.join(ARCHIVE_DIR, str(job.id))
        os.makedirs(job_dir, exist_ok=True)
        fpath = os.path.join(job_dir, content["attachment_filename"])
        with open(fpath, "wb") as f:
            f.write(content["attachment_bytes"])
        job.attachment_path = fpath

    batch_payloads = [
        {
            "to_email": r_email,
            "to_name": r_name,
            "subject": content["subject"],
            "html_body": content["html_body"],
            "from_email": rule.sender_email,
            "from_name": rule.sender_name,
            "attachment_bytes": content["attachment_bytes"],
            "attachment_filename": content["attachment_filename"],
        }
        for r_email, r_name in recipients
    ]
    batch_results = send_email_batch(batch_payloads, throttle_seconds=0.65)

    sent_ok = 0
    failed_cnt = 0
    for res in batch_results:
        if res["status"] == "SENT":
            sent_ok += 1
        else:
            failed_cnt += 1
        db.add(EmailDispatchRecipient(
            job_id=job.id,
            recipient_email=res["to_email"],
            recipient_name=res["to_name"],
            status=res["status"],
            error_message=res["error_message"],
            provider_message_id=res.get("provider_message_id"),
            relay_response=res.get("relay_response"),
            delivery_status=res.get("delivery_status"),
            delivery_detail=res.get("delivery_detail"),
            sent_at=res.get("sent_at"),
        ))

    job.sent_count = sent_ok
    job.failed_count = failed_cnt
    db.commit()
    db.refresh(job)
    return job
