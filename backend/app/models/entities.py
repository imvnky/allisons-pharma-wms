from sqlalchemy import (
    Column, Integer, String, Text, Boolean, Numeric, Date, DateTime, ForeignKey, JSON, UniqueConstraint
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.core.database import Base

class Warehouse(Base):
    __tablename__ = "warehouses"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(50), unique=True, nullable=False) # 'MULEMBA', 'PALANCA', 'LOBITO'
    name = Column(String(100), nullable=False)
    city = Column(String(50), default="Luanda")
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # One-time Go-Live / UAT Opening Stock initialization lock + governed unlock audit
    opening_stock_locked = Column(Boolean, default=False, nullable=False)
    opening_stock_date = Column(Date, nullable=True)
    opening_stock_locked_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    opening_stock_locked_at = Column(DateTime(timezone=True), nullable=True)
    opening_stock_amended = Column(Boolean, default=False, nullable=False)
    opening_stock_edit_count = Column(Integer, default=0, nullable=False)
    opening_stock_last_unlocked_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    opening_stock_last_unlocked_at = Column(DateTime(timezone=True), nullable=True)
    opening_stock_last_unlock_reason = Column(String(255), nullable=True)

    users = relationship("User", back_populates="warehouse", foreign_keys="User.warehouse_id")
    sessions = relationship("InventorySession", back_populates="warehouse")
    arrivals = relationship("ShipmentArrival", back_populates="warehouse")
    opening_locker = relationship("User", foreign_keys=[opening_stock_locked_by])
    opening_unlocker = relationship("User", foreign_keys=[opening_stock_last_unlocked_by])

class Role(Base):
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(50), unique=True, nullable=False) # 'SUPER_ADMIN', 'HQ_ADMIN', 'SUPERVISOR', etc.
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
    is_system_role = Column(Boolean, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    users = relationship("User", back_populates="role")
    tile_permissions = relationship("TileRolePermission", back_populates="role", cascade="all, delete-orphan")
    sub_permissions = relationship("RoleSubPermission", back_populates="role", cascade="all, delete-orphan")

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(100), unique=True, index=True, nullable=True)
    full_name = Column(String(100), nullable=False)
    hashed_password = Column(String(255), nullable=False)
    must_change_password = Column(Boolean, default=False, nullable=False)
    temp_password_hash = Column(String(255), nullable=True)
    temp_password_expires_at = Column(DateTime(timezone=True), nullable=True)
    token_version = Column(Integer, default=1, nullable=False)
    password_changed_at = Column(DateTime(timezone=True), nullable=True)
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=False)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=True) # None for HQ/SuperAdmin
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    role = relationship("Role", back_populates="users")
    warehouse = relationship("Warehouse", back_populates="users", foreign_keys=[warehouse_id])

class DashboardTile(Base):
    __tablename__ = "dashboard_tiles"

    id = Column(Integer, primary_key=True, index=True)
    tile_key = Column(String(50), unique=True, nullable=False) # 'RECONCILIATION', 'CARTON_COUNTING', etc.
    title = Column(String(100), nullable=False)
    route_path = Column(String(100), nullable=False)
    category = Column(String(50), nullable=False) # 'Floor Counting', 'Reconciliation', 'Shipments', etc.
    icon = Column(String(50), nullable=True)
    sort_order = Column(Integer, default=0)

    role_permissions = relationship("TileRolePermission", back_populates="tile", cascade="all, delete-orphan")
    sub_permissions = relationship("TileSubPermission", back_populates="tile", cascade="all, delete-orphan")

class TileRolePermission(Base):
    __tablename__ = "tile_role_permissions"

    id = Column(Integer, primary_key=True, index=True)
    tile_id = Column(Integer, ForeignKey("dashboard_tiles.id", ondelete="CASCADE"), nullable=False)
    role_id = Column(Integer, ForeignKey("roles.id", ondelete="CASCADE"), nullable=False)

    tile = relationship("DashboardTile", back_populates="role_permissions")
    role = relationship("Role", back_populates="tile_permissions")

