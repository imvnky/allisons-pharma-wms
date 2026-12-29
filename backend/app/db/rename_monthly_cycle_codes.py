"""
Safe Monthly Inventory cycle_code rename utility (adds DDMMYYYY period_end_date).

Example rename:
    INV-PALANCA-202612-01  (period_end_date=2026-12-26)  ->  INV-PALANCA-26122026-01

Default usage (READ-ONLY dry run — makes ZERO database changes):
    cd backend
    ./venv/bin/python app/db/rename_monthly_cycle_codes.py

Execute inside a single atomic transaction (ONLY after inspecting dry-run & taking pg_dump):
    cd backend
    ./venv/bin/python app/db/rename_monthly_cycle_codes.py --confirm
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import os
import sys
from typing import Any, Dict, List, Tuple

current_dir = os.path.dirname(os.path.abspath(__file__))
backend_dir = os.path.abspath(os.path.join(current_dir, "..", ".."))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from app.api.v1.inventory_cycles import _cycle_date_bounds  # noqa: E402
from app.core.database import SessionLocal  # noqa: E402
from app.models.entities import (  # noqa: E402
    ApiLog,
    InventorySession,
    MonthlyInventoryCycle,
    Warehouse,
)


def plan_and_execute_cycle_code_renames(db, confirm: bool = False) -> Dict[str, Any]:
    """
    Plans (and when confirm=True, atomically executes) cycle_code updates to:
        INV-{WAREHOUSE_CODE}-{DDMMYYYY}-{SEQ:02d}
    based on each cycle's authoritative period_end_date.
    Updates matching InventorySession.audit_cycle_number references cleanly.
    """
    warehouses = {w.id: w for w in db.query(Warehouse).all()}
    cycles = (
        db.query(MonthlyInventoryCycle)
        .order_by(
            MonthlyInventoryCycle.warehouse_id.asc(),
            MonthlyInventoryCycle.started_at.asc(),
            MonthlyInventoryCycle.id.asc(),
        )
        .all()
    )

    seq_counters: Dict[Tuple[int, str], int] = {}
    planned_changes: List[Dict[str, Any]] = []
    unchanged: List[Dict[str, Any]] = []

    for c in cycles:
        wh = warehouses.get(c.warehouse_id)
        wh_code = wh.code if wh else f"WH{c.warehouse_id}"
        p_start, p_end = _cycle_date_bounds(c)
        end_tag = p_end.strftime("%d%m%Y")
        key = (c.warehouse_id, end_tag)
        seq_counters[key] = seq_counters.get(key, 0) + 1
        new_code = f"INV-{wh_code}-{end_tag}-{seq_counters[key]:02d}"

        linked_sessions = (
            db.query(InventorySession)
            .filter(
                InventorySession.warehouse_id == c.warehouse_id,
                InventorySession.audit_cycle_number == c.cycle_code,
            )
            .count()
        )

        entry = {
            "cycle_id": c.id,
            "warehouse_code": wh_code,
            "cycle_month": c.cycle_month,
            "period_start_date": str(p_start),
            "period_end_date": str(p_end),
            "status": c.status,
            "old_code": c.cycle_code,
            "new_code": new_code,
            "linked_sessions": linked_sessions,
        }
        if c.cycle_code == new_code:
            unchanged.append(entry)
        else:
            planned_changes.append(entry)

    # Validate final uniqueness across ALL cycles before writing
    final_codes = [u["new_code"] for u in unchanged] + [p["new_code"] for p in planned_changes]
    if len(final_codes) != len(set(final_codes)):
        raise ValueError("Duplicate target cycle_code detected in rename plan; aborting.")

    if confirm and planned_changes:
        change_by_id = {p["cycle_id"]: p for p in planned_changes}
        target_cycles = [c for c in cycles if c.id in change_by_id]

        # Stage 1: temporary unique marker on MonthlyInventoryCycle to avoid unique collision swaps
        for c in target_cycles:
            c.cycle_code = f"__TMP_RENAME_{c.id}__"
        db.flush()

        # Stage 2: assign final DDMMYYYY codes and sync InventorySession.audit_cycle_number
        total_sessions_updated = 0
        for c in target_cycles:
            p = change_by_id[c.id]
            c.cycle_code = p["new_code"]
            if p["linked_sessions"] > 0:
                updated_rows = (
                    db.query(InventorySession)
                    .filter(
                        InventorySession.warehouse_id == c.warehouse_id,
                        InventorySession.audit_cycle_number == p["old_code"],
                    )
                    .update(
                        {InventorySession.audit_cycle_number: p["new_code"]},
                        synchronize_session=False,
                    )
                )
                total_sessions_updated += int(updated_rows or 0)

        db.add(
            ApiLog(
                request_id=f"MIGRATE-CYCLE-CODES-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}",
                message=f"Renamed {len(planned_changes)} monthly cycle code(s) to DDMMYYYY format",
                level="INFO",
                module_name="db_migration",
                file_name="rename_monthly_cycle_codes.py",
                method_name="plan_and_execute_cycle_code_renames",
                payload={
                    "renamed_count": len(planned_changes),
                    "sessions_updated": total_sessions_updated,
                    "changes": [
                        {"id": p["cycle_id"], "old": p["old_code"], "new": p["new_code"]}
                        for p in planned_changes
                    ],
                },
            )
        )
        db.commit()
    elif confirm:
        total_sessions_updated = 0
    else:
        total_sessions_updated = sum(p["linked_sessions"] for p in planned_changes)

    return {
        "confirmed": confirm,
        "planned_changes": planned_changes,
        "unchanged": unchanged,
        "total_sessions_affected": total_sessions_updated,
    }


def main():
    parser = argparse.ArgumentParser(description="Rename monthly cycle codes to include DDMMYYYY end date.")
    parser.add_argument("--confirm", action="store_true", help="Execute changes inside one DB transaction.")
    args = parser.parse_args()

    print("=" * 84)
    print("  ALISONS IMS - MONTHLY INVENTORY CYCLE CODE END-DATE RENAME (DDMMYYYY)")
    print("=" * 84)

    db = SessionLocal()
    try:
        res = plan_and_execute_cycle_code_renames(db, confirm=False)
        print(f"\n[UNCHANGED CYCLES ({len(res['unchanged'])})]")
        for u in res["unchanged"]:
            print(f"  id={u['cycle_id']:<4} | {u['old_code']:<28} | end={u['period_end_date']} | {u['status']}")

        print(f"\n[CYCLES TO RENAME ({len(res['planned_changes'])})]")
        if not res["planned_changes"]:
            print("  All monthly cycles already match the DDMMYYYY format.")
        for p in res["planned_changes"]:
            print(
                f"  id={p['cycle_id']:<4} | {p['old_code']:<24} -> {p['new_code']:<28} "
                f"| end={p['period_end_date']} | sessions={p['linked_sessions']} | {p['status']}"
            )

        if not args.confirm:
            print("\n[DRY RUN] No changes made. Re-run with `--confirm` after taking pg_dump to execute.")
            return

        if not res["planned_changes"]:
            print("\n[DONE] Nothing to rename.")
            return

        print("\n[EXECUTING ATOMIC TRANSACTION]...")
        exec_res = plan_and_execute_cycle_code_renames(db, confirm=True)
        print(
            f"[DONE] Renamed {len(exec_res['planned_changes'])} cycle(s) and synced "
            f"{exec_res['total_sessions_affected']} linked daily session(s)."
        )
    except Exception as exc:
        db.rollback()
        print(f"\n[ERROR] Rolled back transaction cleanly: {exc}")
        raise
    finally:
        db.close()


if __name__ == "__main__":
    main()
