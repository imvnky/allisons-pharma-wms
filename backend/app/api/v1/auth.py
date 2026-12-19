import secrets
import string
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import verify_password, hash_password, create_access_token
from app.models.entities import (
    User,
    DashboardTile,
    TileRolePermission,
    TileSubPermission,
    RoleSubPermission,
    ApiLog,
)
from app.schemas.dto import (
    UserLogin,
    TokenResponse,
    ForgotPasswordRequest,
    ChangePasswordRequest,
)
from app.core.deps import get_current_user
from app.services.email_service import is_smtp_configured, send_temp_password_email

router = APIRouter(prefix="/auth", tags=["Authentication"])

_TEMP_PASSWORD_MINUTES = 15
_TEMP_ALPHABET_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ"
_TEMP_ALPHABET_LOWER = "abcdefghijkmnopqrstuvwxyz"
_TEMP_ALPHABET_DIGITS = "23456789"
_TEMP_ALPHABET_ALL = _TEMP_ALPHABET_UPPER + _TEMP_ALPHABET_LOWER + _TEMP_ALPHABET_DIGITS + "@#$%"


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _generate_temp_password(length: int = 10) -> str:
    chars = [
        secrets.choice(_TEMP_ALPHABET_UPPER),
        secrets.choice(_TEMP_ALPHABET_LOWER),
        secrets.choice(_TEMP_ALPHABET_DIGITS),
        secrets.choice("@#$%"),
    ]
    chars.extend(secrets.choice(_TEMP_ALPHABET_ALL) for _ in range(max(4, length - 4)))
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


def get_user_authorized_tiles(user: User, db: Session):
    authorized_tiles = []
    if user.role.code == "SUPER_ADMIN":
        tiles = db.query(DashboardTile).order_by(DashboardTile.sort_order).all()
        for t in tiles:
            authorized_tiles.append({
                "key": t.tile_key,
                "title": t.title,
                "route_path": t.route_path,
                "category": t.category,
                "icon": t.icon,
                "sub_permissions": ["VIEW", "SUBMIT", "EDIT_OWN", "APPROVE", "EXPORT", "EDIT_SALES", "DELETE"]
            })
    else:
        tile_perms = db.query(TileRolePermission).filter(TileRolePermission.role_id == user.role_id).all()
        for tp in tile_perms:
            t = tp.tile
            role_sub_perms = db.query(RoleSubPermission).join(TileSubPermission).filter(
                RoleSubPermission.role_id == user.role_id,
                TileSubPermission.tile_id == t.id
            ).all()
            sub_codes = [rsp.sub_permission.code for rsp in role_sub_perms]
            authorized_tiles.append({
                "key": t.tile_key,
                "title": t.title,
                "route_path": t.route_path,
                "category": t.category,
                "icon": t.icon,
                "sub_permissions": sub_codes
            })
    return authorized_tiles


def format_user_payload(user: User):
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "email": user.email,
        "is_active": bool(user.is_active),
        "must_change_password": bool(getattr(user, "must_change_password", False)),
        "role": {
            "id": user.role.id,
            "code": user.role.code,
            "name": user.role.name
        },
        "warehouse": {
            "id": user.warehouse.id,
            "code": user.warehouse.code,
            "name": user.warehouse.name
        } if user.warehouse else None
    }


def _issue_user_token(user: User) -> str:
    return create_access_token(data={
        "sub": user.username,
        "user_id": user.id,
        "role_code": user.role.code,
        "warehouse_id": user.warehouse_id,
        "token_version": int(getattr(user, "token_version", 1) or 1),
    })


@router.get("/reset-config")
def get_password_reset_config():
    """Exposes whether self-service email reset is enabled (never exposes SMTP credentials)."""
    return {
        "email_reset_enabled": is_smtp_configured(),
        "temp_password_ttl_minutes": _TEMP_PASSWORD_MINUTES,
    }