class TileSubPermission(Base):
    __tablename__ = "tile_sub_permissions"

    id = Column(Integer, primary_key=True, index=True)
    tile_id = Column(Integer, ForeignKey("dashboard_tiles.id", ondelete="CASCADE"), nullable=False)
    code = Column(String(50), nullable=False) # 'VIEW', 'SUBMIT', 'EDIT_SALES', 'APPROVE'
    label = Column(String(100), nullable=False)

    tile = relationship("DashboardTile", back_populates="sub_permissions")
    role_assignments = relationship("RoleSubPermission", back_populates="sub_permission", cascade="all, delete-orphan")

class RoleSubPermission(Base):
    __tablename__ = "role_sub_permissions"

    id = Column(Integer, primary_key=True, index=True)
    role_id = Column(Integer, ForeignKey("roles.id", ondelete="CASCADE"), nullable=False)
    sub_permission_id = Column(Integer, ForeignKey("tile_sub_permissions.id", ondelete="CASCADE"), nullable=False)

    role = relationship("Role", back_populates="sub_permissions")
    sub_permission = relationship("TileSubPermission", back_populates="role_assignments")

class LookupType(Base):
    __tablename__ = "lookup_types"

    code = Column(String(50), primary_key=True) # 'DISPLAY_REASON', 'DISCREPANCY_CAUSE', etc.
    name = Column(String(100), nullable=False)

    values = relationship("LookupValue", back_populates="lookup_type", cascade="all, delete-orphan")

class LookupValue(Base):
    __tablename__ = "lookup_values"

    id = Column(Integer, primary_key=True, index=True)
    lookup_type_code = Column(String(50), ForeignKey("lookup_types.code"), nullable=False)
    key = Column(String(50), nullable=False)
    label = Column(String(150), nullable=False)
    sort_order = Column(Integer, default=0)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    lookup_type = relationship("LookupType", back_populates="values")

class Product(Base):
    __tablename__ = "products"

    id = Column(Integer, primary_key=True, index=True)
    sku = Column(String(50), unique=True, index=True, nullable=False)
    name = Column(String(150), nullable=False)
    product_type = Column(String(50), default="Medicines", nullable=False) # 'Medicines' or 'Promotional Articles'
    product_packaging = Column(String(100), nullable=True) # e.g. '10x10 Blister', '100ml Bottle'
    category = Column(String(100), nullable=False) # Therapeutic Class for Medicines, or 'Promotional Articles'
    units_per_carton = Column(Integer, default=1, nullable=False)
    unit_of_measure = Column(String(50), default="Units")
    unit_price = Column(Numeric(12, 2), default=0.00)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

class InventorySession(Base):
    __tablename__ = "inventory_sessions"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "audit_date", name="uq_inventory_session_wh_date"),
    )

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False, index=True)
    audit_date = Column(Date, nullable=False, index=True)
    audit_cycle_number = Column(String(50), nullable=True) # e.g. "AUD-MUL-20261122"
    status = Column(String(30), default="UNDER_PROCESS") # 'NOT_STARTED', 'UNDER_PROCESS', 'INVENTORY_DONE'
    finalized_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    finalized_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    warehouse = relationship("Warehouse", back_populates="sessions")
    reconciliation_records = relationship("DailyReconciliationRecord", back_populates="session", cascade="all, delete-orphan")
    physical_counts = relationship("PhysicalCount", back_populates="session", cascade="all, delete-orphan")

