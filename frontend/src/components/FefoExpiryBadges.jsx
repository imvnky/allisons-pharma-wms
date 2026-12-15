import React from "react";

const URGENCY_STYLES = {
  EXPIRED: "bg-rose-100 text-rose-800 border-rose-300",
  CRITICAL: "bg-rose-50 text-rose-700 border-rose-200",
  WARNING: "bg-amber-50 text-amber-800 border-amber-200",
  NOTICE: "bg-indigo-50 text-indigo-700 border-indigo-200",
  OK: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

export function formatShortDate(iso) {
  if (!iso) return "—";
  const parts = String(iso).slice(0, 10).split("-");
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

export function formatFefoLotsForExcel(lots = [], isPt = false, showCartons = false) {
  if (!lots || lots.length === 0) return "—";
  const unitLabel = isPt ? "un" : "un";
  const ctnLabel = isPt ? "cx" : "ctn";
  return lots
    .map((lot) => {
      const qtyStr =
        showCartons && (lot.remaining_cartons || 0) > 0
          ? `${lot.remaining_cartons} ${ctnLabel} (${(lot.remaining_units || 0).toLocaleString()} ${unitLabel})`
          : `${(lot.remaining_units || 0).toLocaleString()} ${unitLabel}`;
      const expStr = formatShortDate(lot.expiry_date);
      return lot.batch_number && lot.batch_number !== "OPENING" && lot.batch_number !== "ARRIVAL"
        ? `${qtyStr} • ${expStr} [${lot.batch_number}]`
        : `${qtyStr} • ${expStr}`;
    })
    .join(" | ");
}

export default function FefoExpiryBadges({ lots = [], isPt = false, showCartons = false }) {
  if (!lots || lots.length === 0) {
    return <span className="text-slate-400 font-mono text-[11px]">—</span>;
  }

  return (
    <div className="flex flex-col gap-1">
      {lots.map((lot, idx) => {
        const cls = URGENCY_STYLES[lot.urgency] || "bg-slate-100 text-slate-700 border-slate-200";
        const unitLabel = isPt ? "un" : "un";
        const ctnLabel = isPt ? "cx" : "ctn";
        const qtyDisplay =
          showCartons && (lot.remaining_cartons || 0) > 0
            ? `${lot.remaining_cartons} ${ctnLabel} (${(lot.remaining_units || 0).toLocaleString()} ${unitLabel})`
            : `${(lot.remaining_units || 0).toLocaleString()} ${unitLabel}`;
        return (
          <div
            key={`${lot.expiry_date || "none"}-${lot.batch_number || idx}-${idx}`}
            title={`${lot.batch_number || "Lot"} • ${lot.remaining_units || 0} units${lot.days_remaining != null ? ` • ${lot.days_remaining}d` : ""}`}
            className={`inline-flex items-center justify-between gap-2 px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold whitespace-nowrap ${cls}`}
          >
            <span>{formatShortDate(lot.expiry_date)}</span>
            <span className="opacity-85">{qtyDisplay}</span>
          </div>
        );
      })}
    </div>
  );
}
