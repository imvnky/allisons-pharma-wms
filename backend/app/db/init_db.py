from datetime import date
from sqlalchemy.orm import Session
from sqlalchemy import text
from app.core.database import Base, engine, SessionLocal
from app.core.security import hash_password
from app.models.entities import (
    Warehouse, Role, User, DashboardTile, TileRolePermission,
    TileSubPermission, RoleSubPermission, LookupType, LookupValue, Product,
    WarehouseOpeningStock, WarehouseOpeningStockAuditLog, WarehouseOpeningStockLot,
    MonthlyInventoryRectificationLog, SystemSetting, NotificationRule
)

def run_migrations():
    """Idempotently creates new tables and adds newly introduced columns to PostgreSQL."""
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as e:
        print(f"[Table Create Notice] {e}")

    try:
        if engine.dialect.name == "postgresql":
            with engine.begin() as conn:
                conn.execute(text("""
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS shipment_number VARCHAR(50);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(100);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS lot_size VARCHAR(100);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS freight_type VARCHAR(50) DEFAULT 'CONTAINER';
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS is_edited BOOLEAN DEFAULT FALSE;
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS edit_count INTEGER DEFAULT 0;
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS edited_by INTEGER REFERENCES users(id);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS edit_reason VARCHAR(255);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE;
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS deleted_by INTEGER REFERENCES users(id);
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
                    ALTER TABLE shipment_arrivals ADD COLUMN IF NOT EXISTS delete_reason VARCHAR(255);
                    UPDATE shipment_arrivals SET is_edited = FALSE WHERE is_edited IS NULL;
                    UPDATE shipment_arrivals SET edit_count = 0 WHERE edit_count IS NULL;
                    UPDATE shipment_arrivals SET is_deleted = FALSE WHERE is_deleted IS NULL;

                    ALTER TABLE shipment_arrival_items ADD COLUMN IF NOT EXISTS total_cartons INTEGER DEFAULT 0;
                    ALTER TABLE shipment_arrival_items ADD COLUMN IF NOT EXISTS total_units INTEGER DEFAULT 0;
                    ALTER TABLE shipment_arrival_items ADD COLUMN IF NOT EXISTS shortage_units INTEGER DEFAULT 0;
                    ALTER TABLE shipment_arrival_items ADD COLUMN IF NOT EXISTS remarks VARCHAR(255);
                    ALTER TABLE shipment_arrival_items ALTER COLUMN batch_number DROP NOT NULL;
                    ALTER TABLE shipment_arrival_items ALTER COLUMN expiry_date DROP NOT NULL;

                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS transfer_date DATE;
                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS lot_size VARCHAR(100);

                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS carton_packing INTEGER DEFAULT 1;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS cartons_dispatched INTEGER DEFAULT 0;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS item_category VARCHAR(30) DEFAULT 'MEDICINE';
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS custom_item_name VARCHAR(150);
                    ALTER TABLE transfer_items ALTER COLUMN product_id DROP NOT NULL;
                    UPDATE transfer_items SET item_category = 'MEDICINE' WHERE item_category IS NULL;

                    ALTER TABLE inventory_sessions ADD COLUMN IF NOT EXISTS audit_cycle_number VARCHAR(50);
                    ALTER TABLE physical_counts ADD COLUMN IF NOT EXISTS ticket_number VARCHAR(50);
                    ALTER TABLE physical_counts ADD COLUMN IF NOT EXISTS request_id VARCHAR(50);
                    ALTER TABLE daily_reconciliation_records ADD COLUMN IF NOT EXISTS docket_number VARCHAR(50);
                    ALTER TABLE api_logs ADD COLUMN IF NOT EXISTS request_id VARCHAR(50);

                    ALTER TABLE products ADD COLUMN IF NOT EXISTS product_type VARCHAR(50) DEFAULT 'Medicines';
                    ALTER TABLE products ADD COLUMN IF NOT EXISTS product_packaging VARCHAR(100);
                    ALTER TABLE products ALTER COLUMN category TYPE VARCHAR(100);
                    ALTER TABLE products ALTER COLUMN unit_of_measure TYPE VARCHAR(50);
                    UPDATE products SET product_type = 'Medicines' WHERE product_type IS NULL;

                    ALTER TABLE physical_counts ADD COLUMN IF NOT EXISTS monthly_cycle_id INTEGER;
                    ALTER TABLE daily_reconciliation_records ADD COLUMN IF NOT EXISTS is_physical_reset BOOLEAN DEFAULT FALSE;

                    ALTER TABLE product_code_aliases ADD COLUMN IF NOT EXISTS warehouse_id INTEGER;
                    ALTER TABLE product_code_aliases ALTER COLUMN external_code DROP NOT NULL;
                    ALTER TABLE product_code_aliases DROP CONSTRAINT IF EXISTS product_code_aliases_external_code_key;
                    DROP INDEX IF EXISTS ix_product_code_aliases_external_code;
                    CREATE INDEX IF NOT EXISTS ix_product_code_aliases_external_code ON product_code_aliases (external_code);

                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_locked BOOLEAN DEFAULT FALSE;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_date DATE;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_locked_by INTEGER REFERENCES users(id);
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_locked_at TIMESTAMPTZ;
                    UPDATE warehouses SET opening_stock_locked = FALSE WHERE opening_stock_locked IS NULL;
                    ALTER TABLE warehouses ALTER COLUMN opening_stock_locked SET NOT NULL;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_amended BOOLEAN DEFAULT FALSE;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_edit_count INTEGER DEFAULT 0;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_last_unlocked_by INTEGER REFERENCES users(id);
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_last_unlocked_at TIMESTAMPTZ;
                    ALTER TABLE warehouses ADD COLUMN IF NOT EXISTS opening_stock_last_unlock_reason VARCHAR(255);
                    UPDATE warehouses SET opening_stock_amended = FALSE WHERE opening_stock_amended IS NULL;
                    UPDATE warehouses SET opening_stock_edit_count = 0 WHERE opening_stock_edit_count IS NULL;

                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS expiry_date DATE;
                    ALTER TABLE monthly_inventory_cycles ADD COLUMN IF NOT EXISTS period_start_date DATE;
                    ALTER TABLE monthly_inventory_cycles ADD COLUMN IF NOT EXISTS period_end_date DATE;
                    UPDATE monthly_inventory_cycles
                    SET period_start_date = to_date(cycle_month || '-01', 'YYYY-MM-DD')
                    WHERE period_start_date IS NULL AND cycle_month ~ '^[0-9]{4}-[0-9]{2}$';
                    UPDATE monthly_inventory_cycles
                    SET period_end_date = (date_trunc('month', period_start_date) + interval '1 month - 1 day')::date
                    WHERE period_end_date IS NULL AND period_start_date IS NOT NULL;

                    ALTER TABLE warehouse_opening_stocks ADD COLUMN IF NOT EXISTS batch_number VARCHAR(50);
                    ALTER TABLE warehouse_opening_stocks ADD COLUMN IF NOT EXISTS expiry_date DATE;

                    ALTER TABLE physical_counts ADD COLUMN IF NOT EXISTS expiry_date DATE;

                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS verified_by INTEGER REFERENCES users(id);
                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS verification_status VARCHAR(30);
                    ALTER TABLE transfers ADD COLUMN IF NOT EXISTS verification_notes TEXT;
                    UPDATE transfers SET verification_status = 'MATCHED' WHERE status = 'APPROVED' AND verification_status IS NULL;

                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS sent_loose_qty INTEGER DEFAULT 0;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS received_cartons INTEGER;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS received_loose_qty INTEGER;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS variance_units INTEGER;
                    ALTER TABLE transfer_items ADD COLUMN IF NOT EXISTS verification_status VARCHAR(20);
                    UPDATE transfer_items SET sent_loose_qty = 0 WHERE sent_loose_qty IS NULL;

                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS is_rectified BOOLEAN DEFAULT FALSE;
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS rectified_by INTEGER REFERENCES users(id);
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS rectified_at TIMESTAMPTZ;
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS rectified_reason VARCHAR(255);
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS rectified_carton_lots JSON;

                    ALTER TABLE notification_rules ADD COLUMN IF NOT EXISTS signature_html TEXT;
                    ALTER TABLE notification_rules ALTER COLUMN warehouse_scope TYPE VARCHAR(120);
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS rectified_loose_lots JSON;
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS sea_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS air_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                    ALTER TABLE monthly_inventory_items ADD COLUMN IF NOT EXISTS internal_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                    UPDATE monthly_inventory_items SET is_rectified = FALSE WHERE is_rectified IS NULL;

                    ALTER TABLE daily_reconciliation_records ADD COLUMN IF NOT EXISTS sea_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                    ALTER TABLE daily_reconciliation_records ADD COLUMN IF NOT EXISTS air_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                    ALTER TABLE daily_reconciliation_records ADD COLUMN IF NOT EXISTS internal_arrivals_qty INTEGER NOT NULL DEFAULT 0;
                """))

            # Isolate user identity/password governance columns in their own committed transaction
            with engine.begin() as u_conn:
                u_conn.execute(text("""
                    ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
                    UPDATE users SET email = NULL WHERE email IS NOT NULL AND trim(email) = '';
                    ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN DEFAULT FALSE;
                    ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password_hash VARCHAR(255);
                    ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password_expires_at TIMESTAMPTZ;
                    ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER DEFAULT 1;
                    ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ;
                    UPDATE users SET must_change_password = FALSE WHERE must_change_password IS NULL;
                    UPDATE users SET token_version = 1 WHERE token_version IS NULL;
                    ALTER TABLE users ALTER COLUMN must_change_password SET NOT NULL;
                    ALTER TABLE users ALTER COLUMN token_version SET NOT NULL;
                """))

            with engine.begin() as s_conn:
                s_conn.execute(text("""
                    CREATE TABLE IF NOT EXISTS system_settings (
                        key VARCHAR(100) PRIMARY KEY,
                        bool_value BOOLEAN NOT NULL DEFAULT TRUE,
                        updated_by INTEGER REFERENCES users(id),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    );
                    INSERT INTO system_settings (key, bool_value) VALUES ('mandatory_expiry_carton', TRUE) ON CONFLICT (key) DO NOTHING;
                    INSERT INTO system_settings (key, bool_value) VALUES ('mandatory_expiry_loose', TRUE) ON CONFLICT (key) DO NOTHING;

                    CREATE INDEX IF NOT EXISTS idx_inv_sessions_wh_date ON inventory_sessions (warehouse_id, audit_date);
                    CREATE INDEX IF NOT EXISTS idx_daily_rec_sess_prod ON daily_reconciliation_records (session_id, product_id);
                    CREATE INDEX IF NOT EXISTS idx_phys_counts_sess_prod ON physical_counts (session_id, product_id);
                    CREATE INDEX IF NOT EXISTS idx_phys_counts_cycle_prod ON physical_counts (monthly_cycle_id, product_id);
                    CREATE INDEX IF NOT EXISTS idx_monthly_items_cycle_prod ON monthly_inventory_items (cycle_id, product_id);
                    CREATE INDEX IF NOT EXISTS idx_api_logs_created_at ON api_logs (created_at DESC);
                """))

            # Idempotent governance & revert columns for sales_upload_logs
            with engine.begin() as su_conn:
                su_conn.execute(text("""
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'ACTIVE';
                    UPDATE sales_upload_logs SET status = 'ACTIVE' WHERE status IS NULL;
                    ALTER TABLE sales_upload_logs ALTER COLUMN status SET NOT NULL;
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS previous_sales_snapshot TEXT;
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS created_alias_ids TEXT;
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS reversed_by INTEGER REFERENCES users(id);
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
                    ALTER TABLE sales_upload_logs ADD COLUMN IF NOT EXISTS reversal_reason VARCHAR(500);
                    CREATE INDEX IF NOT EXISTS idx_sales_upload_logs_scope_status
                        ON sales_upload_logs (warehouse_id, upload_type, target_date, status);
                    UPDATE sales_upload_logs AS older
                    SET status = 'SUPERSEDED'
                    FROM sales_upload_logs AS newer
                    WHERE older.status = 'ACTIVE'
                      AND newer.status = 'ACTIVE'
                      AND older.id < newer.id
                      AND older.warehouse_id = newer.warehouse_id
                      AND older.upload_type = newer.upload_type
                      AND (
                          (older.upload_type = 'DAILY' AND older.target_date IS NOT NULL AND older.target_date = newer.target_date)
                          OR (older.upload_type = 'MONTHLY' AND older.cycle_id IS NOT NULL AND older.cycle_id = newer.cycle_id)
                      );
                """))

            # Idempotent delivery tracking columns for email_dispatch_recipients
            with engine.begin() as em_conn:
                em_conn.execute(text("""
                    ALTER TABLE email_dispatch_recipients ADD COLUMN IF NOT EXISTS provider_message_id VARCHAR(120);
                    ALTER TABLE email_dispatch_recipients ADD COLUMN IF NOT EXISTS relay_response VARCHAR(255);
                    ALTER TABLE email_dispatch_recipients ADD COLUMN IF NOT EXISTS delivery_status VARCHAR(30) DEFAULT 'QUEUED_AT_RELAY';
                    ALTER TABLE email_dispatch_recipients ADD COLUMN IF NOT EXISTS delivery_detail TEXT;
                    ALTER TABLE email_dispatch_recipients ADD COLUMN IF NOT EXISTS delivery_updated_at TIMESTAMPTZ;
                    UPDATE email_dispatch_recipients
                    SET delivery_status = CASE WHEN status = 'FAILED' THEN 'FAILED' ELSE 'QUEUED_AT_RELAY' END
                    WHERE delivery_status IS NULL;
                    CREATE INDEX IF NOT EXISTS idx_email_dispatch_recip_provider_id
                        ON email_dispatch_recipients (provider_message_id);
                """))

            # Isolate unique session index in its own transaction so legacy duplicate rows cannot roll back prior DDL
            try:
                with engine.begin() as idx_conn:
                    idx_conn.execute(text("""
                        CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_session_wh_date
                        ON inventory_sessions (warehouse_id, audit_date);
                    """))
            except Exception as uq_err:
                print(f"[Unique Session Index Notice] {uq_err}")

            Base.metadata.create_all(bind=engine)
            print("Database columns verified and migrated successfully.")

            sess = SessionLocal()
            try:
                ensure_feature_tiles(sess)
            finally:
                sess.close()
    except Exception as e:
        print(f"[Migration Notice] {e}")

    ensure_product_lookups()