class DailyReconciliationRecord(Base):
    __tablename__ = "daily_reconciliation_records"

    id = Column(Integer, primary_key=True, index=True)
    docket_number = Column(String(50), nullable=True) # e.g. "VAR-2026-0001"
    session_id = Column(Integer, ForeignKey("inventory_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False, index=True)
    
    opening_stock = Column(Integer, default=0, nullable=False)
    arrivals_qty = Column(Integer, default=0, nullable=False)
    sea_arrivals_qty = Column(Integer, default=0, nullable=False)
    air_arrivals_qty = Column(Integer, default=0, nullable=False)
    internal_arrivals_qty = Column(Integer, default=0, nullable=False)
    transfers_qty = Column(Integer, default=0, nullable=False)
    sales_qty = Column(Integer, default=0, nullable=False) # Entered manually by Supervisor
    
    carton_count = Column(Integer, default=0, nullable=False)
    loose_count = Column(Integer, default=0, nullable=False)
    display_count = Column(Integer, default=0, nullable=False)
    
    required_stock = Column(Integer, default=0, nullable=False)
    physical_stock = Column(Integer, default=0, nullable=False)
    difference = Column(Integer, default=0, nullable=False)
    
    remarks = Column(Text, nullable=True)
    is_physical_reset = Column(Boolean, default=False, nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    session = relationship("InventorySession", back_populates="reconciliation_records")
    product = relationship("Product")

class PhysicalCount(Base):
    __tablename__ = "physical_counts"

    id = Column(Integer, primary_key=True, index=True)
    ticket_number = Column(String(50), index=True, nullable=True) # e.g. "CNT-2026-0001"
    request_id = Column(String(50), nullable=True) # e.g. "REQ-20261122-A8C3F"
    session_id = Column(Integer, ForeignKey("inventory_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    monthly_cycle_id = Column(Integer, ForeignKey("monthly_inventory_cycles.id", ondelete="SET NULL"), nullable=True, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False, index=True)
    submitted_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    count_type = Column(String(20), nullable=False) # 'CARTON', 'LOOSE', 'DISPLAY'
    quantity = Column(Integer, nullable=False)
    expiry_date = Column(Date, nullable=True)
    change_reason_key = Column(String(50), nullable=True) # Required for display change
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    session = relationship("InventorySession", back_populates="physical_counts")
    product = relationship("Product")
    user = relationship("User")

class ShipmentArrival(Base):
    __tablename__ = "shipment_arrivals"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False)
    shipment_number = Column(String(50), nullable=True) # e.g. "01/26", "02/26"
    invoice_number = Column(String(100), nullable=True)
    lot_size = Column(String(100), nullable=True)
    freight_type = Column(String(50), default="CONTAINER") # 'CONTAINER' or 'AIRLOT'
    arrival_type = Column(String(50), nullable=False) # 'SEA_SHIPMENT', 'AIR_FREIGHT', 'LOCAL_SUPPLIER'
    vessel_name = Column(String(100), nullable=True)
    tracking_bl_number = Column(String(100), nullable=True) # BL Number / Air Waybill
    container_number = Column(String(100), nullable=True) # Container or Airlot Number
    supplier_name = Column(String(150), nullable=True)
    received_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    received_date = Column(Date, nullable=False)
    status = Column(String(30), default="VERIFIED")
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    is_edited = Column(Boolean, default=False, nullable=False)
    edit_count = Column(Integer, default=0, nullable=False)
    edited_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    edited_at = Column(DateTime(timezone=True), nullable=True)
    edit_reason = Column(String(255), nullable=True)

    is_deleted = Column(Boolean, default=False, nullable=False)
    deleted_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True)
    delete_reason = Column(String(255), nullable=True)

    warehouse = relationship("Warehouse", back_populates="arrivals")
    items = relationship("ShipmentArrivalItem", back_populates="arrival", cascade="all, delete-orphan")
    receiver = relationship("User", foreign_keys=[received_by])
    editor = relationship("User", foreign_keys=[edited_by])
    deleter = relationship("User", foreign_keys=[deleted_by])
    audit_logs = relationship("ShipmentArrivalAuditLog", back_populates="arrival", cascade="all, delete-orphan")


class ShipmentArrivalAuditLog(Base):
    __tablename__ = "shipment_arrival_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    arrival_id = Column(Integer, ForeignKey("shipment_arrivals.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(30), nullable=False) # 'EDIT' or 'SOFT_DELETE'
    performed_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    performed_at = Column(DateTime(timezone=True), server_default=func.now())
    reason = Column(String(255), nullable=False)
    previous_snapshot = Column(JSON, nullable=True)
    new_snapshot = Column(JSON, nullable=True)

    arrival = relationship("ShipmentArrival", back_populates="audit_logs")
    actor = relationship("User", foreign_keys=[performed_by])

class ShipmentArrivalItem(Base):
    __tablename__ = "shipment_arrival_items"

    id = Column(Integer, primary_key=True, index=True)
    arrival_id = Column(Integer, ForeignKey("shipment_arrivals.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)
    batch_number = Column(String(50), nullable=True)
    expiry_date = Column(Date, nullable=True)
    total_cartons = Column(Integer, default=0, nullable=False) # Expected / Manifest Cartons
    total_units = Column(Integer, default=0, nullable=False) # Expected Units
    cartons_received = Column(Integer, default=0, nullable=False)
    units_received = Column(Integer, default=0, nullable=False)
    shortage_units = Column(Integer, default=0, nullable=False) # Shortage Units (Total - Received)
    remarks = Column(String(255), nullable=True)

    arrival = relationship("ShipmentArrival", back_populates="items")
    product = relationship("Product")

class Transfer(Base):
    __tablename__ = "transfers"

    id = Column(Integer, primary_key=True, index=True)
    transfer_number = Column(String(50), unique=True, index=True, nullable=False)
    from_warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False)
    to_warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False)
    dispatched_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    transfer_date = Column(Date, nullable=True) # Selected Transfer Initiation Date
    lot_size = Column(String(100), nullable=True)
    dispatched_at = Column(DateTime(timezone=True), server_default=func.now())
    driver_name = Column(String(100), nullable=True)
    vehicle_plate = Column(String(50), nullable=True)
    status = Column(String(30), default="IN_TRANSIT") # 'DRAFT', 'IN_TRANSIT', 'APPROVED', 'DISCREPANCY'
    approved_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    verified_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    verified_at = Column(DateTime(timezone=True), nullable=True)
    verification_status = Column(String(30), nullable=True) # 'MATCHED' | 'DISCREPANCY'
    verification_notes = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)

    items = relationship("TransferItem", back_populates="transfer", cascade="all, delete-orphan")
    from_warehouse = relationship("Warehouse", foreign_keys=[from_warehouse_id])
    to_warehouse = relationship("Warehouse", foreign_keys=[to_warehouse_id])
    approver = relationship("User", foreign_keys=[approved_by])
    verifier = relationship("User", foreign_keys=[verified_by])

class TransferItem(Base):
    __tablename__ = "transfer_items"

    id = Column(Integer, primary_key=True, index=True)
    transfer_id = Column(Integer, ForeignKey("transfers.id", ondelete="CASCADE"), nullable=False)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=True)
    item_category = Column(String(30), default="MEDICINE", nullable=False) # 'MEDICINE' or 'GIFT_ARTICLE'
    custom_item_name = Column(String(150), nullable=True)
    batch_number = Column(String(50), nullable=True)
    expiry_date = Column(Date, nullable=True)
    carton_packing = Column(Integer, default=1, nullable=False) # Carton Packing (How much Qty in a Carton)
    cartons_dispatched = Column(Integer, default=0, nullable=False) # Quantity of Cartons
    sent_loose_qty = Column(Integer, default=0, nullable=False) # Optional loose units sent
    dispatched_qty = Column(Integer, nullable=False) # Total Units (cartons * packing + loose)
    received_cartons = Column(Integer, nullable=True)
    received_loose_qty = Column(Integer, nullable=True)
    received_qty = Column(Integer, nullable=True)
    variance_units = Column(Integer, nullable=True)
    verification_status = Column(String(20), nullable=True) # 'MATCHED' | 'SHORTAGE' | 'SURPLUS'

    transfer = relationship("Transfer", back_populates="items")
    product = relationship("Product")

