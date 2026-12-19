from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File, status
from sqlalchemy.orm import Session
from sqlalchemy import or_, func
from typing import List, Optional
from app.core.database import get_db
from app.core.deps import get_current_user, require_permission
from app.models.entities import User, Product, LookupValue, ProductCodeAlias, Warehouse
from app.schemas.dto import (
    ProductCreate,
    ProductUpdate,
    ProductBulkCreate,
    ProductAliasInput,
    BulkAliasCommitRequest,
)
from app.services.alias_excel_parser import parse_bulk_alias_excel

router = APIRouter(prefix="/products", tags=["Product Master Catalog"])


def _sync_product_aliases(db: Session, product_id: int, aliases: List[ProductAliasInput]):
    """Replaces warehouse-scoped aliases for a product when aliases list is provided."""
    db.query(ProductCodeAlias).filter(ProductCodeAlias.product_id == product_id).delete()
    seen = set()
    for a in aliases:
        ext_name = (a.external_name or "").strip()
        ext_code = (a.external_code or "").strip().upper() or None
        if not ext_name and not ext_code:
            continue
        dedup_key = (a.warehouse_id, ext_code or "", ext_name.lower())
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        db.add(ProductCodeAlias(
            warehouse_id=a.warehouse_id,
            external_code=ext_code,
            external_name=ext_name[:200],
            product_id=product_id
        ))


def _serialize_aliases_map(db: Session) -> dict:
    rows = db.query(ProductCodeAlias).order_by(ProductCodeAlias.id.asc()).all()
    wh_map = {w.id: w.name for w in db.query(Warehouse).all()}
    result = {}
    for a in rows:
        result.setdefault(a.product_id, []).append({
            "id": a.id,
            "warehouse_id": a.warehouse_id,
            "warehouse_name": wh_map.get(a.warehouse_id, "All Warehouses") if a.warehouse_id else "All Warehouses",
            "external_code": a.external_code or "",
            "external_name": a.external_name or ""
        })
    return result

