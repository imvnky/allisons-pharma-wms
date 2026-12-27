import calendar
import re
from pydantic import BaseModel, BeforeValidator
from typing import Optional, List, Dict, Any, Annotated
from datetime import date, datetime


def normalize_month_year_expiry(val: Any) -> Optional[date]:
    """
    Accepts 'YYYY-MM', 'MM/YYYY', or full 'YYYY-MM-DD' strings (as well as date/datetime).
    Month/Year-only inputs resolve to the last calendar day of that expiry month (pharma standard).
    """
    if val is None or val == "":
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    s = str(val).strip()
    if not s or s in ("—", "-", "null", "None"):
        return None
    m_ym = re.match(r"^(\d{4})-(\d{1,2})$", s)
    if m_ym:
        y, m = int(m_ym.group(1)), int(m_ym.group(2))
        if 1 <= m <= 12:
            return date(y, m, calendar.monthrange(y, m)[1])
        raise ValueError(f"Invalid expiry month '{s}'")
    m_my = re.match(r"^(\d{1,2})[/-](\d{4})$", s)
    if m_my:
        m, y = int(m_my.group(1)), int(m_my.group(2))
        if 1 <= m <= 12:
            return date(y, m, calendar.monthrange(y, m)[1])
        raise ValueError(f"Invalid expiry month/year '{s}'")
    return date.fromisoformat(s[:10])


ExpiryDateField = Annotated[Optional[date], BeforeValidator(normalize_month_year_expiry)]

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_optional_email(val: Any) -> Optional[str]:
    if val is None:
        return None
    s = str(val).strip().lower()
    if not s:
        return None
    if not _EMAIL_RE.match(s) or len(s) > 100:
        raise ValueError("Please enter a valid email address.")
    return s


EmailOptionalField = Annotated[Optional[str], BeforeValidator(normalize_optional_email)]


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
    email: EmailOptionalField = None
    full_name: Optional[str] = ""
    password: str
    role_id: int
    warehouse_id: Optional[int] = None


class UserUpdate(BaseModel):
    full_name: Optional[str] = ""
    email: EmailOptionalField = None
    role_id: int
    warehouse_id: Optional[int] = None


class UserStatusUpdate(BaseModel):
    is_active: bool
    reason: Optional[str] = None


class PasswordReset(BaseModel):
    new_password: str
    force_change_on_login: bool = True
    reason: Optional[str] = None


class ForgotPasswordRequest(BaseModel):
    identifier: str


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str

class CountEntryInput(BaseModel):
    quantity: int
    expiry_date: ExpiryDateField = None

class CountSubmission(BaseModel):
    product_id: int
    count_type: str # 'CARTON', 'LOOSE', 'DISPLAY'
    warehouse_id: Optional[int] = None
    quantity: Optional[int] = None
    expiry_date: ExpiryDateField = None
    entries: Optional[List[CountEntryInput]] = None
    change_reason_key: Optional[str] = None

class BulkCountItem(BaseModel):
    product_id: int
    quantity: Optional[int] = None
    expiry_date: ExpiryDateField = None
    entries: Optional[List[CountEntryInput]] = None
    change_reason_key: Optional[str] = None

class BulkCountSubmission(BaseModel):
    count_type: str # 'CARTON', 'LOOSE', 'DISPLAY'
    warehouse_id: Optional[int] = None
    items: List[BulkCountItem]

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


class TransferUpdate(BaseModel):
    to_warehouse_id: int
    transfer_date: Optional[date] = None
    lot_size: Optional[str] = None
    driver_name: Optional[str] = None
    vehicle_plate: Optional[str] = None
    notes: Optional[str] = None
    items: List[Dict[str, Any]]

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


class BulkAliasCommitRow(BaseModel):
    product_id: Optional[int] = None
    aliases: List[ProductAliasInput] = []


class BulkAliasCommitRequest(BaseModel):
    mode: str = "MERGE"  # "MERGE" (add new, skip blanks/dupes) or "OVERWRITE"
    rows: List[BulkAliasCommitRow]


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
    expiry_date: ExpiryDateField = None
    cartons: Optional[int] = None
    loose: Optional[int] = None


class MonthlyItemRectifyRequest(BaseModel):
    carton_count: Optional[int] = None
    loose_count: Optional[int] = None
    display_count: Optional[int] = None
    carton_lots: Optional[List[MonthlyRectifyLotInput]] = None
    loose_lots: Optional[List[MonthlyRectifyLotInput]] = None
    reason: Optional[str] = "Manual Inventory Rectification"


class MonthlyItemRemarksRequest(BaseModel):
    remarks: str = ""


class CountingExpiryRulesUpdate(BaseModel):
    mandatory_expiry_carton: Optional[bool] = None
    mandatory_expiry_loose: Optional[bool] = None

