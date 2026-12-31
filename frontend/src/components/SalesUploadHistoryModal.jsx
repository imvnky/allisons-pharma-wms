import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { apiRequest } from "../services/api";
import { useLanguage } from "../context/LanguageContext";
import { History, X, RotateCcw, CheckCircle2, RefreshCw } from "lucide-react";

const STATUS_STYLES = {
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  SUPERSEDED: "bg-amber-50 text-amber-800 border-amber-200",
  REVERSED: "bg-rose-50 text-rose-700 border-rose-200",
};

export default function SalesUploadHistoryModal({
  isOpen,
  onClose,
  uploadType = "DAILY", // "DAILY" | "MONTHLY"
  warehouseId,
  warehouseName,
  targetDate,
  cycleId,
  cycleCode,
}) {
  const { language, t } = useLanguage();
  const isPt = language === "pt";
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [scopeOnly, setScopeOnly] = useState(true);

  useEffect(() => {
    if (!isOpen || !warehouseId || warehouseId === "ALL") return;
    setLoading(true);
    const params = new URLSearchParams({
      warehouse_id: String(warehouseId),
      upload_type: uploadType,
      limit: "30",
    });
    if (scopeOnly) {
      if (uploadType === "DAILY" && targetDate) params.set("target_date", targetDate);
      if (uploadType === "MONTHLY" && cycleId) params.set("cycle_id", String(cycleId));
    }
    apiRequest(`/reconciliation/sales-uploads?${params.toString()}`)
      .then((res) => setLogs(Array.isArray(res) ? res : []))
      .catch(() => setLogs([]))
      .finally(() => setLoading(false));
  }, [isOpen, warehouseId, uploadType, targetDate, cycleId, scopeOnly]);

  if (!isOpen) return null;

  const renderStatusLabel = (status) => {
    const s = (status || "ACTIVE").toUpperCase();
    if (s === "REVERSED") return t("salesUpload.statusReversed", isPt ? "REVERTIDO" : "REVERSED");
    if (s === "SUPERSEDED") return t("salesUpload.statusSuperseded", isPt ? "SUBSTITUÍDO" : "SUPERSEDED");
    return t("salesUpload.statusActive", isPt ? "ATIVO" : "ACTIVE");
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-[10005] overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bento-card max-w-3xl w-full rounded-t-3xl rounded-b-none sm:rounded-2xl p-4 sm:p-6 space-y-4 my-auto max-h-[90dvh] flex flex-col shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-100 pb-3 shrink-0">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-600" />
              <span>{t("salesUpload.historyTitle", "Sales Upload Audit History")}</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              <strong className="text-slate-700">{warehouseName || `#${warehouseId}`}</strong> •{" "}
              {uploadType === "MONTHLY" ? (cycleCode || `#${cycleId}`) : targetDate}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 shrink-0 text-xs">
          <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 font-bold">
            <button
              type="button"
              onClick={() => setScopeOnly(true)}
              className={`px-3 py-1 rounded-lg cursor-pointer transition-colors ${
                scopeOnly ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {uploadType === "MONTHLY"
                ? t("salesUpload.thisCycleOnly", "This Cycle")
                : t("salesUpload.thisDateOnly", "This Date")}
            </button>
            <button
              type="button"
              onClick={() => setScopeOnly(false)}
              className={`px-3 py-1 rounded-lg cursor-pointer transition-colors ${
                !scopeOnly ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {t("salesUpload.allRecentUploads", "All Recent Uploads")}
            </button>
          </div>
          <span className="text-[11px] text-slate-500 font-semibold">
            {logs.length} {t("salesUpload.recordsCount", "records")}
          </span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <RefreshCw className="w-5 h-5 animate-spin text-indigo-600" />
            <span>{t("common.loading", "Loading...")}</span>
          </div>
        ) : logs.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            {t("salesUpload.noHistoryFound", "No sales Excel uploads found for this selection.")}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
            {logs.map((lg) => {
              const st = (lg.status || "ACTIVE").toUpperCase();
              const cls = STATUS_STYLES[st] || STATUS_STYLES.ACTIVE;
              return (
                <div
                  key={lg.id}
                  className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                    st === "ACTIVE"
                      ? "bg-white border-emerald-200"
                      : st === "REVERSED"
                      ? "bg-rose-50/40 border-rose-200"
                      : "bg-slate-50 border-slate-200"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border inline-flex items-center gap-1 ${cls}`}>
                        {st === "ACTIVE" ? <CheckCircle2 className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                        {renderStatusLabel(st)}
                      </span>
                      <span className="font-bold text-slate-900 truncate" title={lg.filename}>
                        {lg.filename}
                      </span>
                    </div>
                    <span className="font-mono font-black text-indigo-700 shrink-0">
                      {(lg.total_units_sold || 0).toLocaleString()} {t("common.units", "units")}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                    {lg.target_date && (
                      <span>
                        <strong>{t("salesUpload.dateLabel", "Date:")}</strong> {lg.target_date}
                      </span>
                    )}
                    <span>
                      <strong>{t("salesUpload.uploadedByLabel", "Uploaded by:")}</strong> {lg.uploaded_by} ({lg.created_at})
                    </span>
                    <span>
                      <strong>{t("salesUpload.matchedLabel", "Matched:")}</strong> {lg.matched_rows} / {lg.total_rows}
                    </span>
                  </div>

                  {st === "REVERSED" && (
                    <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-[11px] text-rose-900 space-y-0.5">
                      <div>
                        <strong>{t("salesUpload.reversedByLabel", "Reverted by:")}</strong>{" "}
                        {lg.reversed_by || "Admin"} {lg.reversed_at ? `(${lg.reversed_at})` : ""}
                      </div>
                      {lg.reversal_reason && (
                        <div>
                          <strong>{t("salesUpload.reversalReasonLabel", "Reason:")}</strong> {lg.reversal_reason}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