def ensure_feature_tiles(db: Session):
    """Idempotently ensures feature tiles such as DAILY_BOOK_HISTORY exist on existing databases."""
    reconcil_tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "RECONCILIATION").first()
    if reconcil_tile and reconcil_tile.title == "Daily Reconciliation Sheet":
        reconcil_tile.title = "Daily Book Stock"

    hist_tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "DAILY_BOOK_HISTORY").first()
    if not hist_tile:
        hist_tile = DashboardTile(
            tile_key="DAILY_BOOK_HISTORY",
            title="Daily Book Stock - Historical View",
            route_path="/reconciliation",
            category="Reconciliation",
            icon="History",
            sort_order=5,
        )
        db.add(hist_tile)
        db.flush()

        view_sub = TileSubPermission(
            tile_id=hist_tile.id,
            code="VIEW",
            label="View Historical Daily Sheets & Sales Uploads",
        )
        db.add(view_sub)
        db.flush()

        role_sa = db.query(Role).filter(Role.code == "SUPER_ADMIN").first()
        if role_sa:
            db.add(TileRolePermission(tile_id=hist_tile.id, role_id=role_sa.id))
            db.add(RoleSubPermission(role_id=role_sa.id, sub_permission_id=view_sub.id))

    cross_tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "DAILY_BOOK_CROSS_WH_DEMAND").first()
    if not cross_tile:
        cross_tile = DashboardTile(
            tile_key="DAILY_BOOK_CROSS_WH_DEMAND",
            title="Daily Book Stock - Cross-Warehouse Demand Comparison",
            route_path="/reconciliation",
            category="Reconciliation",
            icon="ArrowLeftRight",
            sort_order=6,
        )
        db.add(cross_tile)
        db.flush()

        view_cross_sub = TileSubPermission(
            tile_id=cross_tile.id,
            code="VIEW",
            label="View Cross-Warehouse Stock & Sales Demand Comparison",
        )
        db.add(view_cross_sub)
        db.flush()

        for r_code in ("SUPER_ADMIN", "HQ_ADMIN"):
            role_obj = db.query(Role).filter(Role.code == r_code).first()
            if role_obj:
                db.add(TileRolePermission(tile_id=cross_tile.id, role_id=role_obj.id))
                db.add(RoleSubPermission(role_id=role_obj.id, sub_permission_id=view_cross_sub.id))

    # Email & Notification Center RBAC Tile (Super Admin only by default)
    email_tile = db.query(DashboardTile).filter(DashboardTile.tile_key == "EMAIL_CONFIG").first()
    if not email_tile:
        email_tile = DashboardTile(
            tile_key="EMAIL_CONFIG",
            title="SMTP & Email Notifications",
            route_path="/email-config",
            category="System & Audit",
            icon="Mail",
            sort_order=95,
        )
        db.add(email_tile)
        db.flush()

        sub_defs = [
            ("VIEW", "View SMTP Settings & Notification Rules"),
            ("MANAGE_RULES", "Configure Senders, Recipients & Schedules"),
            ("SEND_TEST", "Send Test Emails & Sample Drafts"),
            ("VIEW_LOGS", "View Email Dispatch Audit Logs & Attachments"),
        ]
        role_sa = db.query(Role).filter(Role.code == "SUPER_ADMIN").first()
        if role_sa:
            db.add(TileRolePermission(tile_id=email_tile.id, role_id=role_sa.id))
        for s_code, s_label in sub_defs:
            sp = TileSubPermission(tile_id=email_tile.id, code=s_code, label=s_label)
            db.add(sp)
            db.flush()
            if role_sa:
                db.add(RoleSubPermission(role_id=role_sa.id, sub_permission_id=sp.id))

    # Seed default Notification Rules idempotently
    default_rules = [
        # 6 Scheduled Reports
        ("REPORT_DAILY_BOOK", "Daily Book Stock Summary", "SCHEDULED_REPORT", "reports@amaldina.com", "Amaldina WMS Reports", "DAILY", "19:00", "Amaldina WMS — Daily Book Stock Summary ({{date}})", "Attached is the Daily Book Stock Summary for {{warehouse_name}} as of {{date}}."),
        ("REPORT_PHYSICAL_MONTHLY", "Physical Monthly Inventory Report", "SCHEDULED_REPORT", "reports@amaldina.com", "Amaldina WMS Reports", "MONTHLY", "09:00", "Amaldina WMS — Physical Monthly Inventory ({{period}})", "Please find attached the Physical Monthly Inventory reconciliation report for {{warehouse_name}}."),
        ("REPORT_NET_MONTHLY", "Net Monthly Inventory Report", "SCHEDULED_REPORT", "reports@amaldina.com", "Amaldina WMS Reports", "MONTHLY", "09:30", "Amaldina WMS — Net Monthly Inventory ({{period}})", "Attached is the Net Monthly Inventory movement breakdown for {{warehouse_name}}."),
        ("REPORT_MONTHLY_SALES", "Monthly Sales Matrix Report", "SCHEDULED_REPORT", "reports@amaldina.com", "Amaldina WMS Reports", "DAILY", "20:00", "Amaldina WMS — Monthly Sales Matrix ({{period}})", "Attached is the date-by-date Monthly Sales Matrix for {{warehouse_name}}."),
        ("REPORT_STOCK_SUMMARY", "Monthly Stock Balance Summary", "SCHEDULED_REPORT", "reports@amaldina.com", "Amaldina WMS Reports", "MONTHLY", "10:00", "Amaldina WMS — Stock Balance Summary ({{period}})", "Attached is the Monthly Stock Balance Summary across {{warehouse_name}}."),
        ("REPORT_ALL_EXPIRIES", "All Expiries & FEFO Report", "SCHEDULED_REPORT", "alerts@amaldina.com", "Amaldina Quality & FEFO", "WEEKLY", "08:30", "Amaldina WMS — FEFO Expiry & Quarantine Digest ({{date}})", "Please review the near-expiry (<90d / <30d) and quarantined batches attached."),
        # 5 Operational Event Notifications
        ("EVENT_PASSWORD_RESET", "Password Reset & Account Security", "EVENT_TRIGGER", "security@amaldina.com", "Amaldina WMS Security", "DAILY", "00:00", "Amaldina • Alisons IMS — Temporary Password", "Security notification triggered by password reset or user governance action."),
        ("EVENT_INVENTORY_CYCLE", "Monthly Physical Inventory Start / Stop", "EVENT_TRIGGER", "inventory@amaldina.com", "Amaldina Inventory Control", "DAILY", "00:00", "Amaldina WMS — Monthly Inventory {{status}} ({{cycle_code}})", "Monthly Physical Inventory cycle status update for {{warehouse_name}}."),
        ("EVENT_SHIPMENTS_TRANSFERS", "Arrivals & Inter-Warehouse Transfers", "EVENT_TRIGGER", "logistics@amaldina.com", "Amaldina Logistics & Dispatch", "DAILY", "00:00", "Amaldina WMS — Logistics Update ({{reference}})", "Container arrival or inter-warehouse transfer update for {{warehouse_name}}."),
        ("EVENT_DISCREPANCY_ALERTS", "Variance & Expiry Alerts", "EVENT_TRIGGER", "alerts@amaldina.com", "Amaldina Quality Alerts", "DAILY", "00:00", "Amaldina WMS — Quality / Discrepancy Alert ({{warehouse_name}})", "Immediate alert for stock variance or near-expiry lot detection."),
        ("EVENT_SALES_UPLOAD", "Daily Sales Excel Upload Confirmation", "EVENT_TRIGGER", "sales@amaldina.com", "Amaldina Sales Sync", "DAILY", "00:00", "Amaldina WMS — Daily Sales Uploaded ({{warehouse_name}})", "Daily sales Excel upload summary for {{warehouse_name}} on {{date}}."),
    ]
    for r_code, r_name, r_type, s_email, s_name, freq, t_str, subj, intro in default_rules:
        if not db.query(NotificationRule).filter(NotificationRule.rule_code == r_code).first():
            db.add(NotificationRule(
                rule_code=r_code,
                rule_name=r_name,
                rule_type=r_type,
                is_enabled=(r_code == "EVENT_PASSWORD_RESET"),
                sender_email=s_email,
                sender_name=s_name,
                warehouse_scope="ALL",
                schedule_frequency=freq,
                schedule_time=t_str,
                schedule_day=1 if freq in ("WEEKLY", "MONTHLY") else None,
                timezone="Africa/Luanda",
                subject_template=subj,
                body_intro_template=intro,
                attach_excel=(r_type == "SCHEDULED_REPORT"),
            ))

    db.commit()


