import io
import re
import unicodedata
from typing import List, Dict, Any, Optional, Tuple
from sqlalchemy.orm import Session
import xlrd
import openpyxl
from app.models.entities import Product, ProductCodeAlias


def _normalize_text(val: str) -> str:
    if not val:
        return ""
    # Strip accents
    s = unicodedata.normalize("NFKD", str(val)).encode("ascii", "ignore").decode("ascii")
    s = s.lower().strip()
    # Normalize common pharma abbreviations
    replacements = [
        (r"\bxrp\b", "xarope"),
        (r"\bcom\.?\b", "comprimidos"),
        (r"\bcomp\.?\b", "comprimidos"),
        (r"\bsup\.?\b", "suspensao"),
        (r"\bsusp\.?\b", "suspensao"),
        (r"\bgm\b", "g"),
        (r"\bgr\b", "g"),
        (r"\bml\b", "ml"),
        (r"\bunid\.?\b", "unidades"),
    ]
    for pattern, repl in replacements:
        s = re.sub(pattern, repl, s)
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def _read_excel_rows(file_bytes: bytes, filename: str) -> List[List[Any]]:
    ext = (filename or "").lower().rsplit(".", 1)[-1]
    if ext == "xls":
        wb = xlrd.open_workbook(file_contents=file_bytes)
        sh = wb.sheet_by_index(0)
        return [[sh.cell_value(r, c) for c in range(sh.ncols)] for r in range(sh.nrows)]
    elif ext == "xlsx":
        wb = openpyxl.load_workbook(io.BytesIO(file_bytes), data_only=True)
        sh = wb.active
        return [[cell for cell in row] for row in sh.iter_rows(values_only=True)]
    else:
        raise ValueError("Invalid file format. Only Excel files (.xls or .xlsx) are supported.")


def _find_col(headers: List[str], candidates: List[str]) -> int:
    for cand in candidates:
        for idx, h in enumerate(headers):
            if h == cand:
                return idx
    for cand in candidates:
        for idx, h in enumerate(headers):
            if cand in h:
                return idx
    return -1


