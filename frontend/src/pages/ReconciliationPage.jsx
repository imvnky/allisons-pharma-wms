import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
import FefoExpiryBadges from "../components/FefoExpiryBadges";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import { exportToXlsx } from "../utils/exportUtils";
import {
  FileSpreadsheet,
  Download,
  Calendar,
  Search,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  Send,
  Info,
  X,
  Lock,
  History,
  Layers,
  Building2,
  TrendingUp,
  ArrowRightLeft,
  Clock
} from "lucide-react";

export default function ReconciliationPage() {
  const { user, activeWarehouse, setActiveWarehouse, canAccessTile } = useAuth();
  const { language, t } = useLanguage();
  const { toast } = useDialog();
  const isPt = language === "pt";
  const todayStr = new Date().toISOString().split("T")[0];
  const isSuperAdmin = user?.role?.code === "SUPER_ADMIN";
  const isAdminViewer = ["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code);
  const canViewHistory =
    isSuperAdmin ||
    (typeof canAccessTile === "function" && canAccessTile("DAILY_BOOK_HISTORY"));

  // Yellow box: operational / sales upload date (locked to today for non-SuperAdmin)
  const [selectedDate, setSelectedDate] = useState(todayStr);
  // Red box: optional read-only historical view date (permission-gated)
  const [historyDate, setHistoryDate] = useState("");
  const [viewMode, setViewMode] = useState("consolidated"); // "consolidated" | "detailed"
  const [rebalanceOnly, setRebalanceOnly] = useState(false);
  const [warehouses, setWarehouses] = useState([]);
  const [expandedRows, setExpandedRows] = useState({});
  const [sheetData, setSheetData] = useState(null);
  const [search, setSearch] = useState("");
  const [finalizeModal, setFinalizeModal] = useState(false);
  const [showSalesUploadModal, setShowSalesUploadModal] = useState(false);
  const [selectedDetailIdx, setSelectedDetailIdx] = useState(null);
  const [loading, setLoading] = useState(false);

  const effectiveDate = isSuperAdmin ? selectedDate : todayStr;
  const isHistoryMode = Boolean(canViewHistory && historyDate);
  const queryDate = isHistoryMode ? historyDate : effectiveDate;
  const isDetailed = viewMode === "detailed";
  const canViewCrossWhDemand = Boolean(sheetData?.can_view_cross_warehouse_demand);
  const isConsolidated = sheetData?.is_consolidated || activeWarehouse?.id === "ALL" || activeWarehouse?.code === "ALL";
  const isAlreadyUploadedToday = Boolean(sheetData?.daily_sales_uploaded);

  useEffect(() => {
    if (!isSuperAdmin && selectedDate !== todayStr) {
      setSelectedDate(todayStr);
    }
  }, [isSuperAdmin, todayStr]);

  useEffect(() => {
    if (isAdminViewer) {
      apiRequest("/auth/warehouses")
        .then((res) => setWarehouses(Array.isArray(res) ? res : []))
        .catch(() => {});
    }
  }, [isAdminViewer]);

  useEffect(() => {
    setExpandedRows({});
    setSelectedDetailIdx(null);
    loadSheet();
  }, [queryDate, isHistoryMode, activeWarehouse?.id, viewMode]);

  function loadSheet() {
    setLoading(true);
    const whId = activeWarehouse?.id || (isAdminViewer ? "ALL" : 1);
    const histQs = isHistoryMode ? "&history_mode=true" : "";
    const detailQs = viewMode === "detailed" ? "&include_details=true" : "";
    apiRequest(`/reconciliation/sheet?target_date=${queryDate}&warehouse_id=${whId}${histQs}${detailQs}`)
      .then((data) => {
        setSheetData(data);
      })
      .catch((err) => {
        console.log("Load sheet err:", err);
        toast.error(err.message || t("reconciliation.loadSheetError", "Failed to load sheet"));
      })
      .finally(() => setLoading(false));
  }

  async function handleFinalize() {
    if (!sheetData?.session?.id) return;
    try {
      await apiRequest(`/reconciliation/finalize?session_id=${sheetData.session.id}`, "POST");
      toast.success(t("reconciliation.finalizeSuccess", "Daily Book Stock finalized and submitted to HQ successfully!"));
      setFinalizeModal(false);
      loadSheet();
    } catch (err) {
      toast.error(`${t("reconciliation.finalizeFailed", "Finalize failed:")} ${err.message}`);
    }
  }

  const records = sheetData?.records || [];
  const filteredRecords = [...records]
    .filter((r) => {
      const q = search.trim().toLowerCase();
      if (q) {
        const matchesSearch =
          (r.product_name || "").toLowerCase().includes(q) ||
          (r.sku || "").toLowerCase().includes(q);
        if (!matchesSearch) return false;
      }
      if (isDetailed && rebalanceOnly && canViewCrossWhDemand) {
        return Boolean(r.rebalance_hint);
      }
      return true;
    })
    .sort((a, b) => {
      const nameCmp = (a.product_name || "").localeCompare(b.product_name || "", undefined, {
        sensitivity: "base",
      });
      if (nameCmp !== 0) return nameCmp;
      return (a.sku || "").localeCompare(b.sku || "");
    });

  const formatRunwayBadge = (avgDaily, daysLeft) => {
    const avg = Number(avgDaily || 0);
    if (avg <= 0) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 text-slate-500 text-[10px] font-semibold">
          {t("dashboard.noMovement", "No movement")}
        </span>
      );
    }
    const d = daysLeft === null || daysLeft === undefined ? 999 : Number(daysLeft);
    const tone =
      d <= 7
        ? "bg-rose-50 text-rose-700 border-rose-200"
        : d <= 15
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-emerald-50 text-emerald-700 border-emerald-200";
    return (
      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold font-mono ${tone}`}>
        <span>{avg.toFixed(1)}/{t("reconciliation.daysSuffix", "d")}</span>
        <span>•</span>
        <span>{daysLeft !== null && daysLeft !== undefined ? `${d}${t("reconciliation.daysSuffix", "d")}` : "—"}</span>
      </span>
    );
  };

  const renderRebalanceBadge = (hint) => {
    if (!hint) return <span className="text-slate-300 text-[11px]">—</span>;
    if (hint.action === "REBALANCE") {
      return (
        <span
          title={`${hint.from_warehouse_name} (${hint.from_stock}u, ${hint.from_avg_daily_sales}/d) → ${hint.to_warehouse_name} (${hint.to_stock}u, ${hint.to_avg_daily_sales}/d)`}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold"
        >
          <ArrowRightLeft className="w-3 h-3 shrink-0" />
          <span>
            {t("reconciliation.moveSuggestionLabel", "Move")} {hint.from_warehouse_code?.slice(0, 3)} → {hint.to_warehouse_code?.slice(0, 3)}
          </span>
        </span>
      );
    }
    const labelKey =
      hint.action === "HIGH_DEMAND"
        ? t("reconciliation.highDemandLabel", "High Demand")
        : t("reconciliation.monitorDemandLabel", "Monitor Demand");
    const targetCode = hint.to_warehouse_code || hint.top_demand_warehouse_code || "";
    const targetDays = hint.to_days_remaining ?? hint.top_days_remaining;
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
        <TrendingUp className="w-3 h-3 shrink-0" />
        <span>
          {labelKey}: {targetCode} {targetDays !== null && targetDays !== undefined ? `(${targetDays}${t("reconciliation.daysSuffix", "d")})` : ""}
        </span>
      </span>
    );
  };

  const formatExpiryText = (lots) => {
    if (!Array.isArray(lots) || lots.length === 0) return "-";
    return lots
      .map((l) => `${l.expiry_date || "NoExp"}${l.batch_number ? ` [${l.batch_number}]` : ""}: ${l.remaining_units}u`)
      .join(" | ");
  };

  const handleExportExcel = () => {
    const scopeCode = isConsolidated ? "ALL" : (activeWarehouse?.code || "WH");
    const headers = [
      t("reconciliation.colSku", "SKU"),
      t("reconciliation.colDescription", "Product"),
      isPt ? "Embalagem" : "Pack Size",
      t("reconciliation.colOpening", "Opening"),
      t("reconciliation.colSeaArrival", "Sea Arrival"),
      t("reconciliation.colAirArrival", "Air Arrival"),
      t("reconciliation.colInternalArrival", "Internal WH Arrivals"),
      t("reconciliation.colTransfers", "Transfers Out"),
      t("reconciliation.colSalesReadOnly", "Sales"),
      t("reconciliation.colApprox", "Book Stock"),
      ...(isDetailed
        ? [
            t("reconciliation.colAvgSales", "Avg/Day"),
            t("reconciliation.colRunway", "Runway (Days)"),
            ...(canViewCrossWhDemand ? [t("reconciliation.colRebalance", "Transfer / Demand")] : []),
          ]
        : []),
      t("reconciliation.colExpiryFefo", "Expiry (FEFO)"),
    ];
    const rows = filteredRecords.map((r) => [
      r.sku,
      r.product_name,
      r.units_per_carton || 1,
      r.opening_stock || 0,
      r.sea_arrivals_qty || 0,
      r.air_arrivals_qty || 0,
      r.internal_arrivals_qty || 0,
      r.transfers_qty || 0,
      r.sales_qty || 0,
      r.required_stock || 0,
      ...(isDetailed
        ? [
            r.avg_daily_sales ?? 0,
            r.days_remaining ?? "-",
            ...(canViewCrossWhDemand
              ? [
                  r.rebalance_hint
                    ? r.rebalance_hint.action === "REBALANCE"
                      ? `Move ${r.rebalance_hint.from_warehouse_code} -> ${r.rebalance_hint.to_warehouse_code}`
                      : `${r.rebalance_hint.action}: ${r.rebalance_hint.to_warehouse_code || r.rebalance_hint.top_demand_warehouse_code || ""} (${r.rebalance_hint.to_days_remaining ?? r.rebalance_hint.top_days_remaining ?? "-"}d)`
                    : "-",
                ]
              : []),
          ]
        : []),
      formatExpiryText(r.expiry_lots),
    ]);

    const sheets = [
      {
        name: "Daily Book Stock",
        headers,
        rows,
      },
    ];

    if (isDetailed && isConsolidated) {
      const branchHeaders = [
        "SKU",
        "Product",
        t("reconciliation.colBranch", "Branch"),
        t("reconciliation.colOpening", "Opening"),
        t("reconciliation.colSeaArrival", "Sea Arrival"),
        t("reconciliation.colAirArrival", "Air Arrival"),
        t("reconciliation.colInternalArrival", "Internal WH Arrivals"),
        t("reconciliation.colTransfers", "Transfers Out"),
        t("reconciliation.colSalesReadOnly", "Sales"),
        t("reconciliation.colApprox", "Book Stock"),
        t("reconciliation.colAvgSales", "Avg/Day"),
        t("reconciliation.colRunway", "Runway (Days)"),
        t("reconciliation.colExpiryFefo", "Expiry (FEFO)"),
      ];
      const branchRows = [];
      filteredRecords.forEach((r) => {
        (r.warehouse_breakdown || []).forEach((wb) => {
          branchRows.push([
            r.sku,
            r.product_name,
            wb.warehouse_name,
            wb.opening_stock || 0,
            wb.sea_arrivals_qty || 0,
            wb.air_arrivals_qty || 0,
            wb.internal_arrivals_qty || 0,
            wb.transfers_qty || 0,
            wb.sales_qty || 0,
            wb.required_stock || 0,
            wb.avg_daily_sales ?? 0,
            wb.days_remaining ?? "-",
            formatExpiryText(wb.expiry_lots),
          ]);
        });
      });
      if (branchRows.length > 0) {
        sheets.push({ name: "Branch Breakdown", headers: branchHeaders, rows: branchRows });
      }
    }

    exportToXlsx(`Daily_Book_Stock_${scopeCode}_${queryDate}.xlsx`, sheets);
  };

  const totalOpening = records.reduce((acc, r) => acc + (r.opening_stock || 0), 0);
  const totalSeaArrivals = records.reduce((acc, r) => acc + (r.sea_arrivals_qty || 0), 0);
  const totalAirArrivals = records.reduce((acc, r) => acc + (r.air_arrivals_qty || 0), 0);
  const totalInternalArrivals = records.reduce((acc, r) => acc + (r.internal_arrivals_qty || 0), 0);
  const totalTransfers = records.reduce((acc, r) => acc + (r.transfers_qty || 0), 0);
  const totalSales = records.reduce((acc, r) => acc + (r.sales_qty || 0), 0);
  const totalApprox = records.reduce((acc, r) => acc + (r.required_stock || 0), 0);
  const activeDetailRec =
    selectedDetailIdx !== null && filteredRecords[selectedDetailIdx]
      ? filteredRecords[selectedDetailIdx]
      : null;

  return (
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3 lg:gap-4 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden print:h-auto print:overflow-visible print:p-0">
      {/* Top Header & Operational Upload Date Picker */}
      <div className="shrink-0 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600" />
              <span>{t("reconciliation.title", isPt ? "Stock Contabilístico Diário" : "Daily Book Stock")}</span>
            </h1>
            <span
              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${
                sheetData?.session?.status === "INVENTORY_DONE"
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                  : sheetData?.session?.status === "NO_RECORD"
                  ? "bg-slate-100 text-slate-600 border-slate-200"
                  : "bg-indigo-50 text-indigo-800 border-indigo-200"
              }`}
            >
              {sheetData?.session?.status === "INVENTORY_DONE"
                ? t("dashboard.inventoryReconciled", "Inventory Reconciled")
                : sheetData?.session?.status === "NO_RECORD"
                ? isPt ? "Sem Registo" : "No Session Record"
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
            • {t("reconciliation.approxSubtitle", "Daily Book Stock Ledger • Sea, Air & Internal Arrivals Separation & Sales Excel Sync")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Operational / Sales Upload Date Pill (Yellow Box: locked to today for non-SuperAdmin) */}
          <div
            title={
              !isSuperAdmin
                ? t("reconciliation.dateLockedHint", "Locked to today's operational date")
                : isHistoryMode
                ? (isPt ? "Limpe a Vista Histórica para alterar a data operacional" : "Clear Historical View filter to change operational date")
                : undefined
            }
            className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold shadow-2xs ${
              !isSuperAdmin || isHistoryMode
                ? "bg-slate-100 border-slate-200 text-slate-600 cursor-not-allowed"
                : "bg-white border-slate-200 text-slate-700"
            }`}
          >
            {!isSuperAdmin ? (
              <Lock className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <Calendar className="w-3.5 h-3.5 text-indigo-600" />
            )}
            <input
              type="date"
              disabled={!isSuperAdmin || isHistoryMode}
              value={effectiveDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="text-xs font-bold text-slate-800 focus:outline-none bg-transparent disabled:cursor-not-allowed disabled:text-slate-600"
            />
          </div>

          {(user?.role?.code === "SUPERVISOR" || user?.role?.code === "SUPER_ADMIN" || user?.role?.code === "HQ_ADMIN") &&
            !isConsolidated &&
            !isHistoryMode && (
              !isSuperAdmin && isAlreadyUploadedToday ? (
                <button
                  type="button"
                  disabled
                  title={isPt ? "As vendas diárias de hoje já foram carregadas. Apenas o Super Admin pode recarregar." : "Today's daily sales sheet has already been uploaded. Re-uploading is restricted to Super Admin."}
                  className="px-3.5 py-2 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-not-allowed opacity-90"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t("reconciliation.uploadedTodayBtn", "Daily Sales Uploaded")}</span>
                </button>
              ) : (
                <button
                  onClick={() => setShowSalesUploadModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{isPt ? "Carregar Vendas Diárias (Excel)" : "Upload Daily Sales Excel"}</span>
                </button>
              )
            )}

          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{t("reconciliation.exportExcelBtn", "Export Excel")}</span>
          </button>

          <button
            onClick={() => window.print()}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isPt ? "Imprimir / PDF" : t("common.printPdf", "Print / PDF")}</span>
          </button>

          {(user?.role?.code === "SUPERVISOR" || user?.role?.code === "SUPER_ADMIN") &&
            !isConsolidated &&
            !isHistoryMode && (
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

      {/* Historical View Read-Only Banner + Sales Upload Details */}
      {isHistoryMode && (
        <div className="shrink-0 p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <History className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>{t("reconciliation.historyReadOnlyBanner", "Historical Read-Only View — Viewing archived Daily Book Stock & sales upload details. Upload and finalization are locked.")}</span>
            </div>
            <button
              type="button"
              onClick={() => setHistoryDate("")}
              className="px-3 py-1 rounded-lg bg-white border border-indigo-300 text-indigo-700 hover:bg-indigo-100 font-bold text-[11px] cursor-pointer"
            >
              {t("reconciliation.returnToToday", "Back to Today")}
            </button>
          </div>
          {!isConsolidated && (
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700 bg-white/80 px-3 py-2 rounded-xl border border-indigo-100">
              {sheetData?.daily_sales_log ? (
                <>
                  <span><strong>{isPt ? "Ficheiro de Vendas:" : "Sales File:"}</strong> {sheetData.daily_sales_log.filename}</span>
                  <span><strong>{isPt ? "Carregado por:" : "Uploaded by:"}</strong> {sheetData.daily_sales_log.uploaded_by} ({sheetData.daily_sales_log.created_at})</span>
                  <span><strong>{isPt ? "Unidades Vendidas:" : "Units Sold:"}</strong> {sheetData.daily_sales_log.total_units_sold?.toLocaleString()}</span>
                  <span><strong>{isPt ? "Linhas Correspondidas:" : "Matched Rows:"}</strong> {sheetData.daily_sales_log.matched_rows} / {sheetData.daily_sales_log.total_rows}</span>
                  <span><strong>{isPt ? "Valor:" : "Amount:"}</strong> ${Number(sheetData.daily_sales_log.total_sales_amount || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </>
              ) : (
                <span className="text-slate-500 italic">{isPt ? "Nenhum ficheiro de vendas diárias foi carregado nesta data." : "No Daily Sales Excel file was uploaded on this date."}</span>
              )}
            </div>
          )}
          {isConsolidated && Array.isArray(sheetData?.daily_sales_logs) && (
            <div className="flex flex-wrap gap-2 text-[11px]">
              {sheetData.daily_sales_logs.map((wl) => (
                <span
                  key={wl.warehouse_id}
                  className={`px-2.5 py-1 rounded-lg border font-semibold ${
                    wl.uploaded ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-white text-slate-500 border-slate-200"
                  }`}
                >
                  {wl.warehouse_name.split(" ")[0]}:{" "}
                  {wl.uploaded && wl.log
                    ? `${wl.log.filename} (${wl.log.total_units_sold?.toLocaleString()} unid.)`
                    : isPt ? "Sem upload" : "Not uploaded"}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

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
          <div>{t("reconciliation.formulaApprox", "Book Stock = Opening + Sea Arrival + Air Arrival + Internal WH Arrivals - Transfers - Sales")}</div>
        </div>
      </div>

      {/* Summary KPI Cards (PaceUI Bento Stat Row) */}
      <div className="shrink-0 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 lg:gap-3.5">
        <div className="bento-card p-3 sm:p-4">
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
          <div className="text-xs font-black mt-1.5 flex flex-wrap items-center gap-1.5 font-mono">
            <span className="text-emerald-700" title="Sea">S:+{totalSeaArrivals.toLocaleString()}</span>
            <span className="text-sky-700" title="Air">A:+{totalAirArrivals.toLocaleString()}</span>
            <span className="text-teal-700" title="Internal WH">I:+{totalInternalArrivals.toLocaleString()}</span>
            <span className="text-slate-300">/</span>
            <span className="text-amber-700">-{totalTransfers.toLocaleString()}</span>
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {t("reconciliation.colArrivals", "Arrivals")} (S/A/I) / {t("reconciliation.colTransfers", "Transfers Out")}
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

        <div className="bento-card p-3 sm:p-4 col-span-2 md:col-span-1">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("reconciliation.approxStockCard", "Book Stock Balance")}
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
      <div className="shrink-0 bento-card p-3 sm:p-3.5 flex flex-col gap-2.5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-md">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={t("reconciliation.filterPlaceholder", "Filter SKU or Product Description...")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-800 placeholder:text-slate-400"
              />
            </div>

            {/* Consolidated vs Detailed View Mode Toggle */}
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setViewMode("consolidated");
                  setRebalanceOnly(false);
                }}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                  viewMode === "consolidated"
                    ? "bg-white text-indigo-700 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>{t("reconciliation.consolidatedView", "Consolidated")}</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("detailed")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer ${
                  viewMode === "detailed"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{t("reconciliation.detailedView", "Detailed")}</span>
              </button>
            </div>

            {isDetailed && canViewCrossWhDemand && (
              <button
                type="button"
                onClick={() => setRebalanceOnly((v) => !v)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  rebalanceOnly
                    ? "bg-indigo-600 text-white border-indigo-700 shadow-xs"
                    : "bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100"
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>{t("reconciliation.rebalanceOnlyBtn", "Rebalance / High Demand")}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isAdminViewer && warehouses.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 bg-slate-50 border border-slate-200 rounded-xl p-1 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setActiveWarehouse({ id: "ALL", code: "ALL", name: "All Warehouses (Consolidated)" })}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    activeWarehouse?.id === "ALL" || activeWarehouse?.code === "ALL"
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "text-slate-600 hover:bg-white"
                  }`}
                >
                  {t("reconciliation.allWarehousesBtn", "All")}
                </button>
                {warehouses.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setActiveWarehouse(w)}
                    className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                      String(activeWarehouse?.id) === String(w.id)
                        ? "bg-indigo-600 text-white shadow-2xs"
                        : "text-slate-600 hover:bg-white"
                    }`}
                  >
                    {(w.name || "").split(" ")[0]}
                  </button>
                ))}
              </div>
            )}

            {canViewHistory && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <History className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span className="text-[11px] font-bold text-slate-600">
                  {t("reconciliation.historyFilterLabel", "Historical View:")}
                </span>
                <input
                  type="date"
                  max={todayStr}
                  value={historyDate}
                  onChange={(e) => setHistoryDate(e.target.value)}
                  title={t("reconciliation.historyFilterLabel", "Historical View")}
                  className="text-xs font-mono font-bold text-slate-800 bg-transparent focus:outline-none cursor-pointer"
                />
                {historyDate && (
                  <button
                    type="button"
                    onClick={() => setHistoryDate("")}
                    title={t("reconciliation.returnToToday", "Back to Today")}
                    className="p-0.5 rounded hover:bg-slate-200 text-slate-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
            <div className="text-xs text-slate-500 font-semibold">
              {filteredRecords.length} / {records.length} {t("common.skus", "SKUs")}
            </div>
          </div>
        </div>

        {isDetailed && (
          <div className="px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-200/80 text-[11px] text-indigo-900 flex items-center gap-2">
            <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>
              {t(
                "reconciliation.detailedBanner",
                "Detailed View — Showing per-warehouse demand velocity, estimated stock runway, FEFO batches, and transfer rebalancing insights."
              )}
            </span>
          </div>
        )}
      </div>

      {/* Mobile & Portrait Tablet Summary Cards (< 1024px) — zero horizontal scrolling */}
      <div className="lg:hidden print:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {filteredRecords.map((r, idx) => {
          const packSize = r.units_per_carton || 1;
          const totalIn = (r.sea_arrivals_qty || 0) + (r.air_arrivals_qty || 0) + (r.internal_arrivals_qty || 0);
          const transfersOut = r.transfers_qty || 0;
          return (
            <button
              key={r.record_id}
              type="button"
              onClick={() => setSelectedDetailIdx(idx)}
              className="bento-card p-3.5 text-left space-y-2.5 hover:border-indigo-300 active:scale-[0.99] transition-all cursor-pointer w-full"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-black text-slate-900 leading-snug break-words">
                    {r.product_name}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono truncate mt-0.5">
                    {r.sku} • {isPt ? `Emb. ${packSize}` : `Pack ${packSize}`}
                  </div>
                </div>
                <div className="text-right shrink-0 pl-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">
                    {t("reconciliation.colApprox", "Book Stock")}
                  </div>
                  <div className="text-base font-black font-mono text-indigo-700">
                    {(r.required_stock || 0).toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5 font-mono">
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                    {t("reconciliation.colOpening", "Open")}: <strong>{(r.opening_stock || 0).toLocaleString()}</strong>
                  </span>
                  {totalIn > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700">
                      +{totalIn.toLocaleString()}
                    </span>
                  )}
                  {transfersOut > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-700">
                      -{transfersOut.toLocaleString()}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-800">
                    {t("reconciliation.colSalesReadOnly", "Sales")}: <strong>{(r.sales_qty || 0).toLocaleString()}</strong>
                  </span>
                </div>
                <ChevronRight className="w-4 h-4 text-indigo-500 shrink-0" />
              </div>

              {isDetailed && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {formatRunwayBadge(r.avg_daily_sales, r.days_remaining)}
                  {canViewCrossWhDemand && renderRebalanceBadge(r.rebalance_hint)}
                </div>
              )}

              {Array.isArray(r.expiry_lots) && r.expiry_lots.length > 0 && (
                <div className="pt-1">
                  <FefoExpiryBadges lots={r.expiry_lots.slice(0, 2)} isPt={isPt} showCartons={isDetailed} />
                </div>
              )}
            </button>
          );
        })}
        {!loading && filteredRecords.length === 0 && (
          <div className="bento-card p-6 text-center text-xs text-slate-400 col-span-full">
            {t("common.noResults", "No matching SKUs found.")}
          </div>
        )}
      </div>

      {/* Desktop Daily Book Stock Table (>= 1024px & A4 Print) */}
      <div className="hidden lg:flex print:flex bento-card overflow-hidden print:overflow-visible print:border-0 print:shadow-none lg:flex-1 lg:min-h-0 flex-col">
        <div className="flex-1 min-h-0 overflow-auto print:overflow-visible">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-50 shadow-2xs">
              <tr className="bg-slate-50 border-b border-slate-200/90 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                <th className="p-3 sticky top-0 left-0 bg-slate-50 z-30 w-32 border-r border-slate-200/70">
                  {t("reconciliation.colSku", "SKU")}
                </th>
                <th className="p-3 sticky top-0 bg-slate-50 z-20 min-w-52">
                  {t("reconciliation.colDescription", "Description & Pack")}
                </th>
                <th className="p-3 sticky top-0 bg-slate-50 z-20 text-right">
                  {t("reconciliation.colOpening", "Opening")}
                </th>
                <th className="p-3 sticky top-0 text-right text-emerald-700 bg-emerald-50 z-20">
                  {t("reconciliation.colSeaArrival", "Sea Arrival")}
                </th>
                <th className="p-3 sticky top-0 text-right text-sky-700 bg-sky-50 z-20">
                  {t("reconciliation.colAirArrival", "Air Arrival")}
                </th>
                <th className="p-3 sticky top-0 text-right text-teal-700 bg-teal-50 z-20">
                  {t("reconciliation.colInternalArrival", "Internal WH Arrivals")}
                </th>
                <th className="p-3 sticky top-0 text-right text-amber-700 bg-amber-50 z-20">
                  {t("reconciliation.colTransfers", "Transfers Out")}
                </th>
                <th className="p-3 sticky top-0 text-right bg-indigo-50 z-20 text-indigo-900 font-black">
                  {t("reconciliation.colSalesReadOnly", "Sales")}
                </th>
                <th className="p-3 sticky top-0 text-right bg-slate-100 z-20 font-black text-slate-900">
                  {t("reconciliation.colApprox", "Book Stock")}
                </th>
                <th className="p-3 sticky top-0 bg-slate-50 z-20 min-w-[175px]">
                  {t("reconciliation.colExpiryFefo", "Expiry (FEFO)")}
                </th>
                {isDetailed && (
                  <th className="p-3 sticky top-0 bg-slate-50 z-20 min-w-[130px]">
                    {t("reconciliation.colAvgSales", "Avg/Day")} • {t("reconciliation.colRunway", "Runway")}
                  </th>
                )}
                {isDetailed && canViewCrossWhDemand && (
                  <th className="p-3 sticky top-0 bg-slate-50 z-20 min-w-[165px]">
                    {t("reconciliation.colRebalance", "Transfer / Demand")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredRecords.map((r) => {
                const packSize = r.units_per_carton || 1;
                const transfersOut = r.transfers_qty || 0;
                const seaQty = r.sea_arrivals_qty || 0;
                const airQty = r.air_arrivals_qty || 0;
                const internalQty = r.internal_arrivals_qty || 0;
                const isRowExpanded = Boolean(expandedRows[r.record_id]);
                const totalCols = 10 + (isDetailed ? 1 : 0) + (isDetailed && canViewCrossWhDemand ? 1 : 0);
                return (
                  <React.Fragment key={r.record_id}>
                    <tr
                      onClick={() => {
                        if (isDetailed && !isConsolidated) {
                          setExpandedRows((prev) => ({ ...prev, [r.record_id]: !prev[r.record_id] }));
                        }
                      }}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isDetailed && !isConsolidated ? "cursor-pointer" : ""
                      }`}
                    >
                      {/* SKU */}
                      <td className="p-3 font-mono font-bold text-slate-900 sticky left-0 bg-white z-10 border-r border-slate-100">
                        <div className="flex items-center gap-1.5">
                          {isDetailed && !isConsolidated && (
                            <ChevronDown
                              className={`w-3.5 h-3.5 text-indigo-500 shrink-0 transition-transform ${
                                isRowExpanded ? "rotate-180" : ""
                              }`}
                            />
                          )}
                          <span>{r.sku}</span>
                        </div>
                      </td>

                      {/* Description & Pack */}
                      <td className="p-3">
                        <div className="font-bold text-slate-900">{r.product_name}</div>
                        <div className="text-[10px] text-slate-400">
                          {isPt ? `Emb. de ${packSize} unid.` : `Pack of ${packSize} units`}
                        </div>
                      </td>

                      {/* Opening */}
                      <td className="p-3 text-right font-mono text-slate-600">
                        {(r.opening_stock || 0).toLocaleString()}
                      </td>

                      {/* Sea Arrival */}
                      <td className="p-3 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                        {seaQty > 0 ? `+${seaQty.toLocaleString()}` : "0"}
                      </td>

                      {/* Air Arrival */}
                      <td className="p-3 text-right font-mono font-bold text-sky-700 bg-sky-50/30">
                        {airQty > 0 ? `+${airQty.toLocaleString()}` : "0"}
                      </td>

                      {/* Internal WH Arrivals */}
                      <td className="p-3 text-right font-mono font-bold text-teal-700 bg-teal-50/30">
                        {internalQty > 0 ? `+${internalQty.toLocaleString()}` : "0"}
                      </td>

                      {/* Transfers */}
                      <td className="p-3 text-right font-mono font-bold text-amber-700 bg-amber-50/30">
                        {transfersOut > 0 ? `-${transfersOut.toLocaleString()}` : "0"}
                      </td>

                      {/* Sales (Read-only, updated via Daily Sales Excel) */}
                      <td className="p-3 text-right font-mono font-bold text-indigo-800 bg-indigo-50/30">
                        {(r.sales_qty || 0).toLocaleString()}
                      </td>

                      {/* Book Stock Total */}
                      <td className="p-3 text-right font-mono font-black text-slate-900 bg-slate-50/80">
                        {(r.required_stock || 0).toLocaleString()}
                      </td>

                      {/* 8. FEFO Expiry Lots */}
                      <td className="p-3">
                        <FefoExpiryBadges lots={r.expiry_lots} isPt={isPt} showCartons={isDetailed} />
                      </td>

                      {isDetailed && (
                        <td className="p-3">{formatRunwayBadge(r.avg_daily_sales, r.days_remaining)}</td>
                      )}
                      {isDetailed && canViewCrossWhDemand && (
                        <td className="p-3">{renderRebalanceBadge(r.rebalance_hint)}</td>
                      )}
                    </tr>

                    {/* Consolidated Detailed Mode: Per-Warehouse Branch Breakdown Sub-Rows */}
                    {isDetailed && isConsolidated && Array.isArray(r.warehouse_breakdown) &&
                      r.warehouse_breakdown.map((wb) => (
                        <tr
                          key={`${r.record_id}-wh-${wb.warehouse_id}`}
                          className="bg-slate-50/70 text-[11px] text-slate-600"
                        >
                          <td className="py-1.5 px-3 sticky left-0 bg-slate-50 z-10 border-r border-slate-100 font-mono text-[10px] text-slate-400 pl-6">
                            ↳ {wb.warehouse_code}
                          </td>
                          <td className="py-1.5 px-3 font-semibold text-slate-700">
                            {wb.warehouse_name}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono">{(wb.opening_stock || 0).toLocaleString()}</td>
                          <td className="py-1.5 px-3 text-right font-mono text-emerald-700">
                            {(wb.sea_arrivals_qty || 0) > 0 ? `+${wb.sea_arrivals_qty.toLocaleString()}` : "0"}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono text-sky-700">
                            {(wb.air_arrivals_qty || 0) > 0 ? `+${wb.air_arrivals_qty.toLocaleString()}` : "0"}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono text-teal-700">
                            {(wb.internal_arrivals_qty || 0) > 0 ? `+${wb.internal_arrivals_qty.toLocaleString()}` : "0"}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono text-amber-700">
                            {(wb.transfers_qty || 0) > 0 ? `-${wb.transfers_qty.toLocaleString()}` : "0"}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono text-indigo-700">
                            {(wb.sales_qty || 0).toLocaleString()}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">
                            {(wb.required_stock || 0).toLocaleString()}
                          </td>
                          <td className="py-1.5 px-3">
                            <FefoExpiryBadges lots={wb.expiry_lots} isPt={isPt} showCartons={true} />
                          </td>
                          <td className="py-1.5 px-3">
                            {formatRunwayBadge(wb.avg_daily_sales, wb.days_remaining)}
                          </td>
                          {canViewCrossWhDemand && <td className="py-1.5 px-3" />}
                        </tr>
                      ))}

                    {/* Single-Warehouse Detailed Drawer Row (Lots, Today's Movements & Permission-Gated Cross-WH Comparison) */}
                    {isDetailed && !isConsolidated && isRowExpanded && (
                      <tr className="bg-indigo-50/35">
                        <td colSpan={totalCols} className="p-3 sm:p-4">
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
                            {/* Panel 1: Active FEFO Batch Breakdown */}
                            <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                              <div className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5 text-indigo-600" />
                                <span>{t("reconciliation.batchLotsTitle", "Active FEFO Batch & Expiry Breakdown")}</span>
                              </div>
                              <FefoExpiryBadges lots={r.expiry_lots} isPt={isPt} showCartons={true} />
                            </div>

                            {/* Panel 2: Today's Movement Docs */}
                            <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-2">
                              <div className="text-[11px] font-bold text-slate-700">
                                {t("reconciliation.dayMovementsTitle", "Today's Movements & Documents")}
                              </div>
                              {Array.isArray(r.day_movements) && r.day_movements.length > 0 ? (
                                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                                  {r.day_movements.map((mv, mIdx) => (
                                    <div key={mIdx} className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg bg-slate-50 border border-slate-100">
                                      <span className="truncate font-mono text-slate-700">
                                        {mv.kind}: {mv.ref || mv.doc || "-"} {mv.batch ? `(${mv.batch})` : ""}
                                      </span>
                                      <span className={`font-mono font-bold shrink-0 ${mv.direction === "IN" ? "text-emerald-700" : "text-amber-700"}`}>
                                        {mv.direction === "IN" ? `+${mv.units}` : `-${mv.units}`}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="text-[11px] text-slate-400 italic">
                                  {t("reconciliation.noMovementsToday", "No arrivals or transfers recorded on this date.")}
                                </div>
                              )}
                            </div>

                            {/* Panel 3: Permission-gated Cross-Warehouse Demand Comparison */}
                            {canViewCrossWhDemand && Array.isArray(r.cross_warehouse_comparison) && (
                              <div className="bg-white rounded-xl border border-indigo-200 p-3 space-y-2">
                                <div className="text-[11px] font-bold text-indigo-800 flex items-center justify-between gap-2">
                                  <span>{t("reconciliation.crossWhComparisonTitle", "Cross-Warehouse Stock & Demand")}</span>
                                  {renderRebalanceBadge(r.rebalance_hint)}
                                </div>
                                <div className="space-y-1.5">
                                  {r.cross_warehouse_comparison.map((cw) => (
                                    <div
                                      key={cw.warehouse_id}
                                      className={`flex items-center justify-between gap-2 px-2 py-1 rounded-lg border text-[11px] ${
                                        cw.is_current ? "bg-indigo-50/70 border-indigo-200 font-bold" : "bg-slate-50 border-slate-100"
                                      }`}
                                    >
                                      <span className="text-slate-800 truncate">{cw.warehouse_name}</span>
                                      <div className="flex items-center gap-2 font-mono shrink-0">
                                        <span className="text-slate-900 font-bold">{(cw.required_stock || 0).toLocaleString()}u</span>
                                        {formatRunwayBadge(cw.avg_daily_sales, cw.days_remaining)}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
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
              {t(
                "reconciliation.finalizeModal.descPrompt",
                "Are you sure you want to finalize the Daily Book Stock session for {warehouse} on {date}? This will freeze today's figures, transfer closing balances into tomorrow's opening stock, and transmit the consolidated audit report to Alisons National HQ.",
                { warehouse: activeWarehouse?.name || "", date: effectiveDate }
              )}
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
        targetDate={effectiveDate}
        onSuccess={() => loadSheet()}
      />

      {/* Progressive Disclosure Detail Bottom Sheet for Mobile/Tablet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(activeDetailRec)}
        onClose={() => setSelectedDetailIdx(null)}
        title={activeDetailRec?.product_name || ""}
        subtitle={
          activeDetailRec
            ? `${activeDetailRec.sku} • ${
                isPt
                  ? `Emb. de ${activeDetailRec.units_per_carton || 1} unid.`
                  : `Pack of ${activeDetailRec.units_per_carton || 1} units`
              }`
            : ""
        }
        onPrev={
          filteredRecords.length > 1
            ? () => setSelectedDetailIdx((i) => (i - 1 + filteredRecords.length) % filteredRecords.length)
            : null
        }
        onNext={
          filteredRecords.length > 1
            ? () => setSelectedDetailIdx((i) => (i + 1) % filteredRecords.length)
            : null
        }
        positionLabel={
          activeDetailRec ? `${selectedDetailIdx + 1} / ${filteredRecords.length}` : ""
        }
      >
        {activeDetailRec && (
          <>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] font-bold text-slate-500">
                  {t("reconciliation.colOpening", "Opening")}
                </div>
                <div className="text-base font-black text-slate-900 font-mono mt-0.5">
                  {(activeDetailRec.opening_stock || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[11px] font-bold text-indigo-700">
                  {t("reconciliation.colApprox", "Book Stock")}
                </div>
                <div className="text-base font-black text-indigo-900 font-mono mt-0.5">
                  {(activeDetailRec.required_stock || 0).toLocaleString()} {t("common.units", "units")}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="text-[11px] font-bold text-emerald-700">
                  {t("reconciliation.colSeaArrival", "Sea Arrival")}
                </div>
                <div className="text-sm font-black text-emerald-800 font-mono">
                  +{(activeDetailRec.sea_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200">
                <div className="text-[11px] font-bold text-sky-700">
                  {t("reconciliation.colAirArrival", "Air Arrival")}
                </div>
                <div className="text-sm font-black text-sky-800 font-mono">
                  +{(activeDetailRec.air_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-teal-50/70 border border-teal-200">
                <div className="text-[11px] font-bold text-teal-700">
                  {t("reconciliation.colInternalArrival", "Internal WH Arrivals")}
                </div>
                <div className="text-sm font-black text-teal-800 font-mono">
                  +{(activeDetailRec.internal_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                <div className="text-[11px] font-bold text-amber-700">
                  {t("reconciliation.colTransfers", "Transfers Out")}
                </div>
                <div className="text-sm font-black text-amber-800 font-mono">
                  -{(activeDetailRec.transfers_qty || 0).toLocaleString()}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 text-xs">
              <div className="font-bold text-indigo-900 mb-1">
                {t("common.formulaBreakdown", "Ledger Formula Breakdown")}
              </div>
              <div className="font-mono text-indigo-800 break-words">
                {(activeDetailRec.opening_stock || 0).toLocaleString()} +{" "}
                {(
                  (activeDetailRec.sea_arrivals_qty || 0) +
                  (activeDetailRec.air_arrivals_qty || 0) +
                  (activeDetailRec.internal_arrivals_qty || 0)
                ).toLocaleString()}{" "}
                − {(activeDetailRec.transfers_qty || 0).toLocaleString()} −{" "}
                {(activeDetailRec.sales_qty || 0).toLocaleString()} ({t("reconciliation.colSalesReadOnly", "Sales")}) ={" "}
                <strong>{(activeDetailRec.required_stock || 0).toLocaleString()}</strong>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-600">
                {t("reconciliation.colExpiryFefo", "Expiry (FEFO)")}
              </div>
              <FefoExpiryBadges lots={activeDetailRec.expiry_lots} isPt={isPt} showCartons={isDetailed} />
            </div>

            {isDetailed && (
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    {t("reconciliation.colAvgSales", "Avg/Day")} • {t("reconciliation.colRunway", "Runway")}
                  </span>
                  {formatRunwayBadge(activeDetailRec.avg_daily_sales, activeDetailRec.days_remaining)}
                </div>

                {canViewCrossWhDemand && activeDetailRec.rebalance_hint && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">
                      {t("reconciliation.colRebalance", "Transfer / Demand")}
                    </span>
                    {renderRebalanceBadge(activeDetailRec.rebalance_hint)}
                  </div>
                )}

                {isConsolidated && Array.isArray(activeDetailRec.warehouse_breakdown) && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700">
                      {t("reconciliation.crossWhComparisonTitle", "Cross-Warehouse Stock & Demand")}
                    </div>
                    {activeDetailRec.warehouse_breakdown.map((wb) => (
                      <div key={wb.warehouse_id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between font-bold text-slate-800">
                          <span>{wb.warehouse_name}</span>
                          <span className="font-mono text-indigo-700">{(wb.required_stock || 0).toLocaleString()} {t("common.units", "units")}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-slate-500 font-mono">
                          <span>Open:{wb.opening_stock || 0} | Sales:{wb.sales_qty || 0}</span>
                          {formatRunwayBadge(wb.avg_daily_sales, wb.days_remaining)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {!isConsolidated && Array.isArray(activeDetailRec.day_movements) && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700">
                      {t("reconciliation.dayMovementsTitle", "Today's Movements & Documents")}
                    </div>
                    {activeDetailRec.day_movements.length > 0 ? (
                      activeDetailRec.day_movements.map((mv, mIdx) => (
                        <div key={mIdx} className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200">
                          <span className="font-mono text-slate-700 truncate">{mv.kind}: {mv.ref || mv.doc || "-"}</span>
                          <span className={`font-mono font-bold ${mv.direction === "IN" ? "text-emerald-700" : "text-amber-700"}`}>
                            {mv.direction === "IN" ? `+${mv.units}` : `-${mv.units}`}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-[11px] text-slate-400 italic">
                        {t("reconciliation.noMovementsToday", "No arrivals or transfers recorded on this date.")}
                      </div>
                    )}
                  </div>
                )}

                {!isConsolidated && canViewCrossWhDemand && Array.isArray(activeDetailRec.cross_warehouse_comparison) && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-indigo-800">
                      {t("reconciliation.crossWhComparisonTitle", "Cross-Warehouse Stock & Demand")}
                    </div>
                    {activeDetailRec.cross_warehouse_comparison.map((cw) => (
                      <div key={cw.warehouse_id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-50/50 border border-indigo-200 text-[11px]">
                        <span className="font-bold text-slate-800 truncate">{cw.warehouse_name}</span>
                        <div className="flex items-center gap-2 font-mono shrink-0">
                          <span className="font-bold text-slate-900">{(cw.required_stock || 0).toLocaleString()}u</span>
                          {formatRunwayBadge(cw.avg_daily_sales, cw.days_remaining)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </ResponsiveDetailSheet>
    </div>
  );
}