@router.post("/login", response_model=TokenResponse)
def login(login_data: UserLogin, db: Session = Depends(get_db)):
    ident = (login_data.username or "").strip()
    ident_lower = ident.lower()
    # Support login with either username or email (case-insensitive)
    user = db.query(User).filter(
        (func.lower(User.username) == ident_lower) | (func.lower(User.email) == ident_lower)
    ).first()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password"
        )

    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Account is deactivated")

    now_utc = datetime.now(timezone.utc)
    regular_ok = verify_password(login_data.password, user.hashed_password)
    temp_ok = False
    if not regular_ok and getattr(user, "temp_password_hash", None) and getattr(user, "temp_password_expires_at", None):
        if now_utc <= _as_utc(user.temp_password_expires_at):
            temp_ok = verify_password(login_data.password, user.temp_password_hash)

    if not regular_ok and not temp_ok:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password"
        )

    if temp_ok:
        # Promote single-use 15-min temp password cleanly without forcing password change on 1st login
        user.hashed_password = user.temp_password_hash
        user.temp_password_hash = None
        user.temp_password_expires_at = None
        user.must_change_password = False
        user.password_changed_at = now_utc
        user.token_version = int(getattr(user, "token_version", 1) or 1) + 1
        db.add(ApiLog(
            username=user.username,
            level="INFO",
            module_name="auth",
            file_name="auth.py",
            method_name="login",
            activity_title="Temporary Password Sign-In",
            message=f"User '{user.username}' signed in using their single-use 15-minute temporary password.",
            status_code=200,
        ))
        db.commit()
        db.refresh(user)
    elif getattr(user, "temp_password_hash", None):
        # Clear any unused temp password once the user proves they still know their real password
        user.temp_password_hash = None
        user.temp_password_expires_at = None
        db.commit()

    authorized_tiles = get_user_authorized_tiles(user, db)
    access_token = _issue_user_token(user)

    return {
        "access_token": access_token,
        "token_type": "bearer",
        "user": format_user_payload(user),
        "authorized_tiles": authorized_tiles
    }


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    if not is_smtp_configured():
        db.add(ApiLog(
            username=(payload.identifier or "").strip() or "Anonymous",
            level="WARN",
            module_name="auth",
            file_name="auth.py",
            method_name="forgot_password",
            activity_title="Self-Service Password Reset Blocked (SMTP Unconfigured)",
            message="User requested self-service email password reset, but SMTP settings are not configured yet.",
            status_code=503,
        ))
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email password reset is not configured yet (SMTP pending). Please contact Super Admin for an Emergency Password Reset.",
        )

    ident = (payload.identifier or "").strip().lower()
    if not ident:
        raise HTTPException(status_code=400, detail="Please enter your username or email address.")

    user = db.query(User).filter(
        (func.lower(User.username) == ident) | (func.lower(User.email) == ident)
    ).first()

    generic_msg = (
        "If an active account with a registered email exists, a 15-minute single-use temporary password has been sent."
    )

    if not user or not user.is_active or not (user.email or "").strip():
        db.add(ApiLog(
            username=ident,
            level="WARN",
            module_name="auth",
            file_name="auth.py",
            method_name="forgot_password",
            activity_title="Self-Service Reset Ignored",
            message=f"Password reset requested for '{ident}' (no active account with registered email).",
            status_code=200,
        ))
        db.commit()
        return {"status": "success", "message": generic_msg}

    now_utc = datetime.now(timezone.utc)
    # Anti-spam cooldown: avoid resending more than once within 60 seconds
    if getattr(user, "temp_password_expires_at", None):
        exp_utc = _as_utc(user.temp_password_expires_at)
        issued_approx = exp_utc - timedelta(minutes=_TEMP_PASSWORD_MINUTES)
        elapsed_sec = (now_utc - issued_approx).total_seconds()
        if 0 <= elapsed_sec < 60:
            return {"status": "success", "message": generic_msg}

    temp_pw = _generate_temp_password(10)
    prev_hash = user.temp_password_hash
    prev_exp = user.temp_password_expires_at
    user.temp_password_hash = hash_password(temp_pw)
    user.temp_password_expires_at = now_utc + timedelta(minutes=_TEMP_PASSWORD_MINUTES)

    try:
        send_temp_password_email(
            to_email=user.email.strip(),
            full_name=user.full_name,
            username=user.username,
            temp_password=temp_pw,
            expires_minutes=_TEMP_PASSWORD_MINUTES,
        )
    except Exception as exc:
        user.temp_password_hash = prev_hash
        user.temp_password_expires_at = prev_exp
        db.add(ApiLog(
            username=user.username,
            level="ERROR",
            module_name="auth",
            file_name="auth.py",
            method_name="forgot_password",
            activity_title="SMTP Delivery Failed",
            message=f"Failed sending temporary password email for '{user.username}': {type(exc).__name__}",
            status_code=500,
        ))
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Could not send reset email right now. Please contact Super Admin for an Emergency Password Reset.",
        )

    db.add(ApiLog(
        username=user.username,
        level="INFO",
        module_name="auth",
        file_name="auth.py",
        method_name="forgot_password",
        activity_title="Temporary Password Dispatched",
        message=f"Sent 15-minute single-use temporary password to '{user.username}' ({user.email}).",
        status_code=200,
    ))
    db.commit()
    return {"status": "success", "message": generic_msg}


@router.post("/change-password")
def change_own_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    new_pw = (payload.new_password or "").strip()
    if len(new_pw) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters long.")
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if payload.current_password == new_pw:
        raise HTTPException(status_code=400, detail="New password must be different from your current password.")

    now_utc = datetime.now(timezone.utc)
    current_user.hashed_password = hash_password(new_pw)
    current_user.must_change_password = False
    current_user.temp_password_hash = None
    current_user.temp_password_expires_at = None
    current_user.password_changed_at = now_utc
    current_user.token_version = int(getattr(current_user, "token_version", 1) or 1) + 1

    db.add(ApiLog(
        username=current_user.username,
        level="INFO",
        module_name="auth",
        file_name="auth.py",
        method_name="change_own_password",
        activity_title="User Updated Password",
        message=f"User '{current_user.username}' updated their own password.",
        status_code=200,
    ))
    db.commit()
    db.refresh(current_user)

    new_token = _issue_user_token(current_user)
    return {
        "status": "success",
        "message": "Password updated successfully.",
        "access_token": new_token,
        "user": format_user_payload(current_user),
        "authorized_tiles": get_user_authorized_tiles(current_user, db),
    }


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {
        "user": format_user_payload(current_user),
        "authorized_tiles": get_user_authorized_tiles(current_user, db)
    }