class ApiLog(Base):
    __tablename__ = "api_logs"

    id = Column(Integer, primary_key=True, index=True)
    request_id = Column(String(50), index=True, nullable=True) # e.g. "REQ-20261122-A8C3F"
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    message = Column(String(255), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    username = Column(String(50), nullable=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=True)
    level = Column(String(20), default="INFO", index=True) # 'INFO', 'WARN', 'ERROR'
    error_stack = Column(Text, nullable=True)
    payload = Column(JSON, nullable=True)
    module_name = Column(String(100), nullable=True)
    file_name = Column(String(100), nullable=True)
    method_name = Column(String(100), nullable=True)
    activity_title = Column(String(150), nullable=True)
    status_code = Column(Integer, nullable=True)
    latency_ms = Column(Numeric(8, 2), nullable=True)


class ProductCodeAlias(Base):
    __tablename__ = "product_code_aliases"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=True, index=True) # NULL = All Warehouses
    external_code = Column(String(100), index=True, nullable=True)
    external_name = Column(String(200), nullable=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    product = relationship("Product")
    warehouse = relationship("Warehouse")


class MonthlyInventoryCycle(Base):
    __tablename__ = "monthly_inventory_cycles"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False, index=True)
    cycle_month = Column(String(7), nullable=False, index=True) # e.g. "2026-05"
    period_start_date = Column(Date, nullable=True)
    period_end_date = Column(Date, nullable=True)
    cycle_code = Column(String(50), unique=True, nullable=False) # e.g. "INV-PALANCA-202605-01"
    status = Column(String(20), default="ACTIVE", nullable=False) # 'ACTIVE', 'COMPLETED'
    started_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    started_at = Column(DateTime(timezone=True), server_default=func.now())
    stopped_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    stopped_at = Column(DateTime(timezone=True), nullable=True)
    monthly_sales_uploaded = Column(Boolean, default=False, nullable=False)
    monthly_sales_filename = Column(String(255), nullable=True)
    notes = Column(Text, nullable=True)

    warehouse = relationship("Warehouse")
    starter = relationship("User", foreign_keys=[started_by])
    stopper = relationship("User", foreign_keys=[stopped_by])
    items = relationship("MonthlyInventoryItem", back_populates="cycle", cascade="all, delete-orphan")


