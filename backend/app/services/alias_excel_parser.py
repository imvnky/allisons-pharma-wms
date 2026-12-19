import re
from typing import List, Dict, Any, Optional, Tuple
from sqlalchemy.orm import Session
from app.models.entities import Product, ProductCodeAlias, Warehouse
from app.services.excel_sales_parser import _normalize_text, _read_excel_rows, _clean_header, _find_col


_TRAILING_SKU_RE = re.compile(r"\[([A-Za-z0-9\-_.]+)\]\s*$")


def _split_alias_cell(cell_val: Any) -> List[Tuple[Optional[str], str]]:
    """
    Splits a single warehouse alias cell by semicolons (;) and newlines.
    Supports optional 'EXT_CODE | Alias Name' format or plain alias names.
    """
    if cell_val is None:
        return []
    raw = str(cell_val).strip()
    if not raw or raw in ("—", "-", "N/A", "null", "None"):
        return []

    parsed: List[Tuple[Optional[str], str]] = []
    seen = set()
    for part in re.split(r"[;\r\n]+", raw):
        token = part.strip()
        if not token or token in ("—", "-"):
            continue
        ext_code: Optional[str] = None
        ext_name: str = token
        if "|" in token:
            left, right = token.split("|", 1)
            c = left.strip().upper()
            n = right.strip()
            if n:
                ext_code = c[:100] if c else None
                ext_name = n
            elif c:
                ext_code = c[:100]
                ext_name = ""
        ext_name = ext_name[:200]
        dedup_key = (ext_code or "", ext_name.lower())
        if dedup_key in seen:
            continue
        seen.add(dedup_key)
        parsed.append((ext_code, ext_name))
    return parsed


def _match_product_from_details(
    raw_text: str,
    by_sku: Dict[str, Product],
    by_exact_name: Dict[str, Product],
    by_norm_name: Dict[str, Product],
    by_norm_full: Dict[str, Product],
) -> Tuple[Optional[Product], str]:
    clean = str(raw_text or "").strip()
    if not clean:
        return None, "UNMATCHED"

    # 1. Exact trailing [SKU] tag from downloaded template: "Product Name — Pack [SKU]"
    m = _TRAILING_SKU_RE.search(clean)
    if m:
        sku_tag = m.group(1).strip().upper()
        if sku_tag in by_sku:
            return by_sku[sku_tag], "EXACT_SKU_TAG"

    # 2. Direct SKU text
    upper_clean = clean.upper()
    if upper_clean in by_sku:
        return by_sku[upper_clean], "EXACT_SKU"

    # Strip trailing [SKU] and/or " — Pack" details for name fallbacks
    no_bracket = _TRAILING_SKU_RE.sub("", clean).strip()
    name_only = no_bracket.split(" — ", 1)[0].strip() if " — " in no_bracket else no_bracket

    # 3. Exact case-insensitive Product.name
    for cand in (clean.lower(), no_bracket.lower(), name_only.lower()):
        if cand in by_exact_name:
            return by_exact_name[cand], "EXACT_NAME"

    # 4. Normalized text match (handles accents / abbreviations)
    for cand in (no_bracket, name_only):
        norm = _normalize_text(cand)
        if not norm:
            continue
        if norm in by_norm_name:
            return by_norm_name[norm], "FUZZY_NAME"
        if norm in by_norm_full:
            return by_norm_full[norm], "FUZZY_NAME"

    return None, "UNMATCHED"