def ensure_product_lookups():
    """Idempotently ensures THERAPEUTIC_CLASS and UNIT_OF_MEASURE lookup dictionaries exist."""
    db: Session = SessionLocal()
    try:
        # 1. Therapeutic Class / Category
        if not db.query(LookupType).filter(LookupType.code == "THERAPEUTIC_CLASS").first():
            db.add(LookupType(code="THERAPEUTIC_CLASS", name="Therapeutic Class / Category"))
            db.flush()
            default_classes = [
                "Antibiotics", "Analgesics & Anti-inflammatory", "Antimalarials",
                "Anthelmintics (Desparasitantes)", "Antifungals (Dermatologia)",
                "Vitamins & Nutritional Supplements", "Gastrointestinal & Antiulcer",
                "Respiratory & Cough", "Medical Devices & Consumables",
                "Electrolytes & Rehydration", "Appetite Stimulants & Tonics",
                "ENT / Nasal Decongestants", "General Medicine"
            ]
            # Also include any existing distinct categories from products table
            prod_cats = [c[0] for c in db.query(Product.category).distinct().all() if c[0] and c[0] != "Promotional Articles"]
            all_classes = sorted(list(set(default_classes + prod_cats)))
            for idx, cls_name in enumerate(all_classes, start=1):
                key = cls_name.upper().replace("&", "AND").replace("/", "_").replace("(", "").replace(")", "").replace(" ", "_")[:50]
                db.add(LookupValue(lookup_type_code="THERAPEUTIC_CLASS", key=key, label=cls_name, sort_order=idx))

        # 2. Unit of Measure
        if not db.query(LookupType).filter(LookupType.code == "UNIT_OF_MEASURE").first():
            db.add(LookupType(code="UNIT_OF_MEASURE", name="Unit of Measure"))
            db.flush()
            uoms = [
                ("BOX", "Box (Carton Internal)"),
                ("BOTTLE", "Syrup Bottle"),
                ("VIAL", "Injectable Vial"),
                ("BLISTER_STRIP", "Blister / Strip"),
                ("SACHET", "Sachet"),
                ("PIECE_UNIT", "Piece / Unit"),
            ]
            for idx, (k, lbl) in enumerate(uoms, start=1):
                db.add(LookupValue(lookup_type_code="UNIT_OF_MEASURE", key=k, label=lbl, sort_order=idx))

        db.commit()
    except Exception as e:
        db.rollback()
        print(f"[Lookup Seed Notice] {e}")
    finally:
        db.close()

