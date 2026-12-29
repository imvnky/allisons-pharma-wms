import re
from datetime import date, datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional, Dict, Any
from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.security import hash_password
from app.models.entities import (
    User, Role, DashboardTile, TileRolePermission, TileSubPermission,
    RoleSubPermission, LookupType, LookupValue, ApiLog, Warehouse, SystemSetting
)
from app.schemas.dto import (
    UserCreate,
    UserUpdate,
    UserStatusUpdate,
    PasswordReset,
    LookupValueCreate,
    CountingExpiryRulesUpdate,
)

router = APIRouter(prefix="/admin", tags=["Super Admin Controls"])

def check_super_admin(current_user: User):
    if current_user.role.code != "SUPER_ADMIN":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Forbidden: Only Super Admin can access administrative controls"
        )


def get_counting_expiry_rules(db: Session) -> Dict[str, bool]:
    """Reads mandatory expiry governance flags for floor counting modes (default True)."""
    rows = db.query(SystemSetting).filter(
        SystemSetting.key.in_(["mandatory_expiry_carton", "mandatory_expiry_loose"])
    ).all()
    by_key = {r.key: r for r in rows}
    return {
        "mandatory_expiry_carton": bool(by_key["mandatory_expiry_carton"].bool_value) if "mandatory_expiry_carton" in by_key else True,
        "mandatory_expiry_loose": bool(by_key["mandatory_expiry_loose"].bool_value) if "mandatory_expiry_loose" in by_key else True,
    }