@router.get("")
def list_products(
    product_type: Optional[str] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    include_inactive: bool = False,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    query = db.query(Product)
    if not include_inactive:
        query = query.filter(Product.is_active == True)
    if product_type and product_type != "All":
        query = query.filter(Product.product_type == product_type)
    if category and category != "All":
        if category in ("Medicines", "Promotional Articles"):
            query = query.filter(Product.product_type == category)
        else:
            query = query.filter(Product.category == category)
    if search:
        search_filter = f"%{search}%"
        query = query.filter(
            or_(
                Product.name.ilike(search_filter),
                Product.sku.ilike(search_filter),
                Product.category.ilike(search_filter),
                Product.product_type.ilike(search_filter),
                Product.product_packaging.ilike(search_filter)
            )
        )
    products = query.order_by(Product.name.asc()).all()
    aliases_map = _serialize_aliases_map(db)

    return [
        {
            "id": p.id,
            "sku": p.sku,
            "name": p.name,
            "product_type": p.product_type or "Medicines",
            "product_packaging": p.product_packaging or "",
            "category": p.category,
            "units_per_carton": p.units_per_carton,
            "unit_of_measure": p.unit_of_measure,
            "unit_price": float(p.unit_price or 0.0),
            "is_active": p.is_active,
            "aliases": aliases_map.get(p.id, []),
            "alias_count": len(aliases_map.get(p.id, [])),
            "created_at": str(p.created_at) if p.created_at else ""
        }
        for p in products
    ]

@router.get("/categories")
def get_categories(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    lookup_cats = db.query(LookupValue).filter(
        LookupValue.lookup_type_code == "THERAPEUTIC_CLASS",
        LookupValue.is_active == True
    ).order_by(LookupValue.sort_order.asc()).all()
    if lookup_cats:
        return [c.label for c in lookup_cats]

    cats = db.query(Product.category).distinct().filter(
        Product.is_active == True,
        Product.product_type == "Medicines"
    ).all()
    existing_cats = [c[0] for c in cats if c[0]]
    if existing_cats:
        return sorted(list(set(existing_cats)))
    defaults = [
        "Antibiotics", "Analgesics & Anti-inflammatory", "Antimalarials",
        "Anthelmintics (Desparasitantes)", "Antifungals (Dermatologia)",
        "Vitamins & Nutritional Supplements", "Gastrointestinal & Antiulcer",
        "Respiratory & Cough", "Medical Devices & Consumables",
        "Electrolytes & Rehydration", "Appetite Stimulants & Tonics",
        "ENT / Nasal Decongestants", "General Medicine"
    ]
    return sorted(defaults)

def _generate_promo_sku(db: Session) -> str:
    count = db.query(Product).filter(Product.product_type == "Promotional Articles").count() + 1
    while True:
        candidate = f"PROMO-{count:03d}"
        if not db.query(Product).filter(Product.sku == candidate).first():
            return candidate
        count += 1

@router.post("", status_code=status.HTTP_201_CREATED)
def create_product(
    payload: ProductCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can add products.")
    ptype = (payload.product_type or "Medicines").strip()
    if ptype not in ("Medicines", "Promotional Articles"):
        ptype = "Medicines"

    if ptype == "Promotional Articles":
        sku_clean = payload.sku.strip().upper() if payload.sku and payload.sku.strip() else _generate_promo_sku(db)
        category_clean = "Promotional Articles"
        uom_clean = payload.unit_of_measure or "Piece / Unit"
        packaging_clean = payload.product_packaging.strip() if payload.product_packaging else None
        price_val = payload.unit_price or 0.0
    else:
        if not payload.sku or not payload.sku.strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Product Code (SKU) is required for Medicines."
            )
        sku_clean = payload.sku.strip().upper()
        category_clean = (payload.category or "General Medicine").strip()
        uom_clean = payload.unit_of_measure or "Box"
        packaging_clean = payload.product_packaging.strip() if payload.product_packaging else None
        price_val = payload.unit_price or 0.0

    existing = db.query(Product).filter(Product.sku == sku_clean).first()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Product with Code '{sku_clean}' already exists ({existing.name})."
        )

    product = Product(
        sku=sku_clean,
        name=payload.name.strip(),
        product_type=ptype,
        product_packaging=packaging_clean,
        category=category_clean,
        units_per_carton=max(1, payload.units_per_carton),
        unit_of_measure=uom_clean,
        unit_price=price_val,
        is_active=True
    )
    db.add(product)
    db.flush()
    if payload.aliases is not None:
        _sync_product_aliases(db, product.id, payload.aliases)
    db.commit()
    db.refresh(product)

    return {
        "status": "success",
        "id": product.id,
        "sku": product.sku,
        "name": product.name,
        "product_type": product.product_type,
        "product_packaging": product.product_packaging or "",
        "category": product.category,
        "units_per_carton": product.units_per_carton,
        "unit_of_measure": product.unit_of_measure,
        "unit_price": float(product.unit_price or 0.0),
        "is_active": product.is_active,
        "message": f"{ptype[:-1] if ptype.endswith('s') else ptype} '{product.name}' added to catalog!"
    }

@router.put("/{product_id}")
def update_product(
    product_id: int,
    payload: ProductUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can edit products.")
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    if payload.product_type is not None and payload.product_type in ("Medicines", "Promotional Articles"):
        product.product_type = payload.product_type
        if payload.product_type == "Promotional Articles":
            product.category = "Promotional Articles"

    if payload.sku is not None and payload.sku.strip():
        sku_clean = payload.sku.strip().upper()
        if sku_clean != product.sku:
            existing = db.query(Product).filter(Product.sku == sku_clean).first()
            if existing:
                raise HTTPException(status_code=400, detail=f"Product Code '{sku_clean}' is already assigned to another item.")
            product.sku = sku_clean

    if payload.name is not None:
        product.name = payload.name.strip()
    if payload.product_packaging is not None:
        product.product_packaging = payload.product_packaging.strip()
    if payload.category is not None and product.product_type != "Promotional Articles":
        product.category = payload.category.strip()
    if payload.units_per_carton is not None:
        product.units_per_carton = max(1, payload.units_per_carton)
    if payload.unit_of_measure is not None:
        product.unit_of_measure = payload.unit_of_measure
    if payload.unit_price is not None:
        product.unit_price = payload.unit_price
    if payload.is_active is not None:
        product.is_active = payload.is_active
    if payload.aliases is not None:
        _sync_product_aliases(db, product.id, payload.aliases)

    db.commit()
    return {"status": "success", "message": f"Product '{product.name}' updated successfully"}

@router.patch("/{product_id}/status")
@router.delete("/{product_id}")
def toggle_product_status(
    product_id: int,
    is_active: Optional[bool] = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can discontinue or enable products.")
    product = db.query(Product).filter(Product.id == product_id).first()
    if not product:
        raise HTTPException(status_code=404, detail="Product not found")

    # Soft toggle only — products are never deleted
    if is_active is not None:
        product.is_active = is_active
    else:
        product.is_active = not product.is_active
    db.commit()
    status_str = "enabled" if product.is_active else "discontinued"
    return {
        "status": "success",
        "is_active": product.is_active,
        "message": f"Product '{product.name}' has been {status_str}."
    }

@router.post("/bulk")
def bulk_upload_products(
    payload: ProductBulkCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can bulk import products.")
    created_count = 0
    updated_count = 0

    for item in payload.products:
        sku_clean = item.sku.strip().upper()
        if not sku_clean or not item.name:
            continue

        existing = db.query(Product).filter(Product.sku == sku_clean).first()
        if existing:
            existing.name = item.name.strip()
            existing.category = item.category.strip() or existing.category
            existing.units_per_carton = max(1, item.units_per_carton)
            existing.unit_of_measure = item.unit_of_measure or existing.unit_of_measure
            if item.unit_price:
                existing.unit_price = item.unit_price
            existing.is_active = True
            updated_count += 1
        else:
            new_prod = Product(
                sku=sku_clean,
                name=item.name.strip(),
                category=item.category.strip() or "General Medicine",
                units_per_carton=max(1, item.units_per_carton),
                unit_of_measure=item.unit_of_measure or "Units",
                unit_price=item.unit_price or 0.0,
                is_active=True
            )
            db.add(new_prod)
            created_count += 1

    db.commit()
    return {
        "status": "success",
        "created": created_count,
        "updated": updated_count,
        "total": created_count + updated_count,
        "message": f"Catalog updated: {created_count} new products added, {updated_count} updated."
    }


@router.post("/aliases/preview-excel")
async def preview_bulk_alias_excel(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can bulk upload product aliases.")
    ext = (file.filename or "").lower().rsplit(".", 1)[-1]
    if ext not in ("xls", "xlsx"):
        raise HTTPException(
            status_code=400,
            detail="Only Excel files (.xls or .xlsx) are allowed for bulk alias upload."
        )
    content = await file.read()
    try:
        return parse_bulk_alias_excel(content, file.filename or "aliases.xlsx", db)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to parse alias Excel file: {str(e)}")


@router.post("/aliases/commit-excel")
def commit_bulk_alias_excel(
    payload: BulkAliasCommitRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    if current_user.role.code not in ["SUPER_ADMIN", "HQ_ADMIN"]:
        raise HTTPException(status_code=403, detail="Only Super Admin or HQ Admin can bulk import product aliases.")

    mode = (payload.mode or "MERGE").strip().upper()
    if mode not in ("MERGE", "OVERWRITE"):
        mode = "MERGE"

    # Aggregate submitted alias rows per product_id in case the uploaded sheet lists a product twice
    grouped_by_pid = {}
    for r in payload.rows:
        if not r.product_id:
            continue
        grouped_by_pid.setdefault(r.product_id, []).extend(r.aliases or [])

    if not grouped_by_pid:
        raise HTTPException(status_code=400, detail="No matched products to update.")

    valid_pids = {
        p.id for p in db.query(Product.id).filter(Product.id.in_(list(grouped_by_pid.keys()))).all()
    }
    valid_wh_ids = {w.id for w in db.query(Warehouse.id).all()}

    products_updated = 0
    aliases_added = 0
    aliases_skipped_dup = 0
    aliases_cleared = 0

    for pid, incoming_aliases in grouped_by_pid.items():
        if pid not in valid_pids:
            continue

        # Normalize & deduplicate incoming aliases first
        cleaned_incoming = []
        incoming_seen = set()
        for a in incoming_aliases:
            ext_name = (a.external_name or "").strip()
            ext_code = (a.external_code or "").strip().upper() or None
            if not ext_name and not ext_code:
                continue
            wh_id = a.warehouse_id if (a.warehouse_id in valid_wh_ids) else None
            dedup_key = (wh_id, ext_code or "", ext_name.lower())
            if dedup_key in incoming_seen:
                continue
            incoming_seen.add(dedup_key)
            cleaned_incoming.append((wh_id, ext_code, ext_name[:200]))

        if mode == "OVERWRITE":
            deleted = db.query(ProductCodeAlias).filter(ProductCodeAlias.product_id == pid).delete()
            aliases_cleared += int(deleted or 0)
            for wh_id, ext_code, ext_name in cleaned_incoming:
                db.add(ProductCodeAlias(
                    warehouse_id=wh_id,
                    external_code=ext_code,
                    external_name=ext_name,
                    product_id=pid,
                ))
                aliases_added += 1
            products_updated += 1
        else:
            # MERGE mode: ignore rows with zero incoming aliases and only append non-duplicates
            if not cleaned_incoming:
                continue
            existing_rows = db.query(ProductCodeAlias).filter(ProductCodeAlias.product_id == pid).all()
            existing_keys = {
                (e.warehouse_id, (e.external_code or "").strip().upper(), (e.external_name or "").strip().lower())
                for e in existing_rows
            }
            added_for_prod = 0
            for wh_id, ext_code, ext_name in cleaned_incoming:
                key = (wh_id, ext_code or "", ext_name.lower())
                if key in existing_keys:
                    aliases_skipped_dup += 1
                    continue
                existing_keys.add(key)
                db.add(ProductCodeAlias(
                    warehouse_id=wh_id,
                    external_code=ext_code,
                    external_name=ext_name,
                    product_id=pid,
                ))
                aliases_added += 1
                added_for_prod += 1
            if added_for_prod > 0:
                products_updated += 1

    db.commit()
    return {
        "status": "success",
        "mode": mode,
        "products_updated": products_updated,
        "aliases_added": aliases_added,
        "aliases_skipped_duplicate": aliases_skipped_dup,
        "aliases_cleared": aliases_cleared,
        "message": (
            f"Bulk alias import ({mode}) complete: {aliases_added} aliases added across {products_updated} products."
        ),
    }