def init_db():
    print("Creating all database tables...")
    run_migrations()
    Base.metadata.create_all(bind=engine)
    print("Tables created successfully.")

    db: Session = SessionLocal()
    try:
        # 1. Warehouses
        if db.query(Warehouse).count() == 0:
            print("Seeding Warehouses...")
            warehouses = [
                Warehouse(code="MULEMBA", name="Mulemba Warehouse", city="Luanda North"),
                Warehouse(code="PALANCA", name="Palanca Warehouse", city="Luanda South"),
                Warehouse(code="LOBITO", name="Lobito Warehouse", city="Benguela Province"),
            ]
            db.add_all(warehouses)
            db.commit()

        mulemba = db.query(Warehouse).filter_by(code="MULEMBA").first()
        palanca = db.query(Warehouse).filter_by(code="PALANCA").first()
        lobito = db.query(Warehouse).filter_by(code="LOBITO").first()

        # 2. Roles
        if db.query(Role).count() == 0:
            print("Seeding Roles...")
            roles = [
                Role(code="SUPER_ADMIN", name="Super Admin", description="System Owner with full administrative control", is_system_role=True),
                Role(code="HQ_ADMIN", name="HQ Admin", description="National overview across all Angola warehouses", is_system_role=True),
                Role(code="SUPERVISOR", name="Warehouse Supervisor", description="Branch Admin managing inventory reconciliation, sales & transfers", is_system_role=True),
                Role(code="CARTON_STAFF", name="Carton Staff", description="Physical carton counter for assigned warehouse", is_system_role=True),
                Role(code="LOOSE_STAFF", name="Loose Staff", description="Physical loose counter for assigned warehouse", is_system_role=True),
                Role(code="DISPLAY_STAFF", name="Display Staff", description="Showcase floor display counter for assigned warehouse", is_system_role=True),
            ]
            db.add_all(roles)
            db.commit()

        role_sa = db.query(Role).filter_by(code="SUPER_ADMIN").first()
        role_hq = db.query(Role).filter_by(code="HQ_ADMIN").first()
        role_sup = db.query(Role).filter_by(code="SUPERVISOR").first()
        role_carton = db.query(Role).filter_by(code="CARTON_STAFF").first()
        role_loose = db.query(Role).filter_by(code="LOOSE_STAFF").first()
        role_display = db.query(Role).filter_by(code="DISPLAY_STAFF").first()

        # 3. Users — Seed only default Production Super Admin on fresh startup
        if db.query(User).count() == 0:
            print("Seeding Default Super Admin...")
            super_admin = User(
                username="viren.j",
                email="virenjoshi956@gmail.com",
                full_name="Viren Joshi",
                hashed_password=hash_password("Superadmin@1234"),
                must_change_password=False,
                token_version=1,
                role_id=role_sa.id,
                warehouse_id=None,
                is_active=True,
            )
            db.add(super_admin)
            db.commit()

        # 4. Dashboard Tiles
        if db.query(DashboardTile).count() == 0:
            print("Seeding Dashboard Tiles...")
            tiles_data = [
                {"key": "CARTON_COUNTING", "title": "Carton Counting", "path": "/counting/carton", "cat": "Floor Counting", "icon": "Boxes", "order": 1, "roles": [role_sa, role_sup, role_carton]},
                {"key": "LOOSE_COUNTING", "title": "Loose Counting", "path": "/counting/loose", "cat": "Floor Counting", "icon": "Box", "order": 2, "roles": [role_sa, role_sup, role_loose]},
                {"key": "DISPLAY_COUNTING", "title": "Display Counting", "path": "/counting/display", "cat": "Floor Counting", "icon": "Store", "order": 3, "roles": [role_sa, role_sup, role_display]},
                {"key": "RECONCILIATION", "title": "Daily Book Stock", "path": "/reconciliation", "cat": "Reconciliation", "icon": "FileSpreadsheet", "order": 4, "roles": [role_sa, role_hq, role_sup]},
                {"key": "DAILY_BOOK_HISTORY", "title": "Daily Book Stock - Historical View", "path": "/reconciliation", "cat": "Reconciliation", "icon": "History", "order": 5, "roles": [role_sa]},
                {"key": "DAILY_BOOK_CROSS_WH_DEMAND", "title": "Daily Book Stock - Cross-Warehouse Demand Comparison", "path": "/reconciliation", "cat": "Reconciliation", "icon": "ArrowLeftRight", "order": 6, "roles": [role_sa, role_hq]},
                {"key": "SHIPMENTS_ARRIVALS", "title": "Arrivals & Sea Shipments", "path": "/shipments/arrivals", "cat": "Shipments", "icon": "Ship", "order": 5, "roles": [role_sa, role_hq, role_sup]},
                {"key": "TRANSFERS", "title": "Inter-Warehouse Transfers", "path": "/shipments/transfers", "cat": "Shipments", "icon": "ArrowLeftRight", "order": 6, "roles": [role_sa, role_hq, role_sup]},
                {"key": "PRODUCT_DIFFERENCES", "title": "Product Differences", "path": "/alerts/differences", "cat": "Alerts & Quality", "icon": "AlertTriangle", "order": 7, "roles": [role_sa, role_hq, role_sup]},
                {"key": "NEAR_EXPIRY", "title": "Near Expiry Goods", "path": "/alerts/expiry", "cat": "Alerts & Quality", "icon": "Clock", "order": 8, "roles": [role_sa, role_hq, role_sup]},
                {"key": "HQ_MASTER_STOCK", "title": "Master Angola Stock", "path": "/hq/master-stock", "cat": "HQ Executive", "icon": "Globe", "order": 9, "roles": [role_sa, role_hq]},
                {"key": "HQ_AUDIT_MONITOR", "title": "Warehouse Audit Monitor", "path": "/hq/audit-monitor", "cat": "HQ Executive", "icon": "Activity", "order": 10, "roles": [role_sa, role_hq]},
                {"key": "ROLES_AUTHORIZATION", "title": "Role & Tile Manager", "path": "/settings/roles", "cat": "Administration", "icon": "ShieldCheck", "order": 11, "roles": [role_sa]},
                {"key": "MASTER_DROPDOWNS", "title": "Master Dropdowns Manager", "path": "/settings/lookups", "cat": "Administration", "icon": "ListFilter", "order": 12, "roles": [role_sa]},
                {"key": "API_LOGS", "title": "API & System Audit Logs", "path": "/settings/logs", "cat": "Administration", "icon": "Terminal", "order": 13, "roles": [role_sa]},
            ]

            for td in tiles_data:
                tile = DashboardTile(
                    tile_key=td["key"],
                    title=td["title"],
                    route_path=td["path"],
                    category=td["cat"],
                    icon=td["icon"],
                    sort_order=td["order"]
                )
                db.add(tile)
                db.flush()

                # Add sub permissions
                sub_perms = [
                    TileSubPermission(tile_id=tile.id, code="VIEW", label="View Tile & Browse"),
                    TileSubPermission(tile_id=tile.id, code="SUBMIT", label="Submit New Entry"),
                    TileSubPermission(tile_id=tile.id, code="EDIT_OWN", label="Edit Own Submissions"),
                    TileSubPermission(tile_id=tile.id, code="APPROVE", label="Approve / Finalize"),
                    TileSubPermission(tile_id=tile.id, code="EXPORT", label="Export to Excel / CSV"),
                ]
                db.add_all(sub_perms)
                db.flush()

                # Map roles
                for r in td["roles"]:
                    db.add(TileRolePermission(tile_id=tile.id, role_id=r.id))
                    # Assign sub perms to role
                    for sp in sub_perms:
                        db.add(RoleSubPermission(role_id=r.id, sub_permission_id=sp.id))

            db.commit()

        # 5. Lookup Dictionaries
        if db.query(LookupType).count() == 0:
            print("Seeding Lookup Types and Values...")
            types = [
                LookupType(code="DISPLAY_REASON", name="Display Change Justification"),
                LookupType(code="DISCREPANCY_CAUSE", name="Discrepancy / Variance Root Cause"),
                LookupType(code="ARRIVAL_MODE", name="Freight & Arrival Mode"),
                LookupType(code="PACKAGING_UNIT", name="Packaging Unit Type"),
            ]
            db.add_all(types)
            db.flush()

            values = [
                # Display Reasons
                LookupValue(lookup_type_code="DISPLAY_REASON", key="BROKEN_DISPLAY", label="Broken / Damaged on Display Floor", sort_order=1),
                LookupValue(lookup_type_code="DISPLAY_REASON", key="EXPIRED_SHOWCASE", label="Expired on Showcase Shelf", sort_order=2),
                LookupValue(lookup_type_code="DISPLAY_REASON", key="CUSTOMER_SAMPLING", label="Authorized Doctor / Customer Sampling", sort_order=3),
                LookupValue(lookup_type_code="DISPLAY_REASON", key="REPLACED_BATCH", label="Replaced with Fresh Batch from Stock", sort_order=4),
                LookupValue(lookup_type_code="DISPLAY_REASON", key="AUDIT_CORRECTION", label="Previous Day Miscount Correction", sort_order=5),
                # Discrepancy Causes
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="PILFERAGE_SUSPECTED", label="Suspected Pilferage / Floor Loss", sort_order=1),
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="WATER_LEAK", label="Water Leak / Climate Moisture Damage", sort_order=2),
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="TRANSIT_BREAKAGE", label="Damage in Transit / Dock Handling", sort_order=3),
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="SUPPLIER_SHORT", label="Supplier Short Delivery in Inward Container", sort_order=4),
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="MISCOUNT", label="Counting / Sorting Error (Recount Required)", sort_order=5),
                LookupValue(lookup_type_code="DISCREPANCY_CAUSE", key="PROMOTIONAL_SURPLUS", label="Extra Supplier Bonus / Promotional Surplus", sort_order=6),
                # Arrival Modes
                LookupValue(lookup_type_code="ARRIVAL_MODE", key="SEA_SHIPMENT", label="Sea Container Shipment (Vessel)", sort_order=1),
                LookupValue(lookup_type_code="ARRIVAL_MODE", key="LOCAL_SUPPLIER", label="Local Distributor Delivery", sort_order=2),
                LookupValue(lookup_type_code="ARRIVAL_MODE", key="AIR_FREIGHT", label="Air Cargo (Luanda Airport)", sort_order=3),
                # Packaging Units
                LookupValue(lookup_type_code="PACKAGING_UNIT", key="CARTON", label="Master Shipping Carton", sort_order=1),
                LookupValue(lookup_type_code="PACKAGING_UNIT", key="BOX", label="Secondary Pack Box", sort_order=2),
                LookupValue(lookup_type_code="PACKAGING_UNIT", key="BOTTLE", label="Syrup Bottle (100ml)", sort_order=3),
                LookupValue(lookup_type_code="PACKAGING_UNIT", key="VIAL", label="Injectable Vial", sort_order=4),
                LookupValue(lookup_type_code="PACKAGING_UNIT", key="LOOSE_PIECE", label="Individual Loose Unit / Strip", sort_order=5),
            ]
            db.add_all(values)
            db.commit()

        # 6. Pharmaceutical Catalog from Amaldina Price List
        if db.query(Product).count() == 0:
            print("Seeding Official Amaldina Pharmaceutical Catalog...")
            import os
            import json
            json_path = os.path.join(os.path.dirname(__file__), "amaldina_products.json")
            if os.path.exists(json_path):
                with open(json_path, "r", encoding="utf-8") as f:
                    amaldina_data = json.load(f)
                products = [
                    Product(
                        sku=p["sku"],
                        name=p["name"],
                        category=p["category"],
                        units_per_carton=p.get("units_per_carton", 50),
                        unit_of_measure=p.get("unit_of_measure", "Box"),
                        unit_price=p.get("unit_price", 0.0),
                        is_active=True
                    )
                    for p in amaldina_data
                ]
            else:
                products = [
                    Product(sku="ALIS-AMX-500", name="Amoxicillin 500mg Capsules", category="Antibiotics", units_per_carton=50, unit_of_measure="Box 10x10", unit_price=1200.00),
                    Product(sku="ALIS-PCM-100", name="Paracetamol Syrup 100ml", category="Analgesics & Anti-inflammatory", units_per_carton=50, unit_of_measure="Bottle", unit_price=450.00),
                ]
            db.add_all(products)
            db.commit()
            print(f"Seeded {len(products)} products into catalog.")

        print("Database initialization and seed complete!")
    finally:
        db.close()

if __name__ == "__main__":
    init_db()

