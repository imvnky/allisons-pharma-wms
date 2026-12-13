import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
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

export default function MonthlyInventoryPage() {
  const { user } = useAuth();
  const canManageCycles = ["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code);
  const canUploadSales = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code);

  const [cycleStatus, setCycleStatus] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState(new Date().toISOString().slice(0, 7));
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

  async function loadStatus() {
    setLoading(true);
    try {
      const data = await apiRequest("/inventory-cycles/status");
      setCycleStatus(data);

      // Auto-select first active cycle, or first historical cycle
      const firstActive = data?.warehouses?.find((w) => w.is_active)?.active_cycle;
      if (firstActive) {
        setSelectedCycleId(firstActive.id);
      } else if (data?.history?.length > 0 && !selectedCycleId) {
        setSelectedCycleId(data.history[0].id);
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
    const scopeLabel = warehouseId ? "this warehouse" : "ALL warehouses";
    if (!confirm(`Start Monthly Physical Inventory for ${scopeLabel} (${selectedMonth})?\n\nThis will unlock Floor Counting for warehouse staff.`)) {
      return;
    }
    setToggling(true);
    try {
      const res = await apiRequest("/inventory-cycles/start", "POST", {
        warehouse_id: warehouseId,
        cycle_month: selectedMonth,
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
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="text-xs font-bold text-slate-800 focus:outline-none"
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
                Month: <strong>{sheetData.cycle.cycle_month}</strong> • Monthly Sales Excel:{" "}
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
      {cycleStatus?.history?.length > 0 && (
        <div className="bento-card p-4 space-y-3">
          <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <History className="w-4 h-4 text-indigo-600" />
            <span>Monthly Inventory Cycle History</span>
          </div>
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
                {c.cycle_code} ({c.status})
              </button>
            ))}
          </div>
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
