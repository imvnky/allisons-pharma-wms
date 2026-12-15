import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
import FefoExpiryBadges, { formatShortDate } from "../components/FefoExpiryBadges";
import {
  ClipboardCheck,
  Play,
  Square,
  FileSpreadsheet,
  RefreshCw,
  Building2,
  CheckCircle2,
  Lock,
  Calendar,
  AlertTriangle,
  History
} from "lucide-react";

function getMonthBounds(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) {
    const now = new Date();
    ym = now.toISOString().slice(0, 7);
  }
  const [y, m] = ym.split("-").map(Number);
  const lastDay = String(new Date(y, m, 0).getDate()).padStart(2, "0");
  return {
    start: `${y}-${String(m).padStart(2, "0")}-01`,
    end: `${y}-${String(m).padStart(2, "0")}-${lastDay}`,
  };
}

export default function MonthlyInventoryPage() {
  const { user } = useAuth();
  const { language } = useLanguage();
  const isPt = language === "pt";
  const canManageCycles = ["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code);
  const canUploadSales = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code);

  const initialMonth = new Date().toISOString().slice(0, 7);
  const initialBounds = getMonthBounds(initialMonth);

  const [cycleStatus, setCycleStatus] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [periodStartDate, setPeriodStartDate] = useState(initialBounds.start);
  const [periodEndDate, setPeriodEndDate] = useState(initialBounds.end);
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [selectedCycleId, setSelectedCycleId] = useState(null);
  const [sheetData, setSheetData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [search, setSearch] = useState("");

  useEffect(() => {
    loadStatus();
  }, []);

  useEffect(() => {
    if (selectedCycleId) {
      loadCycleSheet(selectedCycleId);
    } else {
      setSheetData(null);
    }
  }, [selectedCycleId]);

  function handleMonthChange(ym) {
    setSelectedMonth(ym);
    const bounds = getMonthBounds(ym);
    setPeriodStartDate(bounds.start);
    setPeriodEndDate(bounds.end);
  }

  async function loadStatus(fromDate = historyFrom, toDate = historyTo, preserveSelection = false) {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (fromDate) qs.set("start_date", fromDate);
      if (toDate) qs.set("end_date", toDate);
      const url = `/inventory-cycles/status${qs.toString() ? `?${qs.toString()}` : ""}`;
      const data = await apiRequest(url);
      setCycleStatus(data);

      // Auto-select first active cycle, or first historical cycle on initial load
      if (!preserveSelection || !selectedCycleId) {
        const firstActive = data?.warehouses?.find((w) => w.is_active)?.active_cycle;
        if (firstActive) {
          setSelectedCycleId(firstActive.id);
        } else if (data?.history?.length > 0 && !selectedCycleId) {
          setSelectedCycleId(data.history[0].id);
        }
      }
    } catch (err) {
      console.error("Failed to load inventory cycle status:", err);
    } finally {
      setLoading(false);
    }
  }

  async function loadCycleSheet(cycleId) {
    try {
      const data = await apiRequest(`/inventory-cycles/${cycleId}/sheet`);
      setSheetData(data);
    } catch (err) {
      console.error("Failed to load monthly sheet:", err);
    }
  }

  async function handleStartInventory(warehouseId = null) {
    if (periodStartDate && periodEndDate && periodEndDate < periodStartDate) {
      alert(isPt ? "A data final deve ser posterior à data inicial." : "Period end date cannot be earlier than start date.");
      return;
    }
    const scopeLabel = warehouseId ? "this warehouse" : "ALL warehouses";
    const rangeLabel = periodStartDate && periodEndDate ? ` (${periodStartDate} -> ${periodEndDate})` : "";
    if (!confirm(`Start Monthly Physical Inventory for ${scopeLabel} (${selectedMonth})${rangeLabel}?\n\nThis will unlock Floor Counting for warehouse staff.`)) {
      return;
    }
    setToggling(true);
    try {
      const res = await apiRequest("/inventory-cycles/start", "POST", {
        warehouse_id: warehouseId,
        cycle_month: selectedMonth,
        period_start_date: periodStartDate || null,
        period_end_date: periodEndDate || null,
      });
      alert(res.message || "Monthly Physical Inventory started!");
      await loadStatus();
    } catch (err) {
      alert("Failed to start inventory: " + err.message);
    } finally {
      setToggling(false);
    }
  }

  async function handleStopInventory(warehouseId = null, stopAll = false) {
    const scopeLabel = stopAll ? "ALL active warehouses" : "this warehouse";
    if (
      !confirm(
        `Stop & Finalize Monthly Physical Inventory for ${scopeLabel}?\n\nThis will lock Floor Counting and reset the Daily Approx Stock Summary baseline to the verified Physical Stock.`
      )
    ) {
      return;
    }
    setToggling(true);
    try {
      const res = await apiRequest("/inventory-cycles/stop", "POST", {
        warehouse_id: warehouseId,
        stop_all: stopAll,
      });
      alert(res.message || "Monthly Physical Inventory stopped & finalized!");
      await loadStatus();
      if (selectedCycleId) loadCycleSheet(selectedCycleId);
    } catch (err) {
      alert("Failed to stop inventory: " + err.message);
    } finally {
      setToggling(false);
    }
  }

  const filteredItems = (sheetData?.items || []).filter((it) => {
    if (!search) return true;
    const t = search.toLowerCase();
    return (
      (it.product_name || "").toLowerCase().includes(t) ||
      (it.sku || "").toLowerCase().includes(t) ||
      (it.category || "").toLowerCase().includes(t)
    );
  });

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-indigo-600" />
              <span>Monthly Physical Inventory</span>
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                cycleStatus?.any_active
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
            >
              {cycleStatus?.any_active ? "CYCLE ACTIVE" : "CYCLE CLOSED"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Once-a-month physical warehouse audit controlled by Super Admin / HQ Admin toggle, with Monthly Sales Excel reconciliation.
          </p>
        </div>

        {canManageCycles && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 shadow-2xs">
              <Calendar className="w-3.5 h-3.5 text-indigo-600" />
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => handleMonthChange(e.target.value)}
                className="text-xs font-bold text-slate-800 focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-2xs text-[11px]">
              <span className="font-bold text-slate-500">{isPt ? "Período:" : "Period:"}</span>
              <input
                type="date"
                value={periodStartDate}
                onChange={(e) => setPeriodStartDate(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none bg-transparent"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={periodEndDate}
                onChange={(e) => setPeriodEndDate(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none bg-transparent"
              />
            </div>
            <button
              disabled={toggling}
              onClick={() => handleStartInventory(null)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Start All Warehouses</span>
            </button>
            {cycleStatus?.any_active && (
              <button
                disabled={toggling}
                onClick={() => handleStopInventory(null, true)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop All Warehouses</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Per-Warehouse Toggle Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {loading ? (
          <div className="col-span-3 bento-card p-6 text-center text-xs text-slate-400">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-600" />
            Loading warehouse inventory cycles...
          </div>
        ) : (
          cycleStatus?.warehouses?.map((wh) => (
            <div
              key={wh.warehouse_id}
              className={`bento-card p-4 space-y-3 border-l-4 ${
                wh.is_active ? "border-l-emerald-500" : "border-l-slate-300"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{wh.warehouse_name}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                    {wh.is_active ? wh.active_cycle?.cycle_code : wh.last_completed ? `Last: ${wh.last_completed.cycle_code}` : "No cycles yet"}
                  </div>
                  {(wh.active_cycle?.period_start_date || wh.last_completed?.period_start_date) && (
                    <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                      {formatShortDate((wh.active_cycle || wh.last_completed).period_start_date)} → {formatShortDate((wh.active_cycle || wh.last_completed).period_end_date)}
                    </div>
                  )}
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    wh.is_active
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  {wh.is_active ? "OPEN" : "CLOSED"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                {wh.is_active ? (
                  <>
                    <button
                      onClick={() => setSelectedCycleId(wh.active_cycle.id)}
                      className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                    >
                      View Active Sheet →
                    </button>
                    {canManageCycles && (
                      <button
                        disabled={toggling}
                        onClick={() => handleStopInventory(wh.warehouse_id, false)}
                        className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        <span>Stop Inventory</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <span className="text-[11px] text-slate-400 flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      Floor counting locked
                    </span>
                    {canManageCycles && (
                      <button
                        disabled={toggling}
                        onClick={() => handleStartInventory(wh.warehouse_id)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        <span>Start Inventory</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Active / Selected Monthly Sheet */}
      {sheetData && (
        <div className="space-y-4">
          <div className="bento-card p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-black text-slate-900">
                  {sheetData.cycle.warehouse_name} — {sheetData.cycle.cycle_code}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    sheetData.cycle.status === "ACTIVE"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  {sheetData.cycle.status}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isPt ? "Mês:" : "Month:"} <strong>{sheetData.cycle.cycle_month}</strong>
                {sheetData.cycle.period_start_date && sheetData.cycle.period_end_date && (
                  <>
                    {" "}• {isPt ? "Período:" : "Audit Window:"}{" "}
                    <strong className="font-mono">
                      {formatShortDate(sheetData.cycle.period_start_date)} → {formatShortDate(sheetData.cycle.period_end_date)}
                    </strong>
                  </>
                )}{" "}
                • {isPt ? "Excel Vendas Mensais:" : "Monthly Sales Excel:"}{" "}
                {sheetData.cycle.monthly_sales_uploaded ? (
                  <span className="text-emerald-700 font-bold">{sheetData.cycle.monthly_sales_filename}</span>
                ) : (
                  <span className="text-amber-700 font-semibold">Not uploaded yet</span>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <input
                type="text"
                placeholder="Search SKU or product..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="px-3 py-1.5 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white w-full sm:w-56"
              />
              {canUploadSales && sheetData.cycle.status === "ACTIVE" && (
                <button
                  onClick={() => setShowSalesModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Upload Monthly Sales Excel</span>
                </button>
              )}
            </div>
          </div>

          <div className="bento-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-3">Product</th>
                    <th className="py-3 px-3">{isPt ? "Validade (FEFO)" : "Expiry (FEFO)"}</th>
                    <th className="py-3 px-3 text-right">Opening</th>
                    <th className="py-3 px-3 text-right">Month In</th>
                    <th className="py-3 px-3 text-right">Month Out</th>
                    <th className="py-3 px-3 text-right">Monthly Sales</th>
                    <th className="py-3 px-3 text-right">Book Stock</th>
                    <th className="py-3 px-3 text-center">Cartons</th>
                    <th className="py-3 px-3 text-center">Loose</th>
                    <th className="py-3 px-3 text-center">Display</th>
                    <th className="py-3 px-3 text-right">Physical</th>
                    <th className="py-3 px-3 text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => (
                    <tr key={it.item_id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900">{it.product_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {it.sku} • {it.units_per_carton}/ctn
                        </div>
                      </td>
                      <td className="py-2.5 px-3 min-w-[165px]">
                        <FefoExpiryBadges lots={it.expiry_lots} isPt={isPt} showCartons={true} />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{it.opening_stock.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-700">+{it.arrivals_qty.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-700">-{it.transfers_qty.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">{it.sales_qty.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">{it.book_stock.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{it.carton_count}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{it.loose_count}</td>
                      <td className="py-2.5 px-3 text-center font-mono">{it.display_count}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-black text-slate-900">{it.physical_stock.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] border ${
                            it.variance === 0
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : it.variance < 0
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {it.variance > 0 ? `+${it.variance}` : it.variance}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Cycle History Selector */}
      {cycleStatus && (
        <div className="bento-card p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <History className="w-4 h-4 text-indigo-600" />
              <span>{isPt ? "Histórico de Ciclos de Inventário Mensal" : "Monthly Inventory Cycle History"}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-bold text-slate-500">{isPt ? "Filtrar Data:" : "Date Range:"}</span>
              <input
                type="date"
                value={historyFrom}
                onChange={(e) => {
                  setHistoryFrom(e.target.value);
                  loadStatus(e.target.value, historyTo, true);
                }}
                className="px-2 py-1 border border-slate-200 rounded-lg font-mono text-slate-700 bg-white"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={historyTo}
                onChange={(e) => {
                  setHistoryTo(e.target.value);
                  loadStatus(historyFrom, e.target.value, true);
                }}
                className="px-2 py-1 border border-slate-200 rounded-lg font-mono text-slate-700 bg-white"
              />
              {(historyFrom || historyTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setHistoryFrom("");
                    setHistoryTo("");
                    loadStatus("", "", true);
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold cursor-pointer"
                >
                  {isPt ? "Limpar" : "Clear"}
                </button>
              )}
            </div>
          </div>
          {cycleStatus?.history?.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {cycleStatus.history.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedCycleId(c.id)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                    selectedCycleId === c.id
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <span>{c.cycle_code} ({c.status})</span>
                  {c.period_start_date && c.period_end_date && (
                    <span className={`ml-1.5 text-[10px] font-mono ${selectedCycleId === c.id ? "text-indigo-100" : "text-slate-400"}`}>
                      [{formatShortDate(c.period_start_date)}–{formatShortDate(c.period_end_date)}]
                    </span>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-2">
              {isPt ? "Nenhum ciclo encontrado para este intervalo de datas." : "No cycles found for the selected date range."}
            </div>
          )}
        </div>
      )}

      {/* Monthly Sales Excel Upload Modal */}
      {sheetData && (
        <SalesExcelUploadModal
          isOpen={showSalesModal}
          onClose={() => setShowSalesModal(false)}
          mode="MONTHLY"
          warehouseId={sheetData.cycle.warehouse_id}
          warehouseName={sheetData.cycle.warehouse_name}
          cycleId={sheetData.cycle.id}
          cycleCode={sheetData.cycle.cycle_code}
          onSuccess={() => {
            loadStatus();
            loadCycleSheet(sheetData.cycle.id);
          }}
        />
      )}
    </div>
  );
}
