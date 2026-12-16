from pydantic import BaseModel
from typing import Optional, List, Dict, Any
from datetime import date, datetime

class TokenResponse(BaseModel):
    access_token: str
    token_type: str
    user: Dict[str, Any]
    authorized_tiles: List[Dict[str, Any]]

class UserLogin(BaseModel):
    username: str
    password: str

class UserCreate(BaseModel):
    username: str
    email: Optional[str] = None
    full_name: str
    password: str
    role_id: int
    warehouse_id: Optional[int] = None

class PasswordReset(BaseModel):
    new_password: str

class CountEntryInput(BaseModel):
    quantity: int
    expiry_date: Optional[date] = None

class CountSubmission(BaseModel):
    product_id: int
    count_type: str # 'CARTON', 'LOOSE', 'DISPLAY'
    quantity: Optional[int] = None
    expiry_date: Optional[date] = None
    entries: Optional[List[CountEntryInput]] = None
    change_reason_key: Optional[str] = None

class SalesUpdateRequest(BaseModel):
    record_id: int
    sales_qty: int

class RemarksUpdateRequest(BaseModel):
    record_id: int
    remarks: str

class ShipmentArrivalCreate(BaseModel):
    warehouse_id: Optional[int] = None
    arrival_type: str = "SEA_SHIPMENT"
    shipment_number: Optional[str] = None # e.g. "01/26", "02/26"
    invoice_number: Optional[str] = None
    lot_size: Optional[str] = None
    freight_type: Optional[str] = "CONTAINER" # 'CONTAINER' or 'AIRLOT'
    vessel_name: Optional[str] = None
    tracking_bl_number: Optional[str] = None # BL or AWB Number
    container_number: Optional[str] = None # Container or Airlot Number
    supplier_name: Optional[str] = None
    received_date: date
    items: List[Dict[str, Any]] # product_id, batch_number, expiry_date, total_cartons, total_units, cartons_received, units_received, shortage_units, remarks

class ShipmentArrivalUpdate(BaseModel):
    arrival_type: Optional[str] = None
    invoice_number: Optional[str] = None
    lot_size: Optional[str] = None
    freight_type: Optional[str] = None
    vessel_name: Optional[str] = None
    tracking_bl_number: Optional[str] = None
    container_number: Optional[str] = None
    supplier_name: Optional[str] = None
    received_date: Optional[date] = None
    items: Optional[List[Dict[str, Any]]] = None
    edit_reason: str
    confirm_finalized_override: bool = False


class ShipmentArrivalDeleteRequest(BaseModel):
    delete_reason: str
    confirm_finalized_override: bool = False


class TransferCreate(BaseModel):
    warehouse_id: Optional[int] = None
    to_warehouse_id: int
    transfer_number: Optional[str] = None
    transfer_date: Optional[date] = None # Transfer Initiation Date
    lot_size: Optional[str] = None
    driver_name: Optional[str] = None
    vehicle_plate: Optional[str] = None
    notes: Optional[str] = None
    items: List[Dict[str, Any]] # product_id, batch_number, carton_packing, cartons_dispatched, dispatched_qty, item_category, custom_item_name

class LookupValueCreate(BaseModel):
    lookup_type_code: str
    key: str
    label: str
    sort_order: Optional[int] = 0

class ProductAliasInput(BaseModel):
    warehouse_id: Optional[int] = None  # None = All Warehouses
    external_code: Optional[str] = None
    external_name: str

class ProductCreate(BaseModel):
    product_type: str = "Medicines" # 'Medicines' or 'Promotional Articles'
    sku: Optional[str] = None
    name: str
    product_packaging: Optional[str] = None
    category: Optional[str] = None # Therapeutic Class / Category
    units_per_carton: int = 1
    unit_of_measure: Optional[str] = "Box"
    unit_price: Optional[float] = 0.0
    aliases: Optional[List[ProductAliasInput]] = None

class ProductUpdate(BaseModel):
    product_type: Optional[str] = None
    sku: Optional[str] = None
    name: Optional[str] = None
    product_packaging: Optional[str] = None
    category: Optional[str] = None
    units_per_carton: Optional[int] = None
    unit_of_measure: Optional[str] = None
    unit_price: Optional[float] = None
    is_active: Optional[bool] = None
    aliases: Optional[List[ProductAliasInput]] = None

class ProductBulkCreate(BaseModel):
    products: List[ProductCreate]


class OpeningStockLotInput(BaseModel):
    batch_number: Optional[str] = None
    expiry_date: Optional[date] = None
    total_units: int = 0


class OpeningStockItemInput(BaseModel):
    product_id: int
    carton_qty: int = 0
    loose_qty: int = 0
    display_qty: int = 0
    total_units: Optional[int] = None
    batch_number: Optional[str] = None
    expiry_date: Optional[date] = None
    lots: Optional[List[OpeningStockLotInput]] = None
    remarks: Optional[str] = None


class OpeningStockSaveRequest(BaseModel):
    opening_date: date
    finalize_and_lock: bool = False
    amendment_reason: Optional[str] = None
    items: List[OpeningStockItemInput]


class OpeningStockUnlockRequest(BaseModel):
    reason: str


class TransferItemVerifyInput(BaseModel):
    item_id: int
    received_cartons: int = 0
    received_loose_qty: int = 0


class TransferVerifyApproveRequest(BaseModel):
    items: Optional[List[TransferItemVerifyInput]] = None
    verification_notes: Optional[str] = None


class MonthlyRectifyLotInput(BaseModel):
    expiry_date: Optional[date] = None
    cartons: Optional[int] = None
    loose: Optional[int] = None


class MonthlyItemRectifyRequest(BaseModel):
    carton_count: Optional[int] = None
    loose_count: Optional[int] = None
    display_count: Optional[int] = None
    carton_lots: Optional[List[MonthlyRectifyLotInput]] = None
    loose_lots: Optional[List[MonthlyRectifyLotInput]] = None
    reason: Optional[str] = "Manual Inventory Rectification"

