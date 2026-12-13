import React, { useState, useEffect, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest, API_BASE_URL } from "../services/api";
import { exportToXlsx } from "../utils/exportUtils";
import {
  Database,
  Lock,
  CheckCircle2,
  Building2,
  Upload,
  FileSpreadsheet,
  Save,
  Search,
  RefreshCw,
  AlertTriangle,
  Calendar
} from "lucide-react";

export default function OpeningStockSetupPage() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const isPt = language === "pt";
  const isSuperAdmin = user?.role?.code === "SUPER_ADMIN";

  const [statusData, setStatusData] = useState(null);
  const [selectedWhId, setSelectedWhId] = useState(null);
  const [whMeta, setWhMeta] = useState(null);
  const [openingDate, setOpeningDate] = useState(new Date().toISOString().split("T")[0]);
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [excelSummary, setExcelSummary] = useState(null);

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
    try {
      const data = await apiRequest(`/opening-stock/${whId}`);
      setWhMeta(data.warehouse);
      setOpeningDate(data.warehouse?.opening_stock_date || new Date().toISOString().split("T")[0]);
      setItems(data.items || []);
    } catch (err) {
      console.error("Failed to load warehouse opening stock:", err);
    }
  }

  function updateRowField(productId, field, rawVal) {
    if (whMeta?.opening_stock_locked) return;
    setItems((prev) =>
      prev.map((row) => {
        if (row.product_id !== productId) return row;
        const next = { ...row };
        if (field === "remarks") {
          next.remarks = rawVal;
          return next;
        }
        const numVal = Math.max(0, parseInt(rawVal, 10) || 0);
        next[field] = numVal;
        const pack = next.units_per_carton || 1;
        if (field === "carton_qty" || field === "loose_qty" || field === "display_qty") {
          next.total_units = (next.carton_qty * pack) + next.loose_qty + next.display_qty;
        } else if (field === "total_units") {
          // Direct Total Units entry clears carton/loose/display breakdown so server uses direct_total
          next.carton_qty = 0;
          next.loose_qty = 0;
          next.display_qty = 0;
          next.total_units = numVal;
        }
        return next;
      })
    );
  }

  function handleDownloadTemplate() {
    if (!whMeta) return;
    const filename = isPt
      ? `Modelo_Estoque_Inicial_${whMeta.warehouse_code}.xlsx`
      : `Opening_Stock_Template_${whMeta.warehouse_code}.xlsx`;
    const headers = isPt
      ? ["SKU", "Nome do Produto", "Unid./Caixa", "Caixas", "Avulso", "Mostruário", "Total Unidades", "Observações"]
      : ["SKU", "Product Name", "Units/Carton", "Cartons", "Loose Units", "Display Units", "Total Units", "Remarks"];
    const rows = items.map((it) => [
      it.sku,
      it.product_name,
      it.units_per_carton,
      it.carton_qty || 0,
      it.loose_qty || 0,
      it.display_qty || 0,
      it.total_units || 0,
      it.remarks || ""
    ]);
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
        const prev = byProd.get(r.matched_product_id);
        if (!prev) {
          byProd.set(r.matched_product_id, {
            carton_qty: r.carton_qty || 0,
            loose_qty: r.loose_qty || 0,
            display_qty: r.display_qty || 0,
            total_units: r.total_units || 0,
            remarks: r.remarks || ""
          });
        } else {
          const prevHasBreakdown = (prev.carton_qty + prev.loose_qty + prev.display_qty) > 0;
          const curHasBreakdown = ((r.carton_qty || 0) + (r.loose_qty || 0) + (r.display_qty || 0)) > 0;
          const canSumBreakdown = (prevHasBreakdown || prev.total_units === 0) && (curHasBreakdown || (r.total_units || 0) === 0);
          byProd.set(r.matched_product_id, {
            carton_qty: canSumBreakdown ? prev.carton_qty + (r.carton_qty || 0) : 0,
            loose_qty: canSumBreakdown ? prev.loose_qty + (r.loose_qty || 0) : 0,
            display_qty: canSumBreakdown ? prev.display_qty + (r.display_qty || 0) : 0,
            total_units: prev.total_units + (r.total_units || 0),
            remarks: [prev.remarks, r.remarks].filter(Boolean).join("; ")
          });
        }
      });

      setItems((prev) =>
        prev.map((row) => {
          const m = byProd.get(row.product_id);
          if (!m) return row;
          return {
            ...row,
            carton_qty: m.carton_qty || 0,
            loose_qty: m.loose_qty || 0,
            display_qty: m.display_qty || 0,
            total_units: m.total_units || 0,
            remarks: m.remarks || row.remarks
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

    if (finalizeAndLock) {
      const msg = isPt
        ? `Confirmar e BLOQUEAR o Estoque Inicial para ${whMeta?.warehouse_name} (${openingDate})?\n\nEsta ação é única por armazém. Depois de bloqueado, não poderá editar o estoque inicial e os saldos serão aplicados ao Resumo Diário e Inventário Mensal.`
        : `Commit and LOCK Initial Opening Stock for ${whMeta?.warehouse_name} (${openingDate})?\n\nThis is a one-time setup per warehouse. Once locked, edits/uploads are permanently disabled and baselines propagate to Daily Approx Summary and Monthly Inventory.`;
      if (!confirm(msg)) return;
    }

    setSaving(true);
    try {
      const payload = {
        opening_date: openingDate,
        finalize_and_lock: finalizeAndLock,
        items: items.map((it) => ({
          product_id: it.product_id,
          carton_qty: it.carton_qty || 0,
          loose_qty: it.loose_qty || 0,
          display_qty: it.display_qty || 0,
          total_units: it.total_units || 0,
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
                className={`bento-card p-4 text-left transition-all cursor-pointer space-y-2 ${
                  selected ? "ring-2 ring-indigo-600 border-indigo-300" : "hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-sm">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    <span>{w.warehouse_name}</span>
                  </div>
                  {w.opening_stock_locked ? (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase flex items-center gap-1 shrink-0">
                      <Lock className="w-2.5 h-2.5" />
                      {t("openingStock.lockedStatus", "Locked")}
                    </span>
                  ) : w.entered_products_count > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-black uppercase shrink-0">
                      {t("openingStock.draftStatus", "Draft")}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-black uppercase shrink-0">
                      {t("openingStock.pendingStatus", "Pending")}
                    </span>
                  )}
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
          {isLocked ? (
            <div className="p-4 bg-emerald-50/80 border-b border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-emerald-900">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {t(
                    "openingStock.lockedBanner",
                    "Opening stock for this warehouse is permanently locked and read-only."
                  )}{" "}
                  — <strong>{whMeta.warehouse_name}</strong> ({whMeta.opening_stock_date})
                </span>
              </div>
              <span className="text-[11px] font-mono text-emerald-700">
                {whMeta.locked_by_name ? `${t("openingStock.lockedBy", "By")}: ${whMeta.locked_by_name}` : ""}
              </span>
            </div>
          ) : (
            <div className="p-4 bg-amber-50/60 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {t(
                  "openingStock.oneTimeNotice",
                  "One-time setup: Enter Cartons / Loose / Display (auto-calculates Total Units) or direct Total Units, or upload via Excel. Clicking 'Commit & Lock' will permanently finalize this warehouse."
                )}
              </span>
            </div>
          )}

          {/* Controls Bar */}
          <div className="p-4 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                <span className="font-bold text-slate-600">{t("openingStock.baselineDate", "Opening Date:")}</span>
                <input
                  type="date"
                  disabled={isLocked}
                  value={openingDate}
                  onChange={(e) => setOpeningDate(e.target.value)}
                  className="font-mono font-bold text-slate-900 bg-transparent focus:outline-none disabled:cursor-not-allowed"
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
                  <th className="py-2.5 px-3 text-center">{t("products.cols.unitsCarton", "Units/Ctn")}</th>
                  <th className="py-2.5 px-3 text-right">{t("reconciliation.colCartons", "Cartons")}</th>
                  <th className="py-2.5 px-3 text-right">{t("reconciliation.colLoose", "Loose")}</th>
                  <th className="py-2.5 px-3 text-right">{t("reconciliation.colDisplay", "Display")}</th>
                  <th className="py-2.5 px-3 text-right bg-indigo-50/70 text-indigo-950 font-black">
                    {t("openingStock.totalOpeningUnits", "Total Opening Units")}
                  </th>
                  <th className="py-2.5 px-3 min-w-[160px]">{t("common.remarks", "Remarks")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((row) => (
                  <tr key={row.product_id} className="hover:bg-slate-50/60">
                    <td className="py-2 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">{row.sku}</td>
                    <td className="py-2 px-4 font-bold text-slate-900">{row.product_name}</td>
                    <td className="py-2 px-3 text-center font-mono text-slate-600">{row.units_per_carton}</td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min="0"
                        disabled={isLocked}
                        value={row.carton_qty}
                        onChange={(e) => updateRowField(row.product_id, "carton_qty", e.target.value)}
                        className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-right font-mono font-bold bg-white disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min="0"
                        disabled={isLocked}
                        value={row.loose_qty}
                        onChange={(e) => updateRowField(row.product_id, "loose_qty", e.target.value)}
                        className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-right font-mono bg-white disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </td>
                    <td className="py-2 px-3 text-right">
                      <input
                        type="number"
                        min="0"
                        disabled={isLocked}
                        value={row.display_qty}
                        onChange={(e) => updateRowField(row.product_id, "display_qty", e.target.value)}
                        className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-right font-mono bg-white disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </td>
                    <td className="py-2 px-3 text-right bg-indigo-50/30">
                      <input
                        type="number"
                        min="0"
                        disabled={isLocked}
                        value={row.total_units}
                        onChange={(e) => updateRowField(row.product_id, "total_units", e.target.value)}
                        className="w-24 px-2 py-1 border border-indigo-200 rounded-lg text-right font-mono font-black text-indigo-800 bg-white disabled:bg-slate-100 disabled:text-slate-700"
                      />
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        disabled={isLocked}
                        placeholder={isLocked ? "—" : t("common.remarks", "Remarks")}
                        value={row.remarks}
                        onChange={(e) => updateRowField(row.product_id, "remarks", e.target.value)}
                        className="w-full px-2 py-1 border border-slate-200 rounded-lg bg-white disabled:bg-slate-100"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Summary Footer */}
          <div className="p-3.5 bg-slate-100 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-800">
            <span>
              {t("openingStock.populatedSkus", "SKUs with Stock > 0:")}{" "}
              <span className="font-mono text-indigo-700">
                {nonZeroSkus} / {items.length}
              </span>
            </span>
            <span>
              {t("openingStock.totalBaselineUnits", "Total Warehouse Opening Units:")}{" "}
              <span className="font-mono text-emerald-700 text-sm">{totalEnteredUnits.toLocaleString()}</span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
