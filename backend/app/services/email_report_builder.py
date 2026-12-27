import io
import os
import calendar
from datetime import date, datetime
from zoneinfo import ZoneInfo
from typing import Dict, Any, List, Optional, Tuple
from sqlalchemy.orm import Session
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment

from app.core.config import settings
from app.models.entities import (
    NotificationRule, NotificationRecipient, EmailDispatchJob, EmailDispatchRecipient,
    Warehouse, User, Product, InventorySession, DailyReconciliationRecord,
    MonthlyInventoryCycle, MonthlyInventoryItem
)
from app.services.email_service import send_email, is_smtp_configured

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


def _wrap_html_email(title: str, intro: str, kpis: List[Tuple[str, str]], table_headers: List[str], table_rows: List[List[Any]], footer_note: str = "") -> str:
    portal_url = (settings.FRONTEND_URL or "https://inventory.amaldina.com").strip().rstrip("/")
    kpi_html = "".join(
        f'<td style="padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;text-align:center;">'
        f'<div style="font-size:10px;text-transform:uppercase;color:#64748b;font-weight:700;">{lbl}</div>'
        f'<div style="font-size:16px;font-weight:800;color:#0f172a;margin-top:2px;">{val}</div>'
        f"</td>"
        for lbl, val in kpis
    )

    th_html = "".join(
        f'<th style="padding:8px 10px;background:#1e3a8a;color:#ffffff;font-size:11px;text-align:left;border:1px solid #cbd5e1;">{h}</th>'
        for h in table_headers
    )
    tr_html = ""
    for idx, row in enumerate(table_rows[:25]):
        bg = "#ffffff" if idx % 2 == 0 else "#f8fafc"
        tds = "".join(
            f'<td style="padding:7px 10px;font-size:11px;color:#1e293b;border:1px solid #e2e8f0;background:{bg};">{cell}</td>'
            for cell in row
        )
        tr_html += f"<tr>{tds}</tr>"

    if len(table_rows) > 25:
        tr_html += (
            f'<tr><td colspan="{len(table_headers)}" style="padding:8px;text-align:center;font-size:11px;color:#475569;background:#f1f5f9;">'
            f"...and {len(table_rows) - 25} more rows (see attached Excel file for complete report).</td></tr>"
        )

    table_block = (
        f'<table style="width:100%;border-collapse:collapse;margin-top:16px;"><thead><tr>{th_html}</tr></thead><tbody>{tr_html}</tbody></table>'
        if table_headers
        else ""
    )

    return f"""
    <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;max-width:720px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:14px;background:#ffffff;">
      <div style="border-bottom:2px solid #1e3a8a;padding-bottom:12px;margin-bottom:16px;">
        <div style="font-size:18px;font-weight:900;color:#1e3a8a;">Amaldina • Alisons WMS</div>
        <div style="font-size:13px;font-weight:700;color:#475569;margin-top:2px;">{title}</div>
      </div>
      <div style="font-size:13px;line-height:1.6;color:#334155;">{intro}</div>
      {f'<table style="width:100%;border-spacing:8px;margin:14px 0;"><tr>{kpi_html}</tr></table>' if kpis else ''}
      {table_block}
      <div style="margin-top:20px;padding-top:12px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
        {footer_note or f'Portal: <a href="{portal_url}" style="color:#4f46e5;">{portal_url}</a> • Amaldina Comércio Geral, Lda'}
      </div>
    </div>
    """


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
    wh_filter_id = None
    if rule.warehouse_scope and rule.warehouse_scope != "ALL":
        try:
            wh_filter_id = int(rule.warehouse_scope)
            wh = db.query(Warehouse).filter(Warehouse.id == wh_filter_id).first()
            if wh:
                wh_name = wh.name
        except ValueError:
            wh_filter_id = None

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

    headers: List[str] = []
    rows: List[List[Any]] = []
    kpis: List[Tuple[str, str]] = []
    xlsx_bytes: Optional[bytes] = None
    xlsx_name: Optional[str] = None

    if rule.rule_code == "REPORT_DAILY_BOOK":
        headers = ["Warehouse", "SKU", "Product Name", "Opening", "Arrivals", "Transfers Out", "Sales", "Book Closing"]
        wh_q = db.query(Warehouse).filter(Warehouse.is_active == True)
        if wh_filter_id:
            wh_q = wh_q.filter(Warehouse.id == wh_filter_id)
        total_book = 0
        total_sales = 0
        for w in wh_q.all():
            sess = db.query(InventorySession).filter(InventorySession.warehouse_id == w.id, InventorySession.audit_date == today).first()
            if not sess:
                continue
            recs = db.query(DailyReconciliationRecord).filter(DailyReconciliationRecord.session_id == sess.id).all()
            for r in recs:
                total_book += int(r.required_stock or 0)
                total_sales += int(r.sales_qty or 0)
                rows.append([w.name, r.product.sku, r.product.name, r.opening_stock, r.arrivals_qty, r.transfers_qty, r.sales_qty, r.required_stock])
        kpis = [("Scope", wh_name), ("Total Book Stock", f"{total_book:,} units"), ("Daily Sales", f"{total_sales:,} units")]
        xlsx_name = f"Daily_Book_Stock_{today}.xlsx"

    elif rule.rule_code in ("REPORT_PHYSICAL_MONTHLY", "REPORT_NET_MONTHLY", "REPORT_STOCK_SUMMARY"):
        headers = ["Warehouse", "Cycle Code", "SKU", "Product Name", "Opening", "Arrivals", "Transfers", "Sales", "Book", "Physical", "Variance"]
        c_q = db.query(MonthlyInventoryCycle)
        if wh_filter_id:
            c_q = c_q.filter(MonthlyInventoryCycle.warehouse_id == wh_filter_id)
        cycles = c_q.order_by(MonthlyInventoryCycle.started_at.desc()).limit(3).all()
        total_phys = 0
        total_var = 0
        for c in cycles:
            items = db.query(MonthlyInventoryItem).filter(MonthlyInventoryItem.cycle_id == c.id).all()
            for it in items:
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
        if wh_filter_id:
            wh_q = wh_q.filter(Warehouse.id == wh_filter_id)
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
        if wh_filter_id:
            wh_q = wh_q.filter(Warehouse.id == wh_filter_id)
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

    if rule.attach_excel and headers and rows:
        xlsx_bytes = _build_xlsx_bytes(rule.rule_name, headers, rows)

    html_body = _wrap_html_email(
        title=rule.rule_name,
        intro=intro,
        kpis=kpis,
        table_headers=headers[:8],  # Keep email HTML table compact; full columns in XLSX
        table_rows=[r[:8] for r in rows],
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

    sent_ok = 0
    failed_cnt = 0
    for r_email, r_name in recipients:
        try:
            if not is_smtp_configured():
                raise RuntimeError("SMTP is not configured in backend/.env")
            send_email(
                to_email=r_email,
                subject=content["subject"],
                html_body=content["html_body"],
                from_email=rule.sender_email,
                from_name=rule.sender_name,
                attachment_bytes=content["attachment_bytes"],
                attachment_filename=content["attachment_filename"],
            )
            sent_ok += 1
            db.add(EmailDispatchRecipient(
                job_id=job.id,
                recipient_email=r_email,
                recipient_name=r_name,
                status="SENT",
            ))
        except Exception as exc:
            failed_cnt += 1
            db.add(EmailDispatchRecipient(
                job_id=job.id,
                recipient_email=r_email,
                recipient_name=r_name,
                status="FAILED",
                error_message=str(exc),
            ))

    job.sent_count = sent_ok
    job.failed_count = failed_cnt
    db.commit()
    db.refresh(job)
    return job