class MonthlyInventoryItem(Base):
    __tablename__ = "monthly_inventory_items"

    id = Column(Integer, primary_key=True, index=True)
    cycle_id = Column(Integer, ForeignKey("monthly_inventory_cycles.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id"), nullable=False)

    opening_stock = Column(Integer, default=0, nullable=False)
    arrivals_qty = Column(Integer, default=0, nullable=False)
    sea_arrivals_qty = Column(Integer, default=0, nullable=False)
    air_arrivals_qty = Column(Integer, default=0, nullable=False)
    internal_arrivals_qty = Column(Integer, default=0, nullable=False)
    transfers_qty = Column(Integer, default=0, nullable=False)
    sales_qty = Column(Integer, default=0, nullable=False)

    carton_count = Column(Integer, default=0, nullable=False)
    loose_count = Column(Integer, default=0, nullable=False)
    display_count = Column(Integer, default=0, nullable=False)

    book_stock = Column(Integer, default=0, nullable=False)
    physical_stock = Column(Integer, default=0, nullable=False)
    variance = Column(Integer, default=0, nullable=False)
    remarks = Column(Text, nullable=True)
    is_physical_reset = Column(Boolean, default=False, nullable=False)
    is_rectified = Column(Boolean, default=False, nullable=False)
    rectified_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    rectified_at = Column(DateTime(timezone=True), nullable=True)
    rectified_reason = Column(String(255), nullable=True)
    rectified_carton_lots = Column(JSON, nullable=True)
    rectified_loose_lots = Column(JSON, nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    cycle = relationship("MonthlyInventoryCycle", back_populates="items")
    product = relationship("Product")
    rectifier = relationship("User", foreign_keys=[rectified_by])
    rectification_logs = relationship("MonthlyInventoryRectificationLog", back_populates="monthly_item", cascade="all, delete-orphan")


class MonthlyInventoryRectificationLog(Base):
    __tablename__ = "monthly_inventory_rectifications"

    id = Column(Integer, primary_key=True, index=True)
    cycle_id = Column(Integer, ForeignKey("monthly_inventory_cycles.id", ondelete="CASCADE"), nullable=False, index=True)
    monthly_item_id = Column(Integer, ForeignKey("monthly_inventory_items.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False)
    performed_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    performed_at = Column(DateTime(timezone=True), server_default=func.now())
    reason = Column(String(255), nullable=True)
    previous_values = Column(JSON, nullable=True)
    new_values = Column(JSON, nullable=True)

    cycle = relationship("MonthlyInventoryCycle")
    monthly_item = relationship("MonthlyInventoryItem", back_populates="rectification_logs")
    product = relationship("Product")
    actor = relationship("User", foreign_keys=[performed_by])


class SalesUploadLog(Base):
    __tablename__ = "sales_upload_logs"

    id = Column(Integer, primary_key=True, index=True)
    upload_type = Column(String(20), nullable=False) # 'DAILY' or 'MONTHLY'
    warehouse_id = Column(Integer, ForeignKey("warehouses.id"), nullable=False)
    target_date = Column(Date, nullable=True)
    cycle_id = Column(Integer, ForeignKey("monthly_inventory_cycles.id", ondelete="SET NULL"), nullable=True)
    filename = Column(String(255), nullable=False)
    request_id = Column(String(50), nullable=True)
    uploaded_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    total_rows = Column(Integer, default=0, nullable=False)
    matched_rows = Column(Integer, default=0, nullable=False)
    unmatched_rows = Column(Integer, default=0, nullable=False)
    total_units_sold = Column(Integer, default=0, nullable=False)
    total_sales_amount = Column(Numeric(14, 2), default=0.0, nullable=False)
    status = Column(String(20), default="ACTIVE", nullable=False)  # 'ACTIVE' | 'SUPERSEDED' | 'REVERSED'
    previous_sales_snapshot = Column(Text, nullable=True)  # JSON map {product_id: prior_sales_qty}
    created_alias_ids = Column(Text, nullable=True)  # JSON list [alias_id, ...]
    reversed_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    reversed_at = Column(DateTime(timezone=True), nullable=True)
    reversal_reason = Column(String(500), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    warehouse = relationship("Warehouse")
    uploader = relationship("User", foreign_keys=[uploaded_by])
    reverser = relationship("User", foreign_keys=[reversed_by])


class WarehouseOpeningStock(Base):
    __tablename__ = "warehouse_opening_stocks"
    __table_args__ = (
        UniqueConstraint("warehouse_id", "product_id", name="uq_opening_stock_wh_prod"),
    )

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    opening_date = Column(Date, nullable=False)
    carton_qty = Column(Integer, default=0, nullable=False)
    loose_qty = Column(Integer, default=0, nullable=False)
    display_qty = Column(Integer, default=0, nullable=False)
    total_units = Column(Integer, default=0, nullable=False)
    batch_number = Column(String(50), nullable=True)
    expiry_date = Column(Date, nullable=True)
    remarks = Column(String(255), nullable=True)
    entered_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    warehouse = relationship("Warehouse")
    product = relationship("Product")
    actor = relationship("User", foreign_keys=[entered_by])


class WarehouseOpeningStockAuditLog(Base):
    __tablename__ = "warehouse_opening_stock_audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    action = Column(String(30), nullable=False)  # 'COMMIT_LOCK', 'UNLOCK', 'RECOMMIT_LOCK'
    performed_by = Column(Integer, ForeignKey("users.id"), nullable=False)
    performed_at = Column(DateTime(timezone=True), server_default=func.now())
    reason = Column(String(255), nullable=True)
    previous_snapshot = Column(JSON, nullable=True)
    new_snapshot = Column(JSON, nullable=True)

    warehouse = relationship("Warehouse")
    actor = relationship("User", foreign_keys=[performed_by])


class WarehouseOpeningStockLot(Base):
    __tablename__ = "warehouse_opening_stock_lots"

    id = Column(Integer, primary_key=True, index=True)
    warehouse_id = Column(Integer, ForeignKey("warehouses.id", ondelete="CASCADE"), nullable=False, index=True)
    product_id = Column(Integer, ForeignKey("products.id", ondelete="CASCADE"), nullable=False, index=True)
    opening_date = Column(Date, nullable=False)
    batch_number = Column(String(50), nullable=True)
    expiry_date = Column(Date, nullable=True)
    total_units = Column(Integer, default=0, nullable=False)
    remarks = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    warehouse = relationship("Warehouse")
    product = relationship("Product")


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key = Column(String(100), primary_key=True)
    bool_value = Column(Boolean, default=True, nullable=False)
    updated_by = Column(Integer, ForeignKey("users.id"), nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    updater = relationship("User", foreign_keys=[updated_by])


class NotificationRule(Base):
    __tablename__ = "notification_rules"

    id = Column(Integer, primary_key=True, index=True)
    rule_code = Column(String(80), unique=True, index=True, nullable=False)
    rule_name = Column(String(150), nullable=False)
    rule_type = Column(String(30), nullable=False) # 'SCHEDULED_REPORT' or 'EVENT_TRIGGER'
    is_enabled = Column(Boolean, default=False, nullable=False)
    sender_email = Column(String(150), default="noreply@amaldina.com", nullable=False)
    sender_name = Column(String(150), default="Amaldina • Alisons IMS", nullable=False)
    warehouse_scope = Column(String(120), default="ALL", nullable=False) # 'ALL' or comma-separated warehouse IDs
    schedule_frequency = Column(String(30), default="DAILY", nullable=False) # 'DAILY', 'WEEKLY', 'MONTHLY', 'INTERVAL_HOURS'
    schedule_time = Column(String(10), default="08:00", nullable=False) # 'HH:MM'
    schedule_day = Column(Integer, nullable=True) # 0-6 for WEEKLY, 1-28 for MONTHLY
    interval_hours = Column(Integer, default=24, nullable=False)
    timezone = Column(String(64), default="Africa/Luanda", nullable=False)
    subject_template = Column(String(255), nullable=False)
    body_intro_template = Column(Text, nullable=True)
    signature_html = Column(Text, nullable=True)
    attach_excel = Column(Boolean, default=True, nullable=False)
    auto_include_supervisor = Column(Boolean, default=False, nullable=False)
    last_run_slot = Column(String(64), nullable=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    recipients = relationship("NotificationRecipient", back_populates="rule", cascade="all, delete-orphan")


class NotificationRecipient(Base):
    __tablename__ = "notification_recipients"

    id = Column(Integer, primary_key=True, index=True)
    rule_id = Column(Integer, ForeignKey("notification_rules.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    email = Column(String(150), nullable=False)
    display_name = Column(String(150), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    rule = relationship("NotificationRule", back_populates="recipients")
    user = relationship("User")


class EmailDispatchJob(Base):
    __tablename__ = "email_dispatch_jobs"

    id = Column(Integer, primary_key=True, index=True)
    rule_code = Column(String(80), index=True, nullable=False)
    job_title = Column(String(200), nullable=False)
    triggered_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    triggered_by_name = Column(String(150), default="System Scheduler", nullable=False)
    trigger_mode = Column(String(30), default="SCHEDULER", nullable=False) # 'SCHEDULER', 'EVENT', 'TEST_DRAFT'
    sender_email = Column(String(150), nullable=False)
    sender_name = Column(String(150), nullable=False)
    subject = Column(String(255), nullable=False)
    rendered_html = Column(Text, nullable=True)
    attachment_filename = Column(String(255), nullable=True)
    attachment_path = Column(String(500), nullable=True)
    total_recipients = Column(Integer, default=0, nullable=False)
    sent_count = Column(Integer, default=0, nullable=False)
    failed_count = Column(Integer, default=0, nullable=False)
    request_id = Column(String(50), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)

    recipients = relationship("EmailDispatchRecipient", back_populates="job", cascade="all, delete-orphan")


class EmailDispatchRecipient(Base):
    __tablename__ = "email_dispatch_recipients"

    id = Column(Integer, primary_key=True, index=True)
    job_id = Column(Integer, ForeignKey("email_dispatch_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    recipient_email = Column(String(150), nullable=False)
    recipient_name = Column(String(150), nullable=True)
    status = Column(String(20), default="SENT", nullable=False) # 'SENT', 'FAILED'
    error_message = Column(Text, nullable=True)
    provider_message_id = Column(String(120), nullable=True, index=True)
    relay_response = Column(String(255), nullable=True)
    delivery_status = Column(String(30), default="QUEUED_AT_RELAY", nullable=True) # 'QUEUED_AT_RELAY', 'DELIVERED', 'BOUNCED', 'DELAYED', 'COMPLAINED', 'FAILED'
    delivery_detail = Column(Text, nullable=True)
    delivery_updated_at = Column(DateTime(timezone=True), nullable=True)
    sent_at = Column(DateTime(timezone=True), server_default=func.now())

    job = relationship("EmailDispatchJob", back_populates="recipients")

