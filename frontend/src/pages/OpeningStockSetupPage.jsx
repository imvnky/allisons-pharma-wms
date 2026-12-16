import React, { useState, useEffect, useMemo, useRef } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest, API_BASE_URL } from "../services/api";
import { exportToXlsx } from "../utils/exportUtils";
import {
  Database,
  Lock,
  Unlock,
  CheckCircle2,
  Building2,
  Upload,
  FileSpreadsheet,
  Save,
  Search,
  RefreshCw,
  AlertTriangle,
  Calendar,
  History,
  X,
  Plus,
  Trash2
} from "lucide-react";

function getLocalTodayIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export default function OpeningStockSetupPage() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const isPt = language === "pt";
  const isSuperAdmin = user?.role?.code === "SUPER_ADMIN";
  const dateInputRef = useRef(null);

  const [statusData, setStatusData] = useState(null);
  const [selectedWhId, setSelectedWhId] = useState(null);
  const [whMeta, setWhMeta] = useState(null);
  const [openingDate, setOpeningDate] = useState(getLocalTodayIso());
  const [items, setItems] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [showAuditTrail, setShowAuditTrail] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [excelSummary, setExcelSummary] = useState(null);
  const [unlockModal, setUnlockModal] = useState(false);
  const [unlockReason, setUnlockReason] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (isSuperAdmin) {
      loadStatus();
    } else {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (selectedWhId && isSuperAdmin) {
      loadWarehouseSheet(selectedWhId);
    }
  }, [selectedWhId, isSuperAdmin]);

  async function loadStatus() {
    setLoading(true);
    try {
      const data = await apiRequest("/opening-stock/status");
      setStatusData(data);
      const list = data?.warehouses || [];
      if (list.length > 0) {
        setSelectedWhId((prev) => {
          if (prev && list.some((w) => w.warehouse_id === prev)) return prev;
          const firstUnlocked = list.find((w) => !w.opening_stock_locked);
          return firstUnlocked ? firstUnlocked.warehouse_id : list[0].warehouse_id;
        });
      }
    } catch (err) {
      console.error("Failed to load opening stock status:", err);
    } finally {
      setLoading(false);
    }
  }

  async function loadWarehouseSheet(whId) {
    setExcelSummary(null);
    setSheetLoading(true);
    try {
      const data = await apiRequest(`/opening-stock/${whId}`);
      setWhMeta(data.warehouse);
      setOpeningDate(data.warehouse?.opening_stock_date || getLocalTodayIso());
      setItems(data.items || []);
      setAuditLogs(data.audit_logs || []);
    } catch (err) {
      console.error("Failed to load warehouse opening stock:", err);
    } finally {
      setSheetLoading(false);
    }
  }

  function updateRowField(productId, field, rawVal) {
    if (whMeta?.opening_stock_locked) return;
    setItems((prev) =>
      prev.map((row) => {
        if (row.product_id !== productId) return row;
        const next = { ...row };
        if (field === "remarks" || field === "expiry_date" || field === "batch_number") {
          next[field] = rawVal;
          return next;
        }
        const numVal = Math.max(0, parseInt(rawVal, 10) || 0);
        next.carton_qty = 0;
        next.loose_qty = 0;
        next.display_qty = 0;
        next.total_units = numVal;
        return next;
      })
    );
  }

  function addSplitLot(productId) {
    if (whMeta?.opening_stock_locked) return;
    setItems((prev) =>
      prev.map((row) => {
        if (row.product_id !== productId) return row;
        const existingLots = Array.isArray(row.lots) && row.lots.length > 0
          ? [...row.lots]
          : [
              {
                batch_number: row.batch_number || "",
                expiry_date: row.expiry_date || "",
                total_units: row.total_units || 0
              }
            ];
        existingLots.push({ batch_number: "", expiry_date: "", total_units: 0 });
        return { ...row, lots: existingLots };
      })
    );
  }

  function updateSplitLot(productId, lotIdx, field, rawVal) {
    if (whMeta?.opening_stock_locked) return;
    setItems((prev) =>
      prev.map((row) => {
        if (row.product_id !== productId) return row;
        const nextLots = (row.lots || []).map((lt, idx) => {
          if (idx !== lotIdx) return lt;
          if (field === "total_units") {
            return { ...lt, total_units: Math.max(0, parseInt(rawVal, 10) || 0) };
          }
          return { ...lt, [field]: rawVal };
        });
        const total = nextLots.reduce((acc, lt) => acc + (parseInt(lt.total_units, 10) || 0), 0);
        const dates = nextLots.map((lt) => lt.expiry_date).filter(Boolean).sort();
        return {
          ...row,
          lots: nextLots,
          total_units: total,
          expiry_date: dates[0] || "",
          batch_number: nextLots[0]?.batch_number || ""
        };
      })
    );
  }

  function removeSplitLot(productId, lotIdx) {
    if (whMeta?.opening_stock_locked) return;
    setItems((prev) =>
      prev.map((row) => {
        if (row.product_id !== productId) return row;
        const remaining = (row.lots || []).filter((_, idx) => idx !== lotIdx);
        if (remaining.length <= 1) {
          const single = remaining[0] || { batch_number: "", expiry_date: "", total_units: 0 };
          return {
            ...row,
            lots: [],
            batch_number: single.batch_number || "",
            expiry_date: single.expiry_date || "",
            total_units: parseInt(single.total_units, 10) || 0
          };
        }
        const total = remaining.reduce((acc, lt) => acc + (parseInt(lt.total_units, 10) || 0), 0);
        const dates = remaining.map((lt) => lt.expiry_date).filter(Boolean).sort();
        return {
          ...row,
          lots: remaining,
          total_units: total,
          expiry_date: dates[0] || ""
        };
      })
    );
  }

  function handleDownloadTemplate() {
    if (!whMeta) return;
    const filename = isPt
      ? `Modelo_Estoque_Inicial_${whMeta.warehouse_code}.xlsx`
      : `Opening_Stock_Template_${whMeta.warehouse_code}.xlsx`;
    const headers = isPt
      ? ["SKU", "Nome do Produto", "Total Unidades Abertura", "Data de Validade", "Lote / Batch", "Observações"]
      : ["SKU", "Product Name", "Total Opening Units", "Expiry Date", "Batch #", "Remarks"];
    const rows = [];
    items.forEach((it) => {
      if (Array.isArray(it.lots) && it.lots.length > 0) {
        it.lots.forEach((lt) => {
          rows.push([
            it.sku,
            it.product_name,
            lt.total_units || 0,
            lt.expiry_date || "",
            lt.batch_number || "",
            it.remarks || ""
          ]);
        });
      } else {
        rows.push([
          it.sku,
          it.product_name,
          it.total_units || 0,
          it.expiry_date || "",
          it.batch_number || "",
          it.remarks || ""
        ]);
      }
    });
    exportToXlsx(filename, headers, rows, whMeta.warehouse_code);
  }

  async function handleExcelUpload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !selectedWhId || whMeta?.opening_stock_locked) return;

    setUploading(true);
    setExcelSummary(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const token = localStorage.getItem("allisons_token");
      const res = await fetch(`${API_BASE_URL}/opening-stock/${selectedWhId}/preview-excel`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "Failed to parse Excel file.");
      }

      const byProd = new Map();
      (data.rows || []).forEach((r) => {
        if (!r.matched_product_id) return;
        const entryList = byProd.get(r.matched_product_id) || [];
        entryList.push({
          total_units: r.total_units || 0,
          batch_number: r.batch_number || "",
          expiry_date: r.expiry_date || "",
          remarks: r.remarks || ""
        });
        byProd.set(r.matched_product_id, entryList);
      });

      setItems((prev) =>
        prev.map((row) => {
          const matchedEntries = byProd.get(row.product_id);
          if (!matchedEntries || matchedEntries.length === 0) return row;
          const tot = matchedEntries.reduce((acc, m) => acc + (m.total_units || 0), 0);
          const dates = matchedEntries.map((m) => m.expiry_date).filter(Boolean).sort();
          const joinedRemarks = matchedEntries.map((m) => m.remarks).filter(Boolean).join("; ");
          return {
            ...row,
            carton_qty: 0,
            loose_qty: 0,
            display_qty: 0,
            total_units: tot,
            batch_number: matchedEntries[0]?.batch_number || "",
            expiry_date: dates[0] || "",
            lots: matchedEntries.length > 1 ? matchedEntries : [],
            remarks: joinedRemarks || row.remarks
          };
        })
      );

      setExcelSummary({
        filename: data.filename,
        matched: data.matched_rows,
        unmatched: data.unmatched_rows
      });
    } catch (err) {
      alert((isPt ? "Erro ao carregar Excel: " : "Excel upload error: ") + err.message);
    } finally {
      setUploading(false);
    }
  }

  async function handleSave(finalizeAndLock = false) {
    if (!selectedWhId || whMeta?.opening_stock_locked) return;
    if (!openingDate) {
      alert(isPt ? "Selecione uma data base de abertura válida." : "Please select a valid Baseline Opening Date.");
      return;
    }

    if (finalizeAndLock) {
      const msg = isPt
        ? `Confirmar e BLOQUEAR o Estoque Inicial para ${whMeta?.warehouse_name} (${openingDate})?\n\nEsta ação aplica os saldos ao Resumo Diário e Inventário Mensal e bloqueia novas edições.`
        : `Commit and LOCK Initial Opening Stock for ${whMeta?.warehouse_name} (${openingDate})?\n\nBaselines will propagate to Daily Approx Summary and Monthly Inventory and lock against further edits.`;
      if (!confirm(msg)) return;
    }

    setSaving(true);
    try {
      const payload = {
        opening_date: openingDate,
        finalize_and_lock: finalizeAndLock,
        amendment_reason: whMeta?.last_unlock_reason || null,
        items: items.map((it) => ({
          product_id: it.product_id,
          carton_qty: 0,
          loose_qty: 0,
          display_qty: 0,
          total_units: it.total_units || 0,
          batch_number: it.batch_number || null,
          expiry_date: it.expiry_date || null,
          lots: (it.lots || []).map((lt) => ({
            batch_number: lt.batch_number || null,
            expiry_date: lt.expiry_date || null,
            total_units: lt.total_units || 0
          })),
          remarks: it.remarks || ""
        }))
      };
      const res = await apiRequest(`/opening-stock/${selectedWhId}/save`, "POST", payload);
      alert(res.message || "Saved!");
      await Promise.all([loadStatus(), loadWarehouseSheet(selectedWhId)]);
    } catch (err) {
      alert((isPt ? "Erro ao guardar: " : "Save error: ") + err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleUnlockConfirm(e) {
    e.preventDefault();
    const cleanReason = unlockReason.trim();
    if (cleanReason.length < 5) {
      alert(isPt ? "Introduza um motivo válido (mínimo 5 caracteres)." : "Please enter a valid audit reason (minimum 5 characters).");
      return;
    }
    setUnlocking(true);
    try {
      const res = await apiRequest(`/opening-stock/${selectedWhId}/unlock`, "POST", { reason: cleanReason });
      setUnlockModal(false);
      setUnlockReason("");
      alert(res.message || "Unlocked.");
      await Promise.all([loadStatus(), loadWarehouseSheet(selectedWhId)]);
    } catch (err) {
      alert((isPt ? "Erro ao desbloquear: " : "Unlock error: ") + err.message);
    } finally {
      setUnlocking(false);
    }
  }

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q)
    );
  }, [items, search]);

  const totalEnteredUnits = useMemo(
    () => items.reduce((s, r) => s + (parseInt(r.total_units, 10) || 0), 0),
    [items]
  );
  const nonZeroSkus = useMemo(
    () => items.filter((r) => (parseInt(r.total_units, 10) || 0) > 0).length,
    [items]
  );

  if (!isSuperAdmin) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="bento-card p-6 text-center space-y-2 border-rose-200 bg-rose-50/50">
          <Lock className="w-8 h-8 text-rose-600 mx-auto" />
          <h2 className="text-sm font-black text-slate-900">
            {t("openingStock.restrictedTitle", "Super Admin Access Required")}
          </h2>
          <p className="text-xs text-slate-600">
            {t("openingStock.restrictedDesc", "Only Super Admin can configure or inspect one-time warehouse opening stock.")}
          </p>
        </div>
      </div>
    );
  }

  const isLocked = Boolean(whMeta?.opening_stock_locked);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Database className="w-5 h-5 text-indigo-600" />
              <span>{t("openingStock.title", "Initial Opening Stock (One-Time Setup)")}</span>
            </h1>
            {statusData?.all_warehouses_locked && (
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase">
                {t("openingStock.allLockedBadge", "All Warehouses Initialized ✓")}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              "openingStock.subtitle",
              "One-time baseline stock initialization per warehouse for Go-Live / UAT. Auto-locks once committed."
            )}
          </p>
        </div>
      </div>

      {/* Per-Warehouse Cards */}
      {loading ? (
        <div className="bento-card p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
          <span>{t("common.loading", "Loading...")}</span>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(statusData?.warehouses || []).map((w) => {
            const selected = w.warehouse_id === selectedWhId;
            return (
              <button
                key={w.warehouse_id}
                type="button"
                onClick={() => setSelectedWhId(w.warehouse_id)}
                className={`rounded-2xl p-4 text-left transition-all cursor-pointer space-y-2.5 ${
                  selected
                    ? "bg-indigo-50/90 border-2 border-indigo-600 shadow-md ring-2 ring-indigo-600/15"
                    : "bg-white border border-slate-200 hover:border-indigo-300 hover:bg-slate-50/70 shadow-xs"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                    <span
                      className={`p-1.5 rounded-lg transition-colors ${
                        selected ? "bg-indigo-600 text-white" : "bg-slate-100 text-indigo-600"
                      }`}
                    >
                      <Building2 className="w-4 h-4" />
                    </span>
                    <span>{w.warehouse_name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selected && (
                      <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase">
                        {t("openingStock.selectedBadge", "Selected")}
                      </span>
                    )}
                    {w.opening_stock_amended && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black uppercase">
                        {t("openingStock.amendedBadge", "Amended")}
                      </span>
                    )}
                    {w.opening_stock_locked ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" />
                        {t("openingStock.lockedStatus", "Locked")}
                      </span>
                    ) : w.entered_products_count > 0 ? (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black uppercase">
                        {t("openingStock.draftStatus", "Draft")}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-black uppercase">
                        {t("openingStock.pendingStatus", "Pending")}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono">
                  <span>
                    {w.entered_products_count} / {w.total_active_products} {t("common.skus", "SKUs")}
                  </span>
                  <span className="font-bold text-slate-900">
                    {(w.total_opening_units || 0).toLocaleString()} {t("common.units", "units")}
                  </span>
                </div>
                {w.opening_stock_locked && w.opening_stock_date && (
                  <div className="text-[10px] text-emerald-700 font-semibold">
                    {t("openingStock.effectiveDate", "Baseline Date:")} {w.opening_stock_date}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Warehouse Opening Stock Grid */}
      {whMeta && (
        <div className="bento-card overflow-hidden">
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-black tracking-wide">
              <Building2 className="w-4 h-4 text-indigo-300" />
              <span>{whMeta.warehouse_name}</span>
              <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-[10px] text-indigo-200">
                {whMeta.warehouse_code}
              </span>
            </div>
            {sheetLoading && (
              <span className="flex items-center gap-1.5 text-[11px] text-indigo-200">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                {t("common.loading", "Loading...")}
              </span>
            )}
          </div>
          {isLocked ? (
            <div className="p-4 bg-emerald-50/80 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-900">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {t(
                    "openingStock.lockedBanner",
                    "Opening stock for this warehouse is permanently locked and read-only."
                  )}{" "}
                  — <strong>{whMeta.warehouse_name}</strong> ({whMeta.opening_stock_date})
                  {whMeta.opening_stock_amended && (
                    <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black uppercase">
                      {t("openingStock.amendedBadge", "Amended")} ×{whMeta.opening_stock_edit_count || 1}
                    </span>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-[11px] font-mono text-emerald-700">
                  {whMeta.locked_by_name ? `${t("openingStock.lockedBy", "By")}: ${whMeta.locked_by_name}` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setUnlockReason("");
                    setUnlockModal(true);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Unlock className="w-3.5 h-3.5 text-amber-700" />
                  <span>{t("openingStock.unlockBtn", "Unlock to Edit")}</span>
                </button>
              </div>
            </div>
          ) : whMeta?.last_unlock_reason ? (
            <div className="p-4 bg-amber-50/90 border-b border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-bold">
                <Unlock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  {t(
                    "openingStock.unlockedNotice",
                    "Unlocked for amendment — Live ledgers remain on the previous baseline until you click Commit & Lock."
                  )}
                </span>
              </div>
              <span className="text-[11px] font-mono text-amber-800">
                {whMeta.last_unlocked_by_name}: &ldquo;{whMeta.last_unlock_reason}&rdquo;
              </span>
            </div>
          ) : (
            <div className="p-4 bg-amber-50/60 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {t(
                  "openingStock.oneTimeNotice",
                  "One-time baseline setup: enter Direct Total Opening Units per SKU or upload via Excel. Once committed & locked, edits are disabled until explicitly unlocked with an audit reason."
                )}
              </span>
            </div>
          )}

          {/* Controls Bar */}
          <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div
                onClick={() => {
                  if (!isLocked) dateInputRef.current?.showPicker?.();
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border ${
                  isLocked
                    ? "bg-slate-100 border-slate-200 cursor-not-allowed opacity-80"
                    : "bg-slate-50 border-slate-200 hover:border-indigo-400 cursor-pointer"
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span className="font-bold text-slate-600 select-none">
                  {t("openingStock.baselineDate", "Opening Date:")}
                </span>
                <input
                  ref={dateInputRef}
                  type="date"
                  disabled={isLocked}
                  value={openingDate}
                  onChange={(e) => {
                    if (e.target.value) setOpeningDate(e.target.value);
                  }}
                  className="font-mono font-bold text-slate-900 bg-transparent focus:outline-none cursor-pointer disabled:cursor-not-allowed"
                />
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder={t("openingStock.searchPlaceholder", "Search SKU or medicine...")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl bg-white text-xs w-60 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>{t("openingStock.downloadTemplate", "Download Template")}</span>
              </button>

              {!isLocked && (
                <>
                  <label className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? t("common.loading", "Uploading...") : t("openingStock.uploadExcel", "Upload Excel")}</span>
                    <input type="file" accept=".xls,.xlsx" className="hidden" onChange={handleExcelUpload} disabled={uploading} />
                  </label>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave(false)}
                    className="px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{t("openingStock.saveDraftBtn", "Save Draft")}</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSave(true)}
                    className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{t("openingStock.commitLockBtn", "Commit & Lock Opening Stock")}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {excelSummary && (
            <div className="px-4 py-2.5 bg-indigo-50 border-b border-indigo-100 text-xs text-indigo-900 flex items-center justify-between">
              <span>
                <strong>{excelSummary.filename}:</strong> {excelSummary.matched} {t("openingStock.matchedRows", "matched")},{" "}
                {excelSummary.unmatched} {t("openingStock.unmatchedRows", "unmatched")}
              </span>
              <span className="font-semibold text-[11px]">
                {t("openingStock.reviewBeforeLock", "Review figures below, then click Save Draft or Commit & Lock.")}
              </span>
            </div>
          )}

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-2.5 px-4">{t("products.cols.productCode", "SKU")}</th>
                  <th className="py-2.5 px-4 min-w-[220px]">{t("products.cols.productName", "Product Name")}</th>
                  <th className="py-2.5 px-4 text-right bg-indigo-50/70 text-indigo-950 font-black w-40">
                    {t("openingStock.totalOpeningUnits", "Total Opening Units")}
                  </th>
                  <th className="py-2.5 px-4 min-w-[290px]">
                    {t("openingStock.expiryCol", "Expiry Date & Batch (FEFO)")}
                  </th>
                  <th className="py-2.5 px-4 min-w-[180px]">{t("common.remarks", "Remarks")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((row) => {
                  const hasSplitLots = Array.isArray(row.lots) && row.lots.length > 0;
                  return (
                  <tr key={row.product_id} className="hover:bg-slate-50/60 align-top">
                    <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">{row.sku}</td>
                    <td className="py-2.5 px-4 font-bold text-slate-900">{row.product_name}</td>
                    <td className="py-2 px-4 text-right bg-indigo-50/30">
                      <input
                        type="number"
                        min="0"
                        disabled={isLocked || hasSplitLots}
                        value={row.total_units}
                        onChange={(e) => updateRowField(row.product_id, "total_units", e.target.value)}
                        title={hasSplitLots ? (isPt ? "Calculado automaticamente pelos lotes abaixo" : "Auto-summed from split expiry lots") : undefined}
                        className="w-32 px-3 py-1.5 border border-indigo-200 rounded-lg text-right font-mono font-black text-indigo-800 bg-white disabled:bg-slate-100 disabled:text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      />
                    </td>
                    <td className="py-2 px-4">
                      {!hasSplitLots ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="date"
                            disabled={isLocked}
                            value={row.expiry_date || ""}
                            onChange={(e) => updateRowField(row.product_id, "expiry_date", e.target.value)}
                            className="px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-mono bg-white disabled:bg-slate-100"
                          />
                          <input
                            type="text"
                            disabled={isLocked}
                            placeholder={isPt ? "Lote" : "Batch"}
                            value={row.batch_number || ""}
                            onChange={(e) => updateRowField(row.product_id, "batch_number", e.target.value)}
                            className="w-24 px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-mono bg-white disabled:bg-slate-100"
                          />
                          {!isLocked && (
                            <button
                              type="button"
                              onClick={() => addSplitLot(row.product_id)}
                              title={t("openingStock.splitExpiryBtn", "Split across multiple expiry dates")}
                              className="px-2 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold flex items-center gap-0.5 shrink-0 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{t("openingStock.splitShort", "Split")}</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {row.lots.map((lt, idx) => (
                            <div key={idx} className="flex items-center gap-1.5">
                              <input
                                type="date"
                                disabled={isLocked}
                                value={lt.expiry_date || ""}
                                onChange={(e) => updateSplitLot(row.product_id, idx, "expiry_date", e.target.value)}
                                className="px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-mono bg-white disabled:bg-slate-100"
                              />
                              <input
                                type="text"
                                disabled={isLocked}
                                placeholder={isPt ? "Lote" : "Batch"}
                                value={lt.batch_number || ""}
                                onChange={(e) => updateSplitLot(row.product_id, idx, "batch_number", e.target.value)}
                                className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-[11px] font-mono bg-white disabled:bg-slate-100"
                              />
                              <input
                                type="number"
                                min="0"
                                disabled={isLocked}
                                placeholder="Units"
                                value={lt.total_units}
                                onChange={(e) => updateSplitLot(row.product_id, idx, "total_units", e.target.value)}
                                className="w-20 px-2 py-1 border border-indigo-200 rounded-lg text-[11px] font-mono font-bold text-right bg-white disabled:bg-slate-100"
                              />
                              {!isLocked && (
                                <button
                                  type="button"
                                  onClick={() => removeSplitLot(row.product_id, idx)}
                                  className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                          {!isLocked && (
                            <button
                              type="button"
                              onClick={() => addSplitLot(row.product_id)}
                              className="text-[10px] font-bold text-indigo-700 hover:underline flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{t("openingStock.addAnotherExpiry", "Add another expiry lot")}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="text"
                        disabled={isLocked}
                        placeholder={isLocked ? "—" : t("common.remarks", "Remarks")}
                        value={row.remarks}
                        onChange={(e) => updateRowField(row.product_id, "remarks", e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white disabled:bg-slate-100"
                      />
                    </td>
                  </tr>
                );
                })}
              </tbody>
            </table>
          </div>

          {/* Summary Footer */}
          <div className="p-3.5 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-800">
            <div className="flex items-center gap-4">
              <span>
                {t("openingStock.populatedSkus", "SKUs with Stock > 0:")}{" "}
                <span className="font-mono text-indigo-700">
                  {nonZeroSkus} / {items.length}
                </span>
              </span>
              {auditLogs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAuditTrail((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 text-[11px] font-bold cursor-pointer"
                >
                  <History className="w-3.5 h-3.5 text-indigo-600" />
                  <span>
                    {t("openingStock.auditTrailTitle", "Opening Stock Governance & Audit Trail")} ({auditLogs.length})
                  </span>
                </button>
              )}
            </div>
            <span>
              {t("openingStock.totalBaselineUnits", "Total Warehouse Opening Units:")}{" "}
              <span className="font-mono text-emerald-700 text-sm">{totalEnteredUnits.toLocaleString()}</span>
            </span>
          </div>

          {showAuditTrail && auditLogs.length > 0 && (
            <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
              <div className="text-xs font-black text-slate-800 flex items-center gap-2">
                <History className="w-4 h-4 text-indigo-600" />
                <span>{t("openingStock.auditTrailTitle", "Opening Stock Governance & Audit Trail")}</span>
              </div>
              <div className="space-y-2">
                {auditLogs.map((lg) => (
                  <div key={lg.id} className="p-3 rounded-xl bg-white border border-slate-200 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase border ${
                            lg.action === "UNLOCK"
                              ? "bg-amber-50 text-amber-800 border-amber-200"
                              : lg.action === "RECOMMIT_LOCK"
                              ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                              : "bg-emerald-50 text-emerald-800 border-emerald-200"
                          }`}
                        >
                          {lg.action}
                        </span>
                        <span className="font-bold text-slate-900">{lg.actor_name}</span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">{lg.performed_at}</span>
                    </div>
                    {lg.reason && (
                      <div className="text-slate-700">
                        <span className="font-semibold text-slate-500">{t("common.reason", "Reason")}: </span>
                        {lg.reason}
                      </div>
                    )}
                    {lg.diff && (lg.diff.date_changed || (lg.diff.changed_items || []).length > 0) && (
                      <div className="pt-1 border-t border-slate-100 text-[11px] font-mono space-y-1">
                        {lg.diff.date_changed && (
                          <div className="text-indigo-700 font-bold">
                            {t("openingStock.dateChangedLabel", "Baseline Date Changed")}: {lg.diff.previous_date} &rarr;{" "}
                            {lg.diff.new_date}
                          </div>
                        )}
                        {(lg.diff.changed_items || []).map((ci) => (
                          <div key={ci.sku} className="text-slate-700 flex flex-wrap items-center gap-2">
                            <span>
                              <span className="font-bold">{ci.sku}</span> ({ci.product_name}): {ci.old_units} &rarr;{" "}
                              <span className="font-bold">{ci.new_units}</span>{" "}
                              <span className={ci.delta >= 0 ? "text-emerald-700" : "text-rose-700"}>
                                ({ci.delta >= 0 ? `+${ci.delta}` : ci.delta})
                              </span>
                            </span>
                            {ci.expiry_changed && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px]">
                                Expiry: {ci.old_expiry || "—"} &rarr; {ci.new_expiry || "—"}
                                {ci.new_lots?.length > 1 ? ` (${ci.new_lots.length} lots)` : ""}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Super Admin Governed Unlock Modal */}
      {unlockModal && (
        <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <form onSubmit={handleUnlockConfirm} className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Unlock className="w-4 h-4 text-amber-600" />
                <span>{t("openingStock.unlockModalTitle", "Unlock Opening Stock for Amendment")}</span>
              </h3>
              <button
                type="button"
                onClick={() => setUnlockModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-600 space-y-2">
              <p>
                <strong>{whMeta?.warehouse_name}</strong> ({whMeta?.opening_stock_date})
              </p>
              <p>
                {t(
                  "openingStock.unlockModalDesc",
                  "Provide a mandatory audit reason to unlock this warehouse's opening stock and baseline date. Live Daily/Monthly ledgers keep the previous baseline until you click Commit & Lock again."
                )}
              </p>
            </div>

            {whMeta?.has_finalized_history && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>
                  {t(
                    "openingStock.unlockHistoryWarning",
                    "Warning: This warehouse already has finalized audit history ({daily} daily sessions, {monthly} monthly cycles). Re-locking will automatically re-sync open records and log a full forensic diff."
                  )
                    .replace("{daily}", whMeta.finalized_daily_count || 0)
                    .replace("{monthly}", whMeta.completed_monthly_count || 0)}
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                {t("openingStock.unlockReasonLabel", "Mandatory Audit Reason")} *
              </label>
              <textarea
                rows={3}
                required
                value={unlockReason}
                onChange={(e) => setUnlockReason(e.target.value)}
                placeholder={t(
                  "openingStock.unlockReasonPlaceholder",
                  "e.g., Typo in Paracetamol count or wrong baseline date selected..."
                )}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setUnlockModal(false)}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={unlocking || unlockReason.trim().length < 5}
                className="px-4 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
              >
                {unlocking ? t("common.loading", "Unlocking...") : t("openingStock.confirmUnlockBtn", "Confirm Unlock")}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
