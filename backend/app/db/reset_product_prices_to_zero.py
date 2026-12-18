"""
Reset Product Unit Prices to 0.00 (USD Transition Helper)

Sets `products.unit_price = 0.00` for all products in the catalog so old
Kwanza-denominated prices are cleared cleanly before Super Admin enters
new USD prices manually.

Preserves every product SKU, name, category, packaging, alias, and stock record.

Usage:
  Dry run (shows current non-zero price count, changes nothing):
    ./venv/bin/python app/db/reset_product_prices_to_zero.py
  Execute price reset:
    ./venv/bin/python app/db/reset_product_prices_to_zero.py --confirm
"""

import argparse
import os
import sys

backend_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from sqlalchemy import or_
from sqlalchemy.orm import Session
from app.core.database import SessionLocal
from app.models.entities import Product


def main():
    parser = argparse.ArgumentParser(description="Reset all Product unit_price values to 0.00.")
    parser.add_argument("--confirm", action="store_true", help="Actually update unit_price = 0.00 in PostgreSQL.")
    args = parser.parse_args()

    db: Session = SessionLocal()
    try:
        total_products = db.query(Product).count()
        non_zero_count = (
            db.query(Product)
            .filter(or_(Product.unit_price != 0, Product.unit_price.is_(None)))
            .count()
        )

        print("=" * 64)
        print("  ALISONS WMS — RESET PRODUCT UNIT PRICES TO $0.00")
        print("=" * 64)
        print(f"  Total products in catalog : {total_products}")
        print(f"  Products with price != 0  : {non_zero_count}")

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` to reset prices to 0.00.")
            return

        updated = (
            db.query(Product)
            .filter(or_(Product.unit_price != 0, Product.unit_price.is_(None)))
            .update({Product.unit_price: 0.00}, synchronize_session=False)
        )
        db.commit()
        print(f"\n[DONE] Reset unit_price to 0.00 for {updated} product(s).")
        print("  All product details, packaging, categories, and aliases are intact.")
        print("=" * 64)
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
