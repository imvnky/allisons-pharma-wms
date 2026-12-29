import io
from datetime import date, datetime
from zoneinfo import ZoneInfo
import openpyxl

from app.models.entities import (
    Warehouse,
    User,
    Product,
    InventorySession,
    DailyReconciliationRecord,
    ShipmentArrival,
    ShipmentArrivalItem,
    Transfer,
    TransferItem,
    NotificationRule,
)
from app.db.init_db import ensure_feature_tiles
from app.services.email_report_builder import build_rule_email_content
from tests.conftest import make_auth_headers


def test_daily_book_email_xlsx_has_consolidated_detailed_banner_conditional_cols_and_clean_expiry(db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()
    p_pcm = db_session.query(Product).filter(Product.sku == "SKU-PCM-100").first()

    rule = db_session.query(NotificationRule).filter(NotificationRule.rule_code == "REPORT_DAILY_BOOK").first()
    assert rule is not None
    today = datetime.now(ZoneInfo(rule.timezone or "Africa/Luanda")).date()
    exp1 = date(today.year + 2, 8, 28)
    exp2 = date(today.year + 2, 9, 15)

    # Sea arrival ONLY today (no Air, no Internal WH Arrival, no Transfers Out)
    arr = ShipmentArrival(
        warehouse_id=mulemba.id,
        shipment_number="SEA-UAT-01",
        arrival_type="SEA_SHIPMENT",
        freight_type="CONTAINER",
        received_by=sa.id,
        received_date=today,
        status="VERIFIED",
    )
    db_session.add(arr)
    db_session.flush()
    db_session.add_all([
        ShipmentArrivalItem(
            arrival_id=arr.id,
            product_id=p_amx.id,
            batch_number="M1359",
            expiry_date=exp1,
            total_cartons=5,
            total_units=120,
            cartons_received=5,
            units_received=120,
        ),
        ShipmentArrivalItem(
            arrival_id=arr.id,
            product_id=p_amx.id,
            batch_number="MONTHLY-2026-12",
            expiry_date=exp2,
            total_cartons=2,
            total_units=48,
            cartons_received=2,
            units_received=48,
        ),
    ])

    s_m = InventorySession(warehouse_id=mulemba.id, audit_date=today, status="UNDER_PROCESS")
    s_p = InventorySession(warehouse_id=palanca.id, audit_date=today, status="UNDER_PROCESS")
    db_session.add_all([s_m, s_p])
    db_session.flush()
    db_session.add_all([
        DailyReconciliationRecord(
            session_id=s_m.id, product_id=p_amx.id,
            opening_stock=200, arrivals_qty=168, sea_arrivals_qty=168, sales_qty=20, required_stock=348,
        ),
        DailyReconciliationRecord(
            session_id=s_p.id, product_id=p_amx.id,
            opening_stock=50, sales_qty=10, required_stock=40,
        ),
        DailyReconciliationRecord(
            session_id=s_m.id, product_id=p_pcm.id,
            opening_stock=0, sales_qty=0, required_stock=0,
        ),
    ])
    db_session.commit()

    # 1. Verify English workbook
    res_en = build_rule_email_content(db_session, rule, extra_ctx={"language": "en"})
    assert res_en["attachment_bytes"]
    wb_en = openpyxl.load_workbook(io.BytesIO(res_en["attachment_bytes"]))
    assert wb_en.sheetnames == ["Consolidated", "Detailed"]

    ws_c = wb_en["Consolidated"]
    row1_text = str(ws_c.cell(row=1, column=1).value)
    row2_text = str(ws_c.cell(row=2, column=1).value)
    assert "AMALDINA" in row1_text
    assert "Consolidated" in row1_text
    assert today.strftime("%d/%m/%Y") in row2_text
    assert "All Warehouses" in row2_text

    c_headers = [ws_c.cell(row=3, column=i).value for i in range(1, ws_c.max_column + 1)]
    assert "Pack Size" not in c_headers
    assert "Sea Arrival" in c_headers
    assert "Air Arrival" not in c_headers
    assert "Internal WH Arrivals" not in c_headers
    assert "Transfers Out" not in c_headers
    assert "Sales" in c_headers
    assert "Book Stock" in c_headers

    ws_d = wb_en["Detailed"]
    d_headers = [ws_d.cell(row=3, column=i).value for i in range(1, ws_d.max_column + 1)]
    assert "Overall Sales" in d_headers
    assert "Overall Book Stock" in d_headers
    assert "Mulemba Sales" in d_headers
    assert "Palanca Book Stock" in d_headers
    assert "Air Arrival" not in d_headers
    assert "Transfers Out" not in d_headers

    # Check UI-matching stacked MM/YYYY expiry cell without raw [M1359] or [MONTHLY-...]
    exp_col_c = c_headers.index("Expiry (FEFO)") + 1
    exp_col_d = d_headers.index("Expiry (FEFO)") + 1
    amx_row_c = next(r for r in range(4, ws_c.max_row) if ws_c.cell(row=r, column=1).value == "SKU-AMX-500")
    amx_row_d = next(r for r in range(4, ws_d.max_row) if ws_d.cell(row=r, column=1).value == "SKU-AMX-500")

    exp_val_c = str(ws_c.cell(row=amx_row_c, column=exp_col_c).value)
    assert exp1.strftime("%m/%Y") in exp_val_c
    assert exp2.strftime("%m/%Y") in exp_val_c
    assert "\n" in exp_val_c
    assert "M1359" not in exp_val_c
    assert "MONTHLY-2026-12" not in exp_val_c
    assert str(exp1) not in exp_val_c  # no raw YYYY-MM-DD

    exp_val_d = str(ws_d.cell(row=amx_row_d, column=exp_col_d).value)
    assert "ctn" in exp_val_d
    assert "MONTHLY-2026-12" not in exp_val_d
    assert ws_c.cell(row=ws_c.max_row, column=2).value == "Grand Total"

    # 2. Verify Portuguese workbook
    res_pt = build_rule_email_content(db_session, rule, extra_ctx={"language": "pt"})
    wb_pt = openpyxl.load_workbook(io.BytesIO(res_pt["attachment_bytes"]))
    assert wb_pt.sheetnames == ["Consolidado", "Detalhado"]
    ws_dp = wb_pt["Detalhado"]
    dp_headers = [ws_dp.cell(row=3, column=i).value for i in range(1, ws_dp.max_column + 1)]
    assert "Vendas Globais" in dp_headers
    assert "Stock Contab. Global" in dp_headers
    assert "Chegada Mar" in dp_headers
    assert "Chegada Ar" not in dp_headers
    exp_val_dp = str(ws_dp.cell(row=amx_row_d, column=dp_headers.index("Validade (FEFO)") + 1).value)
    assert "cx" in exp_val_dp
    assert ws_dp.cell(row=ws_dp.max_row, column=2).value == "Total Geral"


def test_daily_book_email_zero_activity_vs_all_channels_and_single_wh_scope(db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    palanca = db_session.query(Warehouse).filter(Warehouse.code == "PALANCA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    p_amx = db_session.query(Product).filter(Product.sku == "SKU-AMX-500").first()

    rule = db_session.query(NotificationRule).filter(NotificationRule.rule_code == "REPORT_DAILY_BOOK").first()
    rule.timezone = "Africa/Luanda"
    rule.warehouse_scope = "ALL"
    db_session.flush()
    today = datetime.now(ZoneInfo("Africa/Luanda")).date()

    # Scenario A: Zero arrival/transfer activity across all branches
    res_zero = build_rule_email_content(db_session, rule, extra_ctx={"language": "en"})
    wb_zero = openpyxl.load_workbook(io.BytesIO(res_zero["attachment_bytes"]))
    for sname in ("Consolidated", "Detailed"):
        ws = wb_zero[sname]
        hdrs = [ws.cell(row=3, column=i).value for i in range(1, ws.max_column + 1)]
        for hidden_col in ("Sea Arrival", "Air Arrival", "Internal WH Arrivals", "Transfers Out"):
            assert hidden_col not in hdrs
        assert ("Overall Sales" if sname == "Detailed" else "Sales") in hdrs
        assert ("Overall Book Stock" if sname == "Detailed" else "Book Stock") in hdrs

    # Scenario B: All 4 channels active simultaneously (Sea + Air + Approved Transfer In + Transfer Out)
    exp_d = date(today.year + 1, 11, 20)
    sea_arr = ShipmentArrival(
        warehouse_id=mulemba.id, shipment_number="SEA-99", arrival_type="SEA_SHIPMENT",
        freight_type="CONTAINER", received_by=sa.id, received_date=today, status="VERIFIED",
    )
    air_arr = ShipmentArrival(
        warehouse_id=mulemba.id, shipment_number="AIR-88", arrival_type="AIR_FREIGHT",
        freight_type="AIRLOT", received_by=sa.id, received_date=today, status="VERIFIED",
    )
    db_session.add_all([sea_arr, air_arr])
    db_session.flush()
    db_session.add_all([
        ShipmentArrivalItem(arrival_id=sea_arr.id, product_id=p_amx.id, expiry_date=exp_d, total_cartons=1, total_units=24, cartons_received=1, units_received=24),
        ShipmentArrivalItem(arrival_id=air_arr.id, product_id=p_amx.id, expiry_date=exp_d, total_cartons=1, total_units=24, cartons_received=1, units_received=24),
    ])
    trf_in = Transfer(
        transfer_number="01/26", from_warehouse_id=palanca.id, to_warehouse_id=mulemba.id,
        dispatched_by=sa.id, transfer_date=today, status="APPROVED", approved_by=sa.id,
    )
    trf_out = Transfer(
        transfer_number="02/26", from_warehouse_id=mulemba.id, to_warehouse_id=palanca.id,
        dispatched_by=sa.id, transfer_date=today, status="IN_TRANSIT",
    )
    db_session.add_all([trf_in, trf_out])
    db_session.flush()
    db_session.add_all([
        TransferItem(transfer_id=trf_in.id, product_id=p_amx.id, cartons_dispatched=1, dispatched_qty=24, received_qty=24, expiry_date=exp_d),
        TransferItem(transfer_id=trf_out.id, product_id=p_amx.id, cartons_dispatched=0, dispatched_qty=10, expiry_date=exp_d),
    ])
    db_session.commit()

    res_all4 = build_rule_email_content(db_session, rule, extra_ctx={"language": "en"})
    wb_all4 = openpyxl.load_workbook(io.BytesIO(res_all4["attachment_bytes"]))
    for sname in ("Consolidated", "Detailed"):
        ws = wb_all4[sname]
        hdrs = [ws.cell(row=3, column=i).value for i in range(1, ws.max_column + 1)]
        for col_name in ("Sea Arrival", "Air Arrival", "Internal WH Arrivals", "Transfers Out"):
            assert col_name in hdrs

    # Scenario C: Single-warehouse scope renders movement breakdown column on Detailed without multi-branch columns
    rule.warehouse_scope = str(mulemba.id)
    db_session.commit()
    res_single = build_rule_email_content(db_session, rule, extra_ctx={"language": "en"})
    wb_single = openpyxl.load_workbook(io.BytesIO(res_single["attachment_bytes"]))
    assert wb_single.sheetnames == ["Consolidated", "Detailed"]
    ws_sd = wb_single["Detailed"]
    sd_hdrs = [ws_sd.cell(row=3, column=i).value for i in range(1, ws_sd.max_column + 1)]
    assert "Overall Sales" in sd_hdrs
    assert "Warehouse Breakdown" in sd_hdrs
    assert "Overall Book Stock" in sd_hdrs
    assert "Palanca Sales" not in sd_hdrs
    amx_r = next(r for r in range(4, ws_sd.max_row) if ws_sd.cell(row=r, column=1).value == "SKU-AMX-500")
    bd_text = str(ws_sd.cell(row=amx_r, column=sd_hdrs.index("Warehouse Breakdown") + 1).value)
    assert "ARRIVAL_SEA" in bd_text and "TRANSFER_OUT" in bd_text


def test_future_timezone_preview_guard_and_http_api_uat_rbac(client, db_session):
    ensure_feature_tiles(db_session)
    mulemba = db_session.query(Warehouse).filter(Warehouse.code == "MULEMBA").first()
    sa = db_session.query(User).filter(User.username == "admin.test").first()
    hq = db_session.query(User).filter(User.username == "hq.test").first()
    sup = db_session.query(User).filter(User.username == "supervisor.mulemba").first()

    sa_headers = make_auth_headers(sa.username, "SUPER_ADMIN", sa.id, None)
    hq_headers = make_auth_headers(hq.username, "HQ_ADMIN", hq.id, None)
    sup_headers = make_auth_headers(sup.username, "SUPERVISOR", sup.id, mulemba.id)

    rule = db_session.query(NotificationRule).filter(NotificationRule.rule_code == "REPORT_DAILY_BOOK").first()
    # Set ahead timezone (+14:00 Pacific/Kiritimati) to guarantee audit_date >= server date;
    # ensure preview NEVER creates future-dated InventorySession rows
    rule.timezone = "Pacific/Kiritimati"
    db_session.commit()

    server_today = date.today()
    preview_res = client.post(f"/api/v1/email-center/rules/{rule.id}/preview", headers=sa_headers)
    assert preview_res.status_code == 200, preview_res.text
    assert preview_res.json()["attachment_filename"].startswith("Daily_Book_Stock_")
    future_sessions = db_session.query(InventorySession).filter(InventorySession.audit_date > server_today).count()
    assert future_sessions == 0

    # Supervisor forbidden from Email Center preview
    assert client.post(f"/api/v1/email-center/rules/{rule.id}/preview", headers=sup_headers).status_code == 403
    assert client.post(f"/api/v1/email-center/rules/{rule.id}/preview", headers=hq_headers).status_code == 403

    # Daily Book API end-to-end verification (Consolidated & Detailed) for HQ & SA vs Supervisor isolation
    r_all_det = client.get(
        f"/api/v1/reconciliation/sheet?target_date={server_today}&warehouse_id=ALL&include_details=true",
        headers=hq_headers,
    )
    assert r_all_det.status_code == 200
    assert r_all_det.json()["is_consolidated"] is True
    assert len(r_all_det.json()["records"]) >= 3

    r_sup = client.get(
        f"/api/v1/reconciliation/sheet?target_date={server_today}&warehouse_id={mulemba.id}&include_details=true",
        headers=sup_headers,
    )
    assert r_sup.status_code == 200
    assert all("warehouse_breakdown" not in rec for rec in r_sup.json()["records"])