def parse_sales_excel(file_bytes: bytes, filename: str, db: Session, warehouse_id: Optional[int] = None) -> Dict[str, Any]:
    rows = _read_excel_rows(file_bytes, filename)
    if not rows or len(rows) < 2:
        raise ValueError("Excel file is empty or has no data rows.")

    # Locate header row (usually row 0, or first row containing code/description/quantity)
    header_idx = 0
    for r_idx in range(min(10, len(rows))):
        row_str = " ".join(str(c or "").lower() for c in rows[r_idx])
        if ("item" in row_str or "code" in row_str or "sku" in row_str or "produto" in row_str) and (
            "qty" in row_str or "quantity" in row_str or "quantidade" in row_str or "sales" in row_str
        ):
            header_idx = r_idx
            break

    headers = [str(c or "").strip().lower() for c in rows[header_idx]]
    code_col = _find_col(headers, ["item code", "product code", "sku", "codigo", "code"])
    desc_col = _find_col(headers, ["item description", "product name", "description", "produto", "descricao", "name"])
    qty_col = _find_col(headers, ["quantity", "sales qty", "qty", "quantidade", "qtd"])
    sales_col = _find_col(headers, ["sales", "total gross amount", "total", "amount", "valor"])

    if qty_col == -1 or (code_col == -1 and desc_col == -1):
        raise ValueError(
            "Could not detect required Excel columns. Expected 'Item Code'/'SKU', 'Item Description'/'Product Name', and 'Quantity'."
        )

    # Load active catalog products & saved warehouse-scoped aliases
    products = db.query(Product).filter(Product.is_active == True).all()
    sku_map = {p.sku.strip().upper(): p for p in products if p.sku}
    norm_name_map = {_normalize_text(p.name): p for p in products}

    aliases = db.query(ProductCodeAlias).all()
    wh_code_map = {}
    wh_name_map = {}
    global_code_map = {}
    global_name_map = {}
    for a in aliases:
        if not a.product or not a.product.is_active:
            continue
        c_key = a.external_code.strip().upper() if a.external_code else ""
        n_key = _normalize_text(a.external_name) if a.external_name else ""
        if a.warehouse_id is not None:
            if c_key:
                wh_code_map[(a.warehouse_id, c_key)] = a.product
            if n_key:
                wh_name_map[(a.warehouse_id, n_key)] = a.product
        else:
            if c_key:
                global_code_map[c_key] = a.product
            if n_key:
                global_name_map[n_key] = a.product

    parsed_rows = []
    total_units = 0
    total_amount = 0.0
    matched_count = 0
    unmatched_count = 0

    for r_idx in range(header_idx + 1, len(rows)):
        row = rows[r_idx]
        if not row:
            continue

        raw_code = str(row[code_col] if code_col != -1 and code_col < len(row) else "").strip()
        raw_desc = str(row[desc_col] if desc_col != -1 and desc_col < len(row) else "").strip()
        raw_qty = row[qty_col] if qty_col < len(row) else 0
        raw_sales = row[sales_col] if sales_col != -1 and sales_col < len(row) else 0

        # Skip blank / footer / total rows
        if not raw_code and not raw_desc:
            continue
        if raw_code.lower() in ("total", "grand total", "subtotal") or raw_desc.lower() in ("total", "grand total", "subtotal"):
            continue

        try:
            qty_val = int(round(float(raw_qty or 0)))
        except (ValueError, TypeError):
            qty_val = 0

        try:
            sales_val = float(raw_sales or 0)
        except (ValueError, TypeError):
            sales_val = 0.0

        # Match product
        matched_product = None
        match_type = "UNMATCHED"

        code_upper = raw_code.upper()
        norm_desc = _normalize_text(raw_desc) if raw_desc else ""
        if code_upper and code_upper in sku_map:
            matched_product = sku_map[code_upper]
            match_type = "EXACT_SKU"
        elif warehouse_id and code_upper and (warehouse_id, code_upper) in wh_code_map:
            matched_product = wh_code_map[(warehouse_id, code_upper)]
            match_type = "WH_ALIAS_CODE"
        elif warehouse_id and norm_desc and (warehouse_id, norm_desc) in wh_name_map:
            matched_product = wh_name_map[(warehouse_id, norm_desc)]
            match_type = "WH_ALIAS_NAME"
        elif code_upper and code_upper in global_code_map:
            matched_product = global_code_map[code_upper]
            match_type = "GLOBAL_ALIAS_CODE"
        elif norm_desc and norm_desc in global_name_map:
            matched_product = global_name_map[norm_desc]
            match_type = "GLOBAL_ALIAS_NAME"
        elif norm_desc:
            if norm_desc in norm_name_map:
                matched_product = norm_name_map[norm_desc]
                match_type = "EXACT_NAME"
            else:
                # Fuzzy token overlap scoring
                desc_tokens = [t for t in norm_desc.split() if len(t) >= 3]
                best_score = 0.0
                best_prod = None
                if desc_tokens:
                    first_tok = desc_tokens[0]
                    for p_norm, p_obj in norm_name_map.items():
                        p_tokens = p_norm.split()
                        if not p_tokens:
                            continue
                        # Strong boost if primary brand word matches
                        overlap = len(set(desc_tokens) & set(p_tokens))
                        score = overlap / max(len(desc_tokens), len(p_tokens))
                        if first_tok == p_tokens[0] or first_tok in p_norm:
                            score += 0.35
                        if score > best_score:
                            best_score = score
                            best_prod = p_obj
                if best_prod and best_score >= 0.45:
                    matched_product = best_prod
                    match_type = "FUZZY_NAME"

        if matched_product:
            matched_count += 1
        else:
            unmatched_count += 1

        total_units += max(0, qty_val)
        total_amount += max(0.0, sales_val)

        parsed_rows.append({
            "row_number": r_idx + 1,
            "external_code": raw_code,
            "external_name": raw_desc,
            "quantity": max(0, qty_val),
            "sales_amount": round(max(0.0, sales_val), 2),
            "match_type": match_type,
            "matched_product_id": matched_product.id if matched_product else None,
            "matched_sku": matched_product.sku if matched_product else None,
            "matched_name": matched_product.name if matched_product else None,
        })

    return {
        "filename": filename,
        "total_rows": len(parsed_rows),
        "matched_rows": matched_count,
        "unmatched_rows": unmatched_count,
        "total_units_sold": total_units,
        "total_sales_amount": round(total_amount, 2),
        "rows": parsed_rows,
    }
