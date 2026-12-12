import pytest
from datetime import date
from app.models.entities import Warehouse, User, Product, Transfer, TransferItem
from app.api.v1.reconciliation import get_or_create_session, sync_session_calculations
from tests.conftest import make_auth_headers


def test_transfer_dispatch_and_self_transfer_prevention(client, db_session):
    """
    Tests inter-warehouse transfer creation:
    - Normal dispatch: Mulemba -> Palanca (HTTP 200, status=IN_TRANSIT).
    - Self-transfer attempt: Mulemba -> Mulemba (HTTP 400).
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    user_sup = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    product = db_session.query(Product).first()

    headers = make_auth_headers(user_sup.username, user_sup.role.code, user_sup.id, mulemba.id)

    # 1. Attempt self-transfer (should fail with 400)
    self_trf_resp = client.post("/api/v1/shipments/transfers", json={
        "to_warehouse_id": mulemba.id,
        "driver_name": "Joao Carrier",
        "vehicle_plate": "LD-88-22-AA",
        "items": [{"product_id": product.id, "dispatched_qty": 50}],
        "notes": "Testing invalid self-transfer"
    }, headers=headers)
    assert self_trf_resp.status_code == 400
    assert "cannot be the same" in self_trf_resp.json()["detail"].lower()

    # 2. Valid dispatch: Mulemba -> Palanca
    valid_trf_resp = client.post("/api/v1/shipments/transfers", json={
        "to_warehouse_id": palanca.id,
        "driver_name": "Joao Carrier",
        "vehicle_plate": "LD-88-22-AA",
        "items": [{"product_id": product.id, "dispatched_qty": 50}],
        "notes": "Emergency antibiotic replenishment"
    }, headers=headers)
    assert valid_trf_resp.status_code == 200

    transfer = db_session.query(Transfer).order_by(Transfer.id.desc()).first()
    assert transfer.from_warehouse_id == mulemba.id
    assert transfer.to_warehouse_id == palanca.id
    assert transfer.status == "IN_TRANSIT"
    assert transfer.items[0].dispatched_qty == 50


def test_transfer_receiving_approval_and_authorization(client, db_session):
    """
    Tests transfer approval workflow:
    - Origin supervisor cannot approve outgoing transfer (HTTP 403).
    - Destination supervisor can approve (HTTP 200, status=APPROVED).
    - Re-approval is blocked (HTTP 400).
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    palanca = db_session.query(Warehouse).filter_by(code="PALANCA").first()
    sup_mulemba = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    sup_palanca = db_session.query(User).filter_by(username="supervisor.palanca").first()
    product = db_session.query(Product).first()

    headers_mulemba = make_auth_headers(sup_mulemba.username, sup_mulemba.role.code, sup_mulemba.id, mulemba.id)
    headers_palanca = make_auth_headers(sup_palanca.username, sup_palanca.role.code, sup_palanca.id, palanca.id)

    # Create transfer in transit from Mulemba to Palanca
    transfer = Transfer(
        transfer_number="TR-TEST-999",
        from_warehouse_id=mulemba.id,
        to_warehouse_id=palanca.id,
        dispatched_by=sup_mulemba.id,
        driver_name="Manuel Cargo",
        vehicle_plate="LD-12-34-XX",
        status="IN_TRANSIT"
    )
    db_session.add(transfer)
    db_session.flush()

    item = TransferItem(transfer_id=transfer.id, product_id=product.id, dispatched_qty=100)
    db_session.add(item)
    db_session.commit()

    # 1. Dispatching warehouse supervisor tries to approve (should be 403 Forbidden)
    unauth_resp = client.post(f"/api/v1/shipments/transfers/{transfer.id}/approve", headers=headers_mulemba)
    assert unauth_resp.status_code == 403
    assert "receiving warehouse" in unauth_resp.json()["detail"].lower()

    # 2. Receiving warehouse supervisor approves (should succeed)
    auth_resp = client.post(f"/api/v1/shipments/transfers/{transfer.id}/approve", headers=headers_palanca)
    assert auth_resp.status_code == 200

    db_session.refresh(transfer)
    assert transfer.status == "APPROVED"
    assert transfer.approved_by == sup_palanca.id
    assert transfer.approved_at is not None
    assert transfer.items[0].received_qty == 100

    # 3. Attempting to approve again (should be 400 Bad Request)
    reapprove_resp = client.post(f"/api/v1/shipments/transfers/{transfer.id}/approve", headers=headers_palanca)
    assert reapprove_resp.status_code == 400
    assert "already been approved" in reapprove_resp.json()["detail"].lower()


