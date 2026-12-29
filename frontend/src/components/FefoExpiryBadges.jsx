import React, { useState, useEffect } from "react";
import PortalSelect from "./PortalSelect";
import { useLanguage } from "../context/LanguageContext";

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

export function formatExpiryMonthYear(iso) {
  if (!iso) return "—";
  const s = String(iso).trim();
  if (!s) return "—";
  if (/^\d{4}-\d{2}/.test(s)) {
    const [y, m] = s.slice(0, 7).split("-");
    return `${m}/${y}`;
  }
  const slash = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (slash) return `${slash[1].padStart(2, "0")}/${slash[2]}`;
  return s;
}

export function toYearMonthValue(iso) {
  if (!iso) return "";
  const s = String(iso).trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const slash = s.match(/^(\d{1,2})\/(\d{4})$/);
  if (slash) return `${slash[2]}-${slash[1].padStart(2, "0")}`;
  return "";
}

const EXPIRY_MONTHS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

export function MonthYearInput({
  value = "",
  onChange,
  disabled = false,
  highlightRequired = false,
  className = "",
}) {
  const { language } = useLanguage();
  const isPt = language === "pt";
  const normalized = toYearMonthValue(value);
  const [selYear, setSelYear] = useState(normalized ? normalized.slice(0, 4) : "");
  const [selMonth, setSelMonth] = useState(normalized ? normalized.slice(5, 7) : "");

  useEffect(() => {
    const norm = toYearMonthValue(value);
    if (norm) {
      setSelYear(norm.slice(0, 4));
      setSelMonth(norm.slice(5, 7));
    } else if (!value) {
      setSelYear("");
      setSelMonth("");
    }
  }, [value]);

  const nowYear = new Date().getFullYear();
  const baseYears = Array.from({ length: 15 }, (_, i) => String(nowYear - 2 + i));
  const years = selYear && !baseYears.includes(selYear) ? [selYear, ...baseYears].sort() : baseYears;

  function handleMonthChange(m) {
    setSelMonth(m);
    if (m && selYear) {
      onChange?.(`${selYear}-${m}`);
    } else if (!m && normalized) {
      onChange?.("");
    }
  }

  function handleYearChange(y) {
    setSelYear(y);
    if (selMonth && y) {
      onChange?.(`${y}-${selMonth}`);
    } else if (!y && normalized) {
      onChange?.("");
    }
  }

  const borderCls =
    highlightRequired && !normalized
      ? "border-amber-300 focus-within:border-indigo-500"
      : "border-slate-200 focus-within:border-indigo-500";

  return (
    <div
      className={`inline-flex items-center gap-0.5 px-1.5 py-1.5 lg:py-1 rounded-xl lg:rounded-lg border bg-white text-xs lg:text-[11px] font-mono whitespace-nowrap ${
        disabled ? "bg-slate-100 opacity-75" : ""
      } ${borderCls} ${className}`}
    >
      <PortalSelect
        ariaLabel={isPt ? "Mês de Validade" : "Expiry Month"}
        title={isPt ? "Mês de Validade (MM)" : "Expiry Month (MM)"}
        disabled={disabled}
        value={selMonth}
        searchable={false}
        menuMinWidth={100}
        onChange={(val) => handleMonthChange(val)}
        placeholder="MM"
        chevronClassName="w-2.5 h-2.5 text-slate-400 shrink-0"
        options={[
          { value: "", label: "MM" },
          ...EXPIRY_MONTHS.map((m) => ({ value: m, label: m })),
        ]}
        className="bg-transparent font-bold text-slate-800 px-1 py-0.5 rounded focus:ring-0 min-w-[44px] justify-center shrink-0"
      />
      <span className="text-slate-400 font-bold shrink-0">/</span>
      <PortalSelect
        ariaLabel={isPt ? "Ano de Validade" : "Expiry Year"}
        title={isPt ? "Ano de Validade (AAAA)" : "Expiry Year (YYYY)"}
        disabled={disabled}
        value={selYear}
        searchable={false}
        menuMinWidth={112}
        onChange={(val) => handleYearChange(val)}
        placeholder={isPt ? "AAAA" : "YYYY"}
        chevronClassName="w-2.5 h-2.5 text-slate-400 shrink-0"
        options={[
          { value: "", label: isPt ? "AAAA" : "YYYY" },
          ...years.map((y) => ({ value: y, label: y })),
        ]}
        className="bg-transparent font-bold text-slate-800 px-1 py-0.5 rounded focus:ring-0 min-w-[64px] justify-center shrink-0"
      />
    </div>
  );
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
      const expStr = formatExpiryMonthYear(lot.expiry_date);
      return lot.batch_number && lot.batch_number !== "OPENING" && lot.batch_number !== "ARRIVAL"
        ? `${qtyStr} • ${expStr} [${lot.batch_number}]`
        : `${qtyStr} • ${expStr}`;
    })
    .join(" | ");
}

export default function FefoExpiryBadges({ lots = [], isPt = false, showCartons = false, hideQuantities = false }) {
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
        const tooltip = hideQuantities
          ? `${formatExpiryMonthYear(lot.expiry_date)}${lot.days_remaining != null ? ` • ${lot.days_remaining}d` : ""}`
          : `${lot.batch_number || "Lot"} • ${lot.remaining_units || 0} units${lot.days_remaining != null ? ` • ${lot.days_remaining}d` : ""}`;
        return (
          <div
            key={`${lot.expiry_date || "none"}-${lot.batch_number || idx}-${idx}`}
            title={tooltip}
            className={`inline-flex items-center justify-between gap-2 px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold whitespace-nowrap ${cls}`}
          >
            <span>{formatExpiryMonthYear(lot.expiry_date)}</span>
            {!hideQuantities && <span className="opacity-85">{qtyDisplay}</span>}
          </div>
        );
      })}
    </div>
  );
}