# ----------------- COUNTING GOVERNANCE SETTINGS (SUPER ADMIN) -----------------
@router.get("/counting-expiry-rules")
def read_counting_expiry_rules(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = db.query(SystemSetting).filter(
        SystemSetting.key.in_(["mandatory_expiry_carton", "mandatory_expiry_loose"])
    ).all()
    by_key = {r.key: r for r in rows}
    latest_row = max(
        rows,
        key=lambda r: r.updated_at.timestamp() if getattr(r, "updated_at", None) else 0,
        default=None,
    )
    return {
        "mandatory_expiry_carton": bool(by_key["mandatory_expiry_carton"].bool_value) if "mandatory_expiry_carton" in by_key else True,
        "mandatory_expiry_loose": bool(by_key["mandatory_expiry_loose"].bool_value) if "mandatory_expiry_loose" in by_key else True,
        "updated_by_name": latest_row.updater.full_name if (latest_row and latest_row.updater) else None,
        "updated_at": str(latest_row.updated_at) if (latest_row and latest_row.updated_at) else None,
    }


@router.put("/counting-expiry-rules")
def update_counting_expiry_rules(
    payload: CountingExpiryRulesUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    check_super_admin(current_user)
    updates = {}
    if payload.mandatory_expiry_carton is not None:
        updates["mandatory_expiry_carton"] = bool(payload.mandatory_expiry_carton)
    if payload.mandatory_expiry_loose is not None:
        updates["mandatory_expiry_loose"] = bool(payload.mandatory_expiry_loose)

    if not updates:
        raise HTTPException(status_code=400, detail="No rule updates provided.")

    for k, val in updates.items():
        row = db.query(SystemSetting).filter(SystemSetting.key == k).first()
        if not row:
            row = SystemSetting(key=k, bool_value=val, updated_by=current_user.id)
            db.add(row)
        else:
            row.bool_value = val
            row.updated_by = current_user.id

    db.add(ApiLog(
        username=current_user.username,
        level="INFO",
        module_name="admin",
        file_name="admin.py",
        method_name="update_counting_expiry_rules",
        activity_title="Updated Mandatory Expiry Governance",
        message=(
            f"Super Admin '{current_user.full_name}' updated counting expiry rules: "
            + ", ".join(f"{k}={v}" for k, v in updates.items())
        ),
        status_code=200,
    ))
    db.commit()
    return read_counting_expiry_rules(current_user=current_user, db=db)

# ----------------- WAREHOUSES -----------------
@router.get("/warehouses")
def list_warehouses(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    warehouses = db.query(Warehouse).filter(Warehouse.is_active == True).order_by(Warehouse.id.asc()).all()
    return [
        {
            "id": w.id,
            "code": w.code,
            "name": w.name,
            "city": w.city
        }
        for w in warehouses
    ]

# ----------------- ROLES & TILES (Screen 7) -----------------
@router.get("/roles")
def list_roles(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    roles = db.query(Role).all()
    return [
        {
            "id": r.id,
            "code": r.code,
            "name": r.name,
            "description": r.description,
            "is_system_role": r.is_system_role,
            "user_count": len(r.users)
        }
        for r in roles
    ]

@router.post("/roles")
def create_role(
    code: str, name: str, description: str = None,
    current_user: User = Depends(get_current_user), db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    existing = db.query(Role).filter(Role.code == code.upper()).first()
    if existing:
        raise HTTPException(status_code=400, detail="Role code already exists")

    new_role = Role(code=code.upper(), name=name, description=description, is_system_role=False)
    db.add(new_role)
    db.commit()
    db.refresh(new_role)
    return {"status": "success", "role_id": new_role.id, "name": new_role.name}

@router.get("/tiles")
def list_tiles_with_permissions(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    tiles = db.query(DashboardTile).order_by(DashboardTile.sort_order).all()
    roles = db.query(Role).all()

    result = []
    for t in tiles:
        assigned_roles = [tp.role.name for tp in t.role_permissions]
        assigned_role_ids = [tp.role_id for tp in t.role_permissions]
        sub_perms = [{"id": sp.id, "code": sp.code, "label": sp.label} for sp in t.sub_permissions]

        result.append({
            "id": t.id,
            "tile_key": t.tile_key,
            "title": t.title,
            "route_path": t.route_path,
            "category": t.category,
            "icon": t.icon,
            "assigned_roles": assigned_roles,
            "assigned_role_ids": assigned_role_ids,
            "sub_permissions": sub_perms
        })

    return {
        "tiles": result,
        "available_roles": [{"id": r.id, "code": r.code, "name": r.name} for r in roles]
    }

@router.put("/tiles/{tile_id}/permissions")
def update_tile_permissions(
    tile_id: int,
    role_ids: List[int],
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    tile = db.query(DashboardTile).filter(DashboardTile.id == tile_id).first()
    if not tile:
        raise HTTPException(status_code=404, detail="Tile not found")

    # Clear existing and reassign
    db.query(TileRolePermission).filter(TileRolePermission.tile_id == tile.id).delete()
    for rid in role_ids:
        db.add(TileRolePermission(tile_id=tile.id, role_id=rid))
    
    db.commit()
    return {"status": "success", "message": f"Updated role permissions for {tile.title}"}

def _count_other_active_super_admins(db: Session, exclude_user_id: int) -> int:
    return (
        db.query(User)
        .join(Role, User.role_id == Role.id)
        .filter(
            Role.code == "SUPER_ADMIN",
            User.is_active == True,
            User.id != exclude_user_id,
        )
        .count()
    )


# ----------------- USERS & PASSWORDS -----------------
@router.get("/users")
def list_users(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    check_super_admin(current_user)
    users = db.query(User).order_by(User.id.asc()).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "email": u.email,
            "role": {"id": u.role.id, "code": u.role.code, "name": u.role.name},
            "warehouse": {"id": u.warehouse.id, "name": u.warehouse.name} if u.warehouse else None,
            "is_active": bool(u.is_active),
            "must_change_password": bool(getattr(u, "must_change_password", False)),
            "password_changed_at": str(u.password_changed_at) if getattr(u, "password_changed_at", None) else None,
            "created_at": str(u.created_at)
        }
        for u in users
    ]


COUNTING_ROLE_CODES = {"CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"}


@router.post("/users")
def create_user(
    payload: UserCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    username_clean = (payload.username or "").strip()
    full_name_raw = (payload.full_name or "").strip()
    email_clean = payload.email.strip().lower() if payload.email else None
    password_clean = payload.password or ""

    if not username_clean or re.search(r"\s", username_clean):
        raise HTTPException(status_code=400, detail="Username is required and cannot contain spaces.")
    if len(password_clean.strip()) < 6:
        raise HTTPException(status_code=400, detail="Initial password must be at least 6 characters.")

    if db.query(User).filter(func.lower(User.username) == username_clean.lower()).first():
        raise HTTPException(status_code=400, detail="Username already exists.")

    role = db.query(Role).filter(Role.id == payload.role_id).first()
    if not role:
        raise HTTPException(status_code=404, detail="Selected role not found.")

    is_counting_role = role.code in COUNTING_ROLE_CODES
    if not is_counting_role and not email_clean:
        raise HTTPException(status_code=400, detail="Email address is required for management roles.")
    if not is_counting_role and not full_name_raw:
        raise HTTPException(status_code=400, detail="Full name is required for management roles.")

    full_name_clean = full_name_raw or username_clean

    if email_clean and db.query(User).filter(func.lower(User.email) == email_clean).first():
        raise HTTPException(status_code=400, detail="Email address is already assigned to another user.")

    wh_id = payload.warehouse_id
    if role.code in ["SUPER_ADMIN", "HQ_ADMIN"]:
        if wh_id is not None and not db.query(Warehouse).filter(Warehouse.id == wh_id, Warehouse.is_active == True).first():
            raise HTTPException(status_code=404, detail="Selected warehouse not found.")
    else:
        if not wh_id or not db.query(Warehouse).filter(Warehouse.id == wh_id, Warehouse.is_active == True).first():
            raise HTTPException(status_code=400, detail="Warehouse assignment is required for this role.")

    new_user = User(
        username=username_clean,
        email=email_clean,
        full_name=full_name_clean,
        hashed_password=hash_password(password_clean),
        must_change_password=False,
        token_version=1,
        role_id=role.id,
        warehouse_id=wh_id,
        is_active=True
    )
    db.add(new_user)
    db.add(ApiLog(
        username=current_user.username,
        level="INFO",
        module_name="admin",
        file_name="admin.py",
        method_name="create_user",
        activity_title="Provisioned New User",
        message=f"Super Admin '{current_user.full_name}' created user '{username_clean}' ({email_clean or 'no email'}) with role '{role.name}'.",
        status_code=200,
    ))
    db.commit()
    db.refresh(new_user)
    return {
        "status": "success",
        "user_id": new_user.id,
        "username": new_user.username,
        "full_name": new_user.full_name,
        "email": new_user.email,
    }


@router.put("/users/{user_id}")
def update_user(
    user_id: int,
    payload: UserUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    check_super_admin(current_user)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")

    new_role = db.query(Role).filter(Role.id == payload.role_id).first()
    if not new_role:
        raise HTTPException(status_code=404, detail="Selected role not found.")

    full_name_raw = (payload.full_name or "").strip()
    email_clean = payload.email.strip().lower() if payload.email else None
    is_counting_role = new_role.code in COUNTING_ROLE_CODES

    if not is_counting_role and not email_clean:
        raise HTTPException(status_code=400, detail="Email address is required for management roles.")
    if not is_counting_role and not full_name_raw:
        raise HTTPException(status_code=400, detail="Full name is required for management roles.")

    full_name_clean = full_name_raw or target.username

    if email_clean:
        dup_email = db.query(User).filter(func.lower(User.email) == email_clean, User.id != user_id).first()
        if dup_email:
            raise HTTPException(status_code=400, detail="Email address is already assigned to another user.")

    if target.role and target.role.code == "SUPER_ADMIN" and new_role.code != "SUPER_ADMIN":
        if target.id == current_user.id:
            raise HTTPException(status_code=400, detail="You cannot remove your own Super Admin role.")
        if _count_other_active_super_admins(db, target.id) == 0:
            raise HTTPException(status_code=400, detail="Cannot demote the last active Super Admin.")

    wh_id = payload.warehouse_id
    if new_role.code in ["SUPER_ADMIN", "HQ_ADMIN"]:
        if wh_id is not None and not db.query(Warehouse).filter(Warehouse.id == wh_id, Warehouse.is_active == True).first():
            raise HTTPException(status_code=404, detail="Selected warehouse not found.")
    else:
        if not wh_id or not db.query(Warehouse).filter(Warehouse.id == wh_id, Warehouse.is_active == True).first():
            raise HTTPException(status_code=400, detail="Warehouse assignment is required for this role.")

    target.full_name = full_name_clean
    target.email = email_clean
    target.role_id = new_role.id
    target.warehouse_id = wh_id

    db.add(ApiLog(
        username=current_user.username,
        level="INFO",
        module_name="admin",
        file_name="admin.py",
        method_name="update_user",
        activity_title="Updated User Profile",
        message=f"Super Admin '{current_user.full_name}' updated '{target.username}' ({email_clean or 'no email'}, role '{new_role.name}').",
        status_code=200,
    ))
    db.commit()
    return {"status": "success", "message": f"Updated user '{target.username}' successfully."}


@router.patch("/users/{user_id}/status")
def set_user_status(
    user_id: int,
    payload: UserStatusUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    check_super_admin(current_user)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")

    next_active = bool(payload.is_active)
    if not next_active:
        if target.id == current_user.id:
            raise HTTPException(status_code=400, detail="You cannot disable your own active Super Admin account.")
        if target.role and target.role.code == "SUPER_ADMIN" and _count_other_active_super_admins(db, target.id) == 0:
            raise HTTPException(status_code=400, detail="Cannot disable the last active Super Admin.")

    target.is_active = next_active
    target.token_version = int(getattr(target, "token_version", 1) or 1) + 1
    if not next_active:
        target.temp_password_hash = None
        target.temp_password_expires_at = None

    action_word = "Enabled" if next_active else "Disabled"
    reason_note = f" — Reason: {payload.reason.strip()}" if payload.reason and payload.reason.strip() else ""
    db.add(ApiLog(
        username=current_user.username,
        level="INFO" if next_active else "WARN",
        module_name="admin",
        file_name="admin.py",
        method_name="set_user_status",
        activity_title=f"{action_word} User Account",
        message=f"Super Admin '{current_user.full_name}' {action_word.lower()} account '{target.username}'{reason_note}.",
        status_code=200,
    ))
    db.commit()
    return {
        "status": "success",
        "user_id": target.id,
        "is_active": target.is_active,
        "message": f"User '{target.username}' {action_word.lower()} successfully."
    }


@router.post("/users/{user_id}/reset-password")
def reset_user_password(
    user_id: int,
    payload: PasswordReset,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    new_pw = (payload.new_password or "").strip()
    if len(new_pw) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters long.")

    now_utc = datetime.now(timezone.utc)
    user.hashed_password = hash_password(new_pw)
    user.temp_password_hash = None
    user.temp_password_expires_at = None
    user.must_change_password = bool(payload.force_change_on_login)
    user.password_changed_at = now_utc
    user.token_version = int(getattr(user, "token_version", 1) or 1) + 1

    reason_note = f" — Reason: {payload.reason.strip()}" if payload.reason and payload.reason.strip() else ""
    force_note = " (forced password change on next login)" if user.must_change_password else ""
    db.add(ApiLog(
        username=current_user.username,
        level="WARN",
        module_name="admin",
        file_name="admin.py",
        method_name="reset_user_password",
        activity_title="Super Admin Emergency Password Reset",
        message=f"Super Admin '{current_user.full_name}' reset password for '{user.username}'{force_note}{reason_note}.",
        status_code=200,
    ))
    db.commit()
    return {
        "status": "success",
        "must_change_password": user.must_change_password,
        "message": f"Emergency password reset for {user.username} successful!"
    }

# ----------------- MASTER DROPDOWNS & LOOKUPS (Screen 8) -----------------
@router.get("/lookups")
def get_all_lookups(active_only: bool = False, db: Session = Depends(get_db)):
    types = db.query(LookupType).all()
    result = []
    for t in types:
        q = db.query(LookupValue).filter(LookupValue.lookup_type_code == t.code)
        if active_only:
            q = q.filter(LookupValue.is_active == True)
        vals = q.order_by(LookupValue.sort_order.asc()).all()

        result.append({
            "type_code": t.code,
            "type_name": t.name,
            "values": [
                {
                    "id": v.id,
                    "key": v.key,
                    "label": v.label,
                    "sort_order": v.sort_order,
                    "is_active": v.is_active
                }
                for v in vals
            ]
        })
    return result

@router.post("/lookups/values")
def add_lookup_value(
    payload: LookupValueCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    ltype = db.query(LookupType).filter(LookupType.code == payload.lookup_type_code).first()
    if not ltype:
        raise HTTPException(status_code=404, detail="Lookup type category not found")

    key_clean = payload.key.upper().replace(" ", "_")
    existing = db.query(LookupValue).filter(
        LookupValue.lookup_type_code == payload.lookup_type_code,
        LookupValue.key == key_clean
    ).first()
    if existing:
        raise HTTPException(status_code=400, detail=f"Option with key '{key_clean}' already exists in this dropdown.")

    new_val = LookupValue(
        lookup_type_code=payload.lookup_type_code,
        key=key_clean,
        label=payload.label.strip(),
        sort_order=payload.sort_order or 0,
        is_active=True
    )
    db.add(new_val)
    db.commit()
    db.refresh(new_val)
    return {"status": "success", "id": new_val.id, "key": new_val.key, "label": new_val.label}

@router.patch("/lookups/values/{value_id}/toggle")
def toggle_lookup_value(
    value_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    val = db.query(LookupValue).filter(LookupValue.id == value_id).first()
    if not val:
        raise HTTPException(status_code=404, detail="Dropdown option not found")
    val.is_active = not val.is_active
    db.commit()
    state = "enabled" if val.is_active else "disabled"
    return {"status": "success", "is_active": val.is_active, "message": f"Option '{val.label}' {state}."}

@router.delete("/lookups/values/{value_id}")
def delete_lookup_value(
    value_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    val = db.query(LookupValue).filter(LookupValue.id == value_id).first()
    if not val:
        raise HTTPException(status_code=404, detail="Dropdown option not found")
    label = val.label
    db.delete(val)
    db.commit()
    return {"status": "success", "message": f"Option '{label}' deleted permanently."}

# ----------------- API & AUDIT LOGS (Screen 9) -----------------
@router.get("/logs")
def get_api_logs(
    level: Optional[str] = None, # 'INFO', 'WARN', 'ERROR'
    search: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    check_super_admin(current_user)
    query = db.query(ApiLog)
    if level and level != "ALL":
        query = query.filter(ApiLog.level == level)
    if search:
        query = query.filter(
            (ApiLog.request_id.ilike(f"%{search}%")) |
            (ApiLog.message.ilike(f"%{search}%")) |
            (ApiLog.username.ilike(f"%{search}%")) |
            (ApiLog.method_name.ilike(f"%{search}%"))
        )

    total_count = query.count()
    logs = query.order_by(ApiLog.created_at.desc()).offset(offset).limit(limit).all()

    return {
        "total_count": total_count,
        "logs": [
            {
                "id": l.id,
                "request_id": getattr(l, "request_id", None) or f"REQ-{l.id:06d}",
                "created_at": l.created_at.strftime("%Y-%m-%d %H:%M:%S") if l.created_at else "",
                "message": l.message,
                "username": l.username or "Anonymous / System",
                "level": l.level,
                "error_stack": l.error_stack,
                "payload": l.payload,
                "module_name": l.module_name,
                "file_name": l.file_name,
                "method_name": l.method_name,
                "activity_title": l.activity_title,
                "status_code": l.status_code,
                "latency_ms": float(l.latency_ms or 0)
            }
            for l in logs
        ]
    }