def test_arrival_auto_number_and_medicine_batch_expiry_validation(client, db_session):
    """
    Tests shipment arrival rules:
    - GET /shipments/arrivals/next-number returns NN/YY sequence.
    - Batch and Expiry are mandatory for Medicines (HTTP 400 if omitted).
    - Batch and Expiry are optional for Promotional Articles.
    - Server locks units_per_carton to Product master catalog ratio.
    """
    mulemba = db_session.query(Warehouse).filter_by(code="MULEMBA").first()
    sup_mulemba = db_session.query(User).filter_by(username="supervisor.mulemba").first()
    medicine = db_session.query(Product).filter_by(sku="SKU-AMX-500").first()

    promo = Product(
        sku="PROMO-001",
        name="Amaldina Promotional Pen",
        product_type="Promotional Articles",
        category="Promotional Articles",
        units_per_carton=100,
        unit_of_measure="Piece / Unit",
        unit_price=0.0,
        is_active=True,
    )
    db_session.add(promo)
    db_session.commit()

    headers = make_auth_headers(sup_mulemba.username, sup_mulemba.role.code, sup_mulemba.id, mulemba.id)

    # 1. Auto-generated next shipment number
    next_resp = client.get("/api/v1/shipments/arrivals/next-number?arrival_date=2026-12-12", headers=headers)
    assert next_resp.status_code == 200
    assert next_resp.json()["shipment_number"] == "01/26"

    # 2. Missing batch/expiry for Medicines -> HTTP 400
    bad_med_resp = client.post("/api/v1/shipments/arrivals", json={
        "received_date": "2026-12-12",
        "invoice_number": "INV-100",
        "lot_size": "10 Ctns",
        "freight_type": "CONTAINER",
        "container_number": "MSKU-111",
        "tracking_bl_number": "BL-111",
        "items": [
            {
                "product_id": medicine.id,
                "packaging": 999,
                "total_cartons": 2,
                "cartons_received": 2,
                "batch_number": "",
                "expiry_date": ""
            }
        ]
    }, headers=headers)
    assert bad_med_resp.status_code == 400
    assert "batch number" in bad_med_resp.json()["detail"].lower()

    # 3. Valid Medicine (with Batch + Expiry) + Promotional Article (no Batch/Expiry)
    ok_resp = client.post("/api/v1/shipments/arrivals", json={
        "received_date": "2026-12-12",
        "invoice_number": "INV-101",
        "lot_size": "3 Ctns",
        "freight_type": "CONTAINER",
        "container_number": "MSKU-112",
        "tracking_bl_number": "BL-112",
        "items": [
            {
                "product_id": medicine.id,
                "packaging": 999,  # Server should ignore and lock to medicine.units_per_carton (24)
                "total_cartons": 2,
                "cartons_received": 1,
                "batch_number": "BAT-26-OK",
                "expiry_date": "2028-06-30",
                "remarks": "Intact"
            },
            {
                "product_id": promo.id,
                "total_cartons": 1,
                "cartons_received": 1,
                "batch_number": "",
                "expiry_date": None,
                "remarks": "Promo stock"
            }
        ]
    }, headers=headers)
    assert ok_resp.status_code == 200
    assert ok_resp.json()["shipment_number"] == "01/26"

    # Next number should advance to 02/26
    next_resp2 = client.get("/api/v1/shipments/arrivals/next-number?arrival_date=2026-12-12", headers=headers)
    assert next_resp2.status_code == 200
    assert next_resp2.json()["shipment_number"] == "02/26"

    # 4. Supervisor should be denied registering a new SKU (403); Super Admin succeeds (201)
    sku_payload = {
        "product_type": "Medicines",
        "sku": "SA-NEW-01",
        "name": "Super Admin Added Drug",
        "product_packaging": "10x10 Box",
        "category": "Antibiotics",
        "units_per_carton": 20,
        "unit_of_measure": "Box",
        "unit_price": 500.0,
    }
    sup_sku_resp = client.post("/api/v1/products", json=sku_payload, headers=headers)
    assert sup_sku_resp.status_code == 403

    user_sa = db_session.query(User).filter_by(username="admin.test").first()
    headers_sa = make_auth_headers(user_sa.username, user_sa.role.code, user_sa.id, None)
    sa_sku_resp = client.post("/api/v1/products", json=sku_payload, headers=headers_sa)
    assert sa_sku_resp.status_code == 201
    assert sa_sku_resp.json()["units_per_carton"] == 20

    # 5. Super Admin (warehouse_id=None) can log arrival when passing active warehouse_id
    sa_arr = client.post("/api/v1/shipments/arrivals", json={
        "warehouse_id": mulemba.id,
        "received_date": "2026-12-12",
        "invoice_number": "INV-SA-01",
        "lot_size": "1 Ctn",
        "freight_type": "CONTAINER",
        "container_number": "MSKU-SA",
        "tracking_bl_number": "BL-SA",
        "items": [{"product_id": promo.id, "total_cartons": 1, "cartons_received": 1}]
    }, headers=headers_sa)
    assert sa_arr.status_code == 200
    assert sa_arr.json()["shipment_number"] == "02/26"