def parse_bulk_alias_excel(file_bytes: bytes, filename: str, db: Session) -> Dict[str, Any]:
    rows = _read_excel_rows(file_bytes, filename)
    if not rows or len(rows) < 2:
        raise ValueError("Excel file is empty or has no data rows.")

    # Locate header row within top 10 rows (supports optional top banner/instruction rows)
    header_idx = 0
    found_header = False
    prod_tokens = ("sku", "product", "produto", "artigo", "medicine")
    wh_tokens = ("all warehouses", "all warehouse", "todos", "lobito", "mulemba", "palanca")
    for r_idx in range(min(10, len(rows))):
        cells = [_clean_header(c) for c in rows[r_idx]]
        # Header row should have short column titles matching both product & warehouse columns
        has_prod = any(c == t or t in c for c in cells for t in prod_tokens)
        has_wh = any(c == w or w in c for c in cells for w in wh_tokens)
        # Skip banner/hint rows where a single cell contains long instructional sentences
        if has_prod and has_wh and not any("separate multiple" in c or "separe multiplos" in c for c in cells):
            header_idx = r_idx
            found_header = True
            break

    headers = [_clean_header(c) for c in rows[header_idx]]
    sku_col = _find_col(
        headers,
        ["sku", "product code", "cod artigo", "codigo sku", "codigo", "code"],
    )
    prod_col = _find_col(
        headers,
        [
            "product name",
            "product name details",
            "product name & details",
            "product details",
            "nome do produto",
            "produto",
            "product",
        ],
    )
    all_col = _find_col(
        headers,
        ["all warehouses", "all warehouse", "todos os armazens", "todos armazens", "all"],
    )
    lobito_col = _find_col(headers, ["lobito", "lobito warehouses", "lobito warehouse"])
    mulemba_col = _find_col(headers, ["mulemba", "mulemba warehouses", "mulemba warehouse"])
    palanca_col = _find_col(headers, ["palanca", "palanca warehouses", "palanca warehouse"])

    if not found_header and sku_col == -1 and prod_col == -1:
        raise ValueError(
            "Could not detect required columns. Expected: 'SKU', 'Product Name', 'All warehouses', 'Lobito', 'Mulemba', 'Palanca'."
        )
    if (sku_col == -1 and prod_col == -1) or (all_col == -1 and lobito_col == -1 and mulemba_col == -1 and palanca_col == -1):
        raise ValueError(
            "Could not detect Product/SKU column and warehouse alias columns ('All warehouses', 'Lobito', 'Mulemba', 'Palanca')."
        )

    # Warehouse lookup by code
    warehouses = db.query(Warehouse).all()
    wh_by_code = {w.code.upper(): w for w in warehouses if w.code}
    scope_cols: List[Tuple[int, Optional[int], str, str]] = [
        (all_col, None, "ALL", "All Warehouses"),
        (
            lobito_col,
            wh_by_code["LOBITO"].id if "LOBITO" in wh_by_code else None,
            "LOBITO",
            wh_by_code["LOBITO"].name if "LOBITO" in wh_by_code else "Lobito Warehouse",
        ),
        (
            mulemba_col,
            wh_by_code["MULEMBA"].id if "MULEMBA" in wh_by_code else None,
            "MULEMBA",
            wh_by_code["MULEMBA"].name if "MULEMBA" in wh_by_code else "Mulemba Warehouse",
        ),
        (
            palanca_col,
            wh_by_code["PALANCA"].id if "PALANCA" in wh_by_code else None,
            "PALANCA",
            wh_by_code["PALANCA"].name if "PALANCA" in wh_by_code else "Palanca Warehouse",
        ),
    ]

    # Product lookup indices (include inactive too so aliases can be mapped cleanly across entire catalog)
    all_products = db.query(Product).order_by(Product.name.asc()).all()
    by_sku = {p.sku.strip().upper(): p for p in all_products if p.sku}
    by_exact_name = {p.name.strip().lower(): p for p in all_products if p.name}
    by_norm_name = {_normalize_text(p.name): p for p in all_products if p.name and _normalize_text(p.name)}
    by_norm_full = {
        _normalize_text(f"{p.name} {p.product_packaging or ''}"): p
        for p in all_products
        if p.name
    }

    existing_count_map: Dict[int, int] = {}
    for al in db.query(ProductCodeAlias.product_id).all():
        existing_count_map[al.product_id] = existing_count_map.get(al.product_id, 0) + 1

    parsed_rows: List[Dict[str, Any]] = []
    matched_count = 0
    unmatched_count = 0
    total_aliases_parsed = 0

    for offset, row in enumerate(rows[header_idx + 1:], start=header_idx + 2):
        if not row:
            continue
        raw_sku = str(row[sku_col] or "").strip() if (sku_col != -1 and sku_col < len(row)) else ""
        raw_prod = str(row[prod_col] or "").strip() if (prod_col != -1 and prod_col < len(row)) else ""
        if not raw_sku and not raw_prod:
            continue

        matched_prod = None
        match_type = "UNMATCHED"
        if raw_sku and raw_sku.upper() in by_sku:
            matched_prod = by_sku[raw_sku.upper()]
            match_type = "EXACT_SKU"
        elif raw_prod:
            matched_prod, match_type = _match_product_from_details(
                raw_prod, by_sku, by_exact_name, by_norm_name, by_norm_full
            )

        raw_display = f"{raw_prod} ({raw_sku})" if (raw_prod and raw_sku) else (raw_prod or raw_sku)

        row_aliases: List[Dict[str, Any]] = []
        row_dedup = set()
        for col_idx, wh_id, wh_code, wh_label in scope_cols:
            if col_idx == -1 or col_idx >= len(row):
                continue
            # Skip warehouse-specific column if warehouse does not exist in DB
            if wh_code != "ALL" and wh_id is None:
                continue
            items = _split_alias_cell(row[col_idx])
            for ext_code, ext_name in items:
                key = (wh_id, ext_code or "", ext_name.lower())
                if key in row_dedup:
                    continue
                row_dedup.add(key)
                row_aliases.append({
                    "warehouse_id": wh_id,
                    "warehouse_code": wh_code,
                    "warehouse_label": wh_label,
                    "external_code": ext_code or "",
                    "external_name": ext_name,
                })

        if matched_prod:
            matched_count += 1
        else:
            unmatched_count += 1
        total_aliases_parsed += len(row_aliases)

        parsed_rows.append({
            "row_number": offset,
            "raw_product_text": raw_display,
            "matched_product_id": matched_prod.id if matched_prod else None,
            "matched_sku": matched_prod.sku if matched_prod else None,
            "matched_name": matched_prod.name if matched_prod else None,
            "match_type": match_type,
            "existing_alias_count": existing_count_map.get(matched_prod.id, 0) if matched_prod else 0,
            "aliases": row_aliases,
        })

    return {
        "filename": filename,
        "total_rows": len(parsed_rows),
        "matched_rows": matched_count,
        "unmatched_rows": unmatched_count,
        "total_aliases_parsed": total_aliases_parsed,
        "rows": parsed_rows,
    }
