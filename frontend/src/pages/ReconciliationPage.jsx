import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
import FefoExpiryBadges from "../components/FefoExpiryBadges";
import {
  FileSpreadsheet,
  Download,
  Calendar,
  Search,
  CheckCircle2,
  Send,
  Info,
  X
} from "lucide-react";

export default function ReconciliationPage() {
  const { user, activeWarehouse } = useAuth();
  const { language, t } = useLanguage();
  const { toast } = useDialog();
  const isPt = language === "pt";
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split("T")[0]);
  const [sheetData, setSheetData] = useState(null);
  const [search, setSearch] = useState("");
  const [finalizeModal, setFinalizeModal] = useState(false);
  const [showSalesUploadModal, setShowSalesUploadModal] = useState(false);
  const [loading, setLoading] = useState(false);

  const isConsolidated = sheetData?.is_consolidated || activeWarehouse?.id === "ALL";

  useEffect(() => {
    loadSheet();
  }, [selectedDate, activeWarehouse?.id]);

  function loadSheet() {
    setLoading(true);
    const whId = activeWarehouse?.id || (["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code) ? "ALL" : 1);
    apiRequest(`/reconciliation/sheet?target_date=${selectedDate}&warehouse_id=${whId}`)
      .then((data) => {
        setSheetData(data);
      })
      .catch((err) => console.log("Load sheet err:", err))
      .finally(() => setLoading(false));
  }

  async function handleFinalize() {
    if (!sheetData?.session?.id) return;
    try {
      await apiRequest(`/reconciliation/finalize?session_id=${sheetData.session.id}`, "POST");
      toast.success("Inventory finalized and submitted to HQ successfully!");
      setFinalizeModal(false);
      loadSheet();
    } catch (err) {
      toast.error("Finalize failed: " + err.message);
    }
  }

  const records = sheetData?.records || [];
  const filteredRecords = records.filter((r) => {
    const q = search.toLowerCase();
    return (
      (r.product_name || "").toLowerCase().includes(q) ||
      (r.sku || "").toLowerCase().includes(q)
    );
  });

  const totalOpening = records.reduce((acc, r) => acc + (r.opening_stock || 0), 0);
  const totalArrivals = records.reduce((acc, r) => acc + (r.arrivals_qty || 0), 0);
  const totalTransfers = records.reduce((acc, r) => acc + (r.transfers_qty || 0), 0);
  const totalSales = records.reduce((acc, r) => acc + (r.sales_qty || 0), 0);
  const totalApprox = records.reduce((acc, r) => acc + (r.required_stock || 0), 0);

  return (
    <div className="p-6 lg:p-8 flex flex-col gap-4 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top Header & Historical Date Picker */}
      <div className="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
              <span>{isPt ? "Resumo Diário Aproximado de Stock" : "Daily Approx Stock Summary"}</span>
            </h1>
            <span
              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                sheetData?.session?.status === "INVENTORY_DONE"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : "bg-indigo-50 text-indigo-800 border-indigo-200"
              }`}
            >
              {sheetData?.session?.status === "INVENTORY_DONE"
                ? t("dashboard.inventoryReconciled", "Inventory Reconciled")
                : t("dashboard.auditInProgress", "Audit In Progress")}
            </span>
            {sheetData?.session?.monthly_reset_cycle && (
              <span
                title={
                  sheetData.session.monthly_reset_date
                    ? `${sheetData.session.monthly_reset_cycle} (${sheetData.session.monthly_reset_date})`
                    : sheetData.session.monthly_reset_cycle
                }
                className="text-[10px] font-bold px-2.5 py-0.5 rounded-full border bg-amber-50 text-amber-800 border-amber-300 inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3 h-3 text-amber-600" />
                <span>
                  {t("reconciliation.resetFromMonthlyBadge", "Reset from Monthly Closing")}:{" "}
                  {sheetData.session.monthly_reset_cycle}
                </span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {activeWarehouse?.code === "ALL"
              ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)")
              : activeWarehouse?.name || "Mulemba"}{" "}
            • {t("reconciliation.approxSubtitle", "7 Core Ledger Columns • Daily Approx Stock Formula & Sales Excel Sync")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Date Picker Pill */}
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 shadow-2xs">
            <Calendar className="w-3.5 h-3.5 text-indigo-600" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs font-bold text-slate-800 focus:outline-none cursor-pointer"
            />
          </div>

          {(user?.role?.code === "SUPERVISOR" || user?.role?.code === "SUPER_ADMIN" || user?.role?.code === "HQ_ADMIN") && !isConsolidated && (
            <button
              onClick={() => setShowSalesUploadModal(true)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{isPt ? "Carregar Vendas Diárias (Excel)" : "Upload Daily Sales Excel"}</span>
            </button>
          )}

          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isPt ? "Imprimir / PDF" : t("common.printPdf", "Print / PDF")}</span>
          </button>

          {(user?.role?.code === "SUPERVISOR" || user?.role?.code === "SUPER_ADMIN") && !isConsolidated && (
            <button
              onClick={() => setFinalizeModal(true)}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{t("reconciliation.finalizeBtn", "Finalize & Submit to HQ")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Consolidated Scope Notice */}
      {isConsolidated && (
        <div className="shrink-0 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-3">
          <span>
            {isPt
              ? "Vista Consolidada (Todos os Armazéns) — Somente leitura. Selecione um armazém específico na barra superior para carregar Vendas Diárias (Excel) ou finalizar a sessão."
              : "Consolidated View (All Warehouses) — Read-only mode. Select a specific warehouse from the top bar to upload Daily Sales Excel or finalize the audit session."}
          </span>
        </div>
      )}

      {/* Formula Guide Callout Pill */}
      <div className="shrink-0 p-3.5 rounded-2xl bg-indigo-50/60 border border-indigo-100 text-xs text-slate-700 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-indigo-900 font-bold">
          <Info className="w-4 h-4 text-indigo-600 shrink-0" />
          <span>{t("reconciliation.formulaTitle", "Core Mathematical Formula:")}</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-indigo-900 font-bold">
          <div>{t("reconciliation.formulaApprox", "Approx = Opening + Arrivals - Transfers - Sales")}</div>
        </div>
      </div>

      {/* Summary KPI Cards (PaceUI Bento Stat Row) */}
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-5 gap-3.5">
        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.totalSkusCard", "Tracked SKUs")}
          </div>
          <div className="text-lg font-black text-slate-900 mt-1">
            {records.length} <span className="text-xs font-semibold text-slate-400">{t("common.skus", "SKUs")}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {loading
              ? t("common.loading", "Loading...")
              : activeWarehouse?.code === "ALL"
              ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)")
              : activeWarehouse?.name || "Mulemba"}
          </div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.totalOpeningCard", "Total Opening Stock")}
          </div>
          <div className="text-lg font-black text-slate-900 mt-1">
            {totalOpening.toLocaleString()} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{t("reconciliation.colOpening", "Opening")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.netMovementsCard", "Daily Movements")}
          </div>
          <div className="text-sm font-black mt-1.5 flex items-center gap-2 font-mono">
            <span className="text-emerald-700">+{totalArrivals.toLocaleString()}</span>
            <span className="text-slate-300">/</span>
            <span className="text-amber-700">-{totalTransfers.toLocaleString()}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {t("reconciliation.colArrivals", "Arrivals")} / {t("reconciliation.colTransfers", "Transfers")}
          </div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.salesToday", "Sales Today")}
          </div>
          <div className="text-lg font-black text-slate-900 mt-1">
            {totalSales.toLocaleString()} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {t("reconciliation.salesFromExcelSub", "Synced from Daily Sales Excel")}
          </div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.approxStockCard", "Approx Stock Balance")}
          </div>
          <div className="text-lg font-black text-indigo-700 mt-1">
            {totalApprox.toLocaleString()} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {t("reconciliation.calculatedLedgerBalance", "Calculated ledger balance")}
          </div>
        </div>
      </div>

      {/* Table Toolbar */}
      <div className="shrink-0 bento-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder={t("reconciliation.filterPlaceholder", "Filter SKU or Product Description...")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-800 placeholder:text-slate-400"
          />
        </div>
        <div className="text-xs text-slate-500 font-semibold">
          {filteredRecords.length} / {records.length} {t("common.skus", "SKUs")}
        </div>
      </div>

      {/* 7 Core Columns Daily Approx Summary Table */}
      <div className="bento-card overflow-hidden lg:flex-1 lg:min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
              <tr className="bg-slate-50 border-b border-slate-200/90 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="p-3 sticky left-0 bg-slate-50 z-20 w-32">{t("reconciliation.colSku", "1. SKU")}</th>
                <th className="p-3 min-w-52">{t("reconciliation.colDescription", "2. Description & Pack")}</th>
                <th className="p-3 text-right">{t("reconciliation.colOpening", "3. Opening")}</th>
                <th className="p-3 text-right text-emerald-700 bg-emerald-50/50">{t("reconciliation.colArrivals", "4. Arrivals")}</th>
                <th className="p-3 text-right text-amber-700 bg-amber-50/50">{t("reconciliation.colTransfers", "5. Transfers")}</th>
                <th className="p-3 text-right bg-indigo-50/70 text-indigo-900 font-black">
                  {t("reconciliation.colSalesReadOnly", "6. Sales")}
                </th>
                <th className="p-3 text-right bg-slate-100/90 font-black text-slate-900">
                  {t("reconciliation.colApprox", "7. Approx")}
                </th>
                <th className="p-3 min-w-[165px]">
                  {t("reconciliation.colExpiryFefo", "8. Expiry (FEFO)")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredRecords.map((r) => {
                const packSize = r.units_per_carton || 1;
                const transfersOut = r.transfers_qty || 0;
                return (
                  <tr key={r.record_id} className="hover:bg-slate-50/80 transition-colors">
                    {/* 1. SKU */}
                    <td className="p-3 font-mono font-bold text-slate-900 sticky left-0 bg-white z-10 border-r border-slate-100">
                      {r.sku}
                    </td>

                    {/* 2. Description & Pack */}
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{r.product_name}</div>
                      <div className="text-[10px] text-slate-400">
                        {isPt ? `Emb. de ${packSize} unid.` : `Pack of ${packSize} units`}
                      </div>
                    </td>

                    {/* 3. Opening */}
                    <td className="p-3 text-right font-mono text-slate-600">
                      {(r.opening_stock || 0).toLocaleString()}
                    </td>

                    {/* 4. Arrivals */}
                    <td className="p-3 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                      {r.arrivals_qty > 0 ? `+${r.arrivals_qty.toLocaleString()}` : "0"}
                    </td>

                    {/* 5. Transfers */}
                    <td className="p-3 text-right font-mono font-bold text-amber-700 bg-amber-50/30">
                      {transfersOut > 0 ? `-${transfersOut.toLocaleString()}` : "0"}
                    </td>

                    {/* 6. Sales (Read-only, updated via Daily Sales Excel) */}
                    <td className="p-3 text-right font-mono font-bold text-indigo-800 bg-indigo-50/30">
                      {(r.sales_qty || 0).toLocaleString()}
                    </td>

                    {/* 7. Approx Total */}
                    <td className="p-3 text-right font-mono font-black text-slate-900 bg-slate-50/80">
                      {(r.required_stock || 0).toLocaleString()}
                    </td>

                    {/* 8. FEFO Expiry Lots */}
                    <td className="p-3">
                      <FefoExpiryBadges lots={r.expiry_lots} isPt={isPt} showCartons={false} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Finalize Confirmation Modal */}
      {finalizeModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>{t("reconciliation.finalizeModal.title", "Confirm Final Daily Sign-Off")}</span>
              </h3>
              <button onClick={() => setFinalizeModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to finalize the reconciliation session for{" "}
              <span className="font-bold text-slate-900">{activeWarehouse?.name}</span> on{" "}
              <span className="font-bold text-slate-900">{selectedDate}</span>?
              <br />
              <br />
              This will freeze today's figures, transfer closing balances into tomorrow's opening stock,
              and transmit the consolidated audit report to Alisons National HQ.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={() => setFinalizeModal(false)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                onClick={handleFinalize}
                className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs"
              >
                {t("reconciliation.finalizeModal.confirmBtn", "Confirm & Submit")}
              </button>
            </div>
          </div>
        </div>
      )}

      <SalesExcelUploadModal
        isOpen={showSalesUploadModal}
        onClose={() => setShowSalesUploadModal(false)}
        mode="DAILY"
        warehouseId={activeWarehouse?.id || 1}
        warehouseName={activeWarehouse?.name || "Mulemba"}
        targetDate={selectedDate}
        onSuccess={() => loadSheet()}
      />
    </div>
  );
}
