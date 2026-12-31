import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
import SalesUploadHistoryModal from "../components/SalesUploadHistoryModal";
import FefoExpiryBadges from "../components/FefoExpiryBadges";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import { exportDailyBookStockXlsx, computeDailyBookColumnFlags } from "../utils/exportUtils";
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
  Unlock,
  RotateCcw,
  History,
  Layers,
  Building2,
  Clock
} from "lucide-react";

export default function ReconciliationPage() {
  const { user, activeWarehouse, setActiveWarehouse, canAccessTile } = useAuth();
  const { language, t } = useLanguage();
  const { toast, showConfirm } = useDialog();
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
  const [warehouses, setWarehouses] = useState([]);
  const [expandedRows, setExpandedRows] = useState({});
  const [sheetData, setSheetData] = useState(null);
  const [search, setSearch] = useState("");
  const [finalizeModal, setFinalizeModal] = useState(false);
  const [showSalesUploadModal, setShowSalesUploadModal] = useState(false);
  const [showUploadHistoryModal, setShowUploadHistoryModal] = useState(false);
  const [selectedDetailIdx, setSelectedDetailIdx] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const effectiveDate = isSuperAdmin ? selectedDate : todayStr;
  const isHistoryMode = Boolean(canViewHistory && historyDate);
  const queryDate = isHistoryMode ? historyDate : effectiveDate;
  const isDetailed = isAdminViewer && viewMode === "detailed";
  const canViewCrossWhDemand = isAdminViewer && Boolean(sheetData?.can_view_cross_warehouse_demand);
  const isConsolidated = sheetData?.is_consolidated || activeWarehouse?.id === "ALL" || activeWarehouse?.code === "ALL";
  const isAlreadyUploadedToday = Boolean(sheetData?.daily_sales_uploaded);
  const isSessionFinalized = sheetData?.session?.status === "INVENTORY_DONE";
  const canRevertDaily =
    !isConsolidated &&
    !isHistoryMode &&
    !isSessionFinalized &&
    isAlreadyUploadedToday &&
    Boolean(sheetData?.daily_sales_log?.id) &&
    ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code) &&
    (isSuperAdmin || effectiveDate === todayStr);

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
    const detailQs = isAdminViewer && viewMode === "detailed" ? "&include_details=true" : "";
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

  async function handleRevertSalesUpload() {
    const uploadLog = sheetData?.daily_sales_log;
    if (!uploadLog?.id) return;
    const targetWhId = sheetData?.session?.warehouse_id || activeWarehouse?.id;
    const targetWhName = sheetData?.session?.warehouse_name || activeWarehouse?.name || "";
    const { confirmed, value } = await showConfirm({
      tone: "danger",
      title: t("salesUpload.revertTitle", "Revert Last Sales Upload"),
      message: t(
        "salesUpload.revertDailyDesc",
        `Revert "${uploadLog.filename}" for ${targetWhName} on ${effectiveDate}? Sales will return to the prior state, mistaken auto-saved aliases from this file will be removed, and subsequent open days will recalculate automatically.`,
        { filename: uploadLog.filename, warehouse: targetWhName, date: effectiveDate }
      ),
      withInput: true,
      inputLabel: t("salesUpload.reversalReasonLabel", "Reversal Reason (Mandatory)"),
      inputPlaceholder: t("salesUpload.reversalReasonPlaceholder", "e.g., Wrong warehouse Excel uploaded by mistake..."),
      confirmLabel: t("salesUpload.confirmRevertBtn", "Revert Upload"),
    });
    if (!confirmed) return;
    const reason = (value || "").trim();
    if (reason.length < 3) {
      toast.error(t("salesUpload.reasonRequiredErr", "Please enter a clear reason (at least 3 characters)."));
      return;
    }
    try {
      const res = await apiRequest("/reconciliation/revert-sales-upload", "POST", {
        upload_id: uploadLog.id,
        warehouse_id: targetWhId,
        target_date: effectiveDate,
        reason,
      });
      toast.success(res.message || t("salesUpload.revertSuccess", "Sales upload reverted cleanly."));
      loadSheet();
    } catch (err) {
      toast.error(err.message || t("salesUpload.revertFailed", "Failed to revert sales upload."));
    }
  }

  async function handleUnlockSession() {
    const targetWhId = sheetData?.session?.warehouse_id || activeWarehouse?.id;
    const targetWhName = sheetData?.session?.warehouse_name || activeWarehouse?.name || "";
    const { confirmed, value } = await showConfirm({
      tone: "warning",
      title: t("reconciliation.unlockTitle", "Unlock Finalized Daily Session"),
      message: t(
        "reconciliation.unlockDesc",
        `Unlock the finalized Daily Book Stock session for ${targetWhName} on ${effectiveDate} so Super Admin can revert or replace the uploaded sales file?`,
        { warehouse: targetWhName, date: effectiveDate }
      ),
      withInput: true,
      inputLabel: t("reconciliation.unlockReasonLabel", "Audit Reason (Mandatory)"),
      inputPlaceholder: t("reconciliation.unlockReasonPlaceholder", "e.g., Need to replace wrong Dec 31 sales Excel..."),
      confirmLabel: t("reconciliation.confirmUnlockBtn", "Unlock Session"),
    });
    if (!confirmed) return;
    const reason = (value || "").trim();
    if (reason.length < 3) {
      toast.error(t("salesUpload.reasonRequiredErr", "Please enter a clear reason (at least 3 characters)."));
      return;
    }
    try {
      const res = await apiRequest("/reconciliation/unlock-session", "POST", {
        warehouse_id: targetWhId,
        target_date: effectiveDate,
        reason,
      });
      toast.success(res.message || t("reconciliation.unlockSuccess", "Daily session unlocked."));
      loadSheet();
    } catch (err) {
      toast.error(err.message || t("reconciliation.unlockFailed", "Failed to unlock session."));
    }
  }

  const records = sheetData?.records || [];
  const colFlags = computeDailyBookColumnFlags(records);

  const filterAndSortRecords = (list) =>
    [...(list || [])]
      .filter((r) => {
        const q = search.trim().toLowerCase();
        if (q) {
          const matchesSearch =
            (r.product_name || "").toLowerCase().includes(q) ||
            (r.sku || "").toLowerCase().includes(q);
          if (!matchesSearch) return false;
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

  const filteredRecords = filterAndSortRecords(records);

  const getWhColumnsFromRecords = (list) => {
    const firstWithBr = (list || []).find(
      (r) => Array.isArray(r.warehouse_breakdown) && r.warehouse_breakdown.length > 0
    );
    if (firstWithBr) {
      return firstWithBr.warehouse_breakdown.map((wb) => ({
        id: wb.warehouse_id,
        code: wb.warehouse_code,
        label: (wb.warehouse_name || wb.warehouse_code || "").split(" ")[0],
      }));
    }
    return [
      { id: 1, code: "MULEMBA", label: "Mulemba" },
      { id: 2, code: "PALANCA", label: "Palanca" },
      { id: 3, code: "LOBITO", label: "Lobito" },
    ];
  };

  const consolidatedWhColumns = getWhColumnsFromRecords(filteredRecords);

  const formatWarehouseBreakdownText = (r) => {
    if (isConsolidated && Array.isArray(r.warehouse_breakdown) && r.warehouse_breakdown.length > 0) {
      return r.warehouse_breakdown
        .map(
          (wb) =>
            `${wb.warehouse_code}: Stk ${wb.required_stock || 0} / Trf -${wb.transfers_qty || 0} / Sls ${wb.sales_qty || 0}`
        )
        .join(" | ");
    }
    if (!isConsolidated && Array.isArray(r.day_movements) && r.day_movements.length > 0) {
      return r.day_movements
        .map((mv) => `${mv.kind}${mv.doc ? `(${mv.doc})` : ""}: ${mv.direction === "IN" ? "+" : "-"}${mv.units}`)
        .join(" | ");
    }
    return "-";
  };

  const renderWarehouseBreakdownCell = (r) => {
    if (isConsolidated) {
      const brs = r.warehouse_breakdown || [];
      if (!brs.length) return <span className="text-slate-300 text-[11px]">—</span>;
      return (
        <div className="space-y-1">
          {brs.map((wb) => {
            const trf = wb.transfers_qty || 0;
            const arrIn = (wb.sea_arrivals_qty || 0) + (wb.air_arrivals_qty || 0) + (wb.internal_arrivals_qty || 0);
            const sls = wb.sales_qty || 0;
            const stk = wb.required_stock || 0;
            return (
              <div
                key={wb.warehouse_id}
                className="flex items-center justify-between gap-2 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-[10px] font-mono whitespace-nowrap"
              >
                <span className="font-bold text-slate-700">{(wb.warehouse_name || wb.warehouse_code || "").split(" ")[0]}</span>
                <div className="flex items-center gap-1.5">
                  {arrIn > 0 && <span className="text-emerald-700 font-bold">+{arrIn.toLocaleString()}</span>}
                  {trf > 0 && <span className="text-amber-700 font-bold">Trf:-{trf.toLocaleString()}</span>}
                  {sls > 0 && <span className="text-indigo-700">Sls:{sls.toLocaleString()}</span>}
                  <span className="text-slate-900 font-black">={stk.toLocaleString()}</span>
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    const moves = r.day_movements || [];
    const crossList = canViewCrossWhDemand ? (r.cross_warehouse_comparison || []) : [];
    const otherBranches = crossList.filter((cw) => !cw.is_current && ((cw.transfers_qty || 0) > 0 || (cw.required_stock || 0) > 0));
    if (moves.length === 0 && otherBranches.length === 0) {
      return <span className="text-slate-300 text-[11px]">—</span>;
    }
    return (
      <div className="space-y-1">
        {moves.map((mv, mIdx) => (
          <div
            key={mIdx}
            className="flex items-center justify-between gap-1.5 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-[10px] font-mono whitespace-nowrap"
          >
            <span className="text-slate-700 truncate max-w-[130px]" title={`${mv.kind} ${mv.ref || ""} ${mv.wh_name || mv.doc || ""}`}>
              {mv.kind === "TRANSFER_OUT"
                ? `→ ${(mv.wh_name || mv.doc || "").split(" ")[0]}`
                : mv.kind === "TRANSFER_IN"
                ? `← ${(mv.wh_name || mv.doc || "").split(" ")[0]}`
                : mv.ref || mv.kind}
            </span>
            <span className={`font-bold ${mv.direction === "IN" ? "text-emerald-700" : "text-amber-700"}`}>
              {mv.direction === "IN" ? `+${mv.units}` : `-${mv.units}`}
            </span>
          </div>
        ))}
        {otherBranches.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {otherBranches.map((cw) => (
              <span
                key={cw.warehouse_id}
                className="px-1.5 py-0.5 rounded bg-indigo-50/70 border border-indigo-200/80 text-[9px] font-mono text-indigo-800 whitespace-nowrap"
              >
                {(cw.warehouse_name || cw.warehouse_code || "").split(" ")[0]}: {(cw.required_stock || 0).toLocaleString()}
                {(cw.transfers_qty || 0) > 0 ? ` (Trf -${cw.transfers_qty})` : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  };

  const handleExportExcel = async () => {
    const scopeCode = isConsolidated ? "ALL" : (activeWarehouse?.code || "WH");
    const whId = activeWarehouse?.id || (isAdminViewer ? "ALL" : 1);
    const whName = isConsolidated
      ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)")
      : (activeWarehouse?.name || sheetData?.session?.warehouse_name || "Warehouse");
    const filename = isPt
      ? `Stock_Contabilistico_Diario_${scopeCode}_${queryDate}.xlsx`
      : `Daily_Book_Stock_${scopeCode}_${queryDate}.xlsx`;

    let detailedRows = isDetailed ? filteredRecords : null;
    let whColsForExport = consolidatedWhColumns;

    if (isAdminViewer && !isDetailed) {
      setExportingExcel(true);
      try {
        const histQs = isHistoryMode ? "&history_mode=true" : "";
        const detData = await apiRequest(
          `/reconciliation/sheet?target_date=${queryDate}&warehouse_id=${whId}${histQs}&include_details=true`
        );
        detailedRows = filterAndSortRecords(detData?.records || []);
        whColsForExport = getWhColumnsFromRecords(detailedRows);
      } catch (err) {
        toast.error(err.message || t("reconciliation.loadSheetError", "Failed to load sheet"));
        detailedRows = filteredRecords;
      } finally {
        setExportingExcel(false);
      }
    }

    exportDailyBookStockXlsx({
      filename,
      consolidatedRecords: filteredRecords,
      detailedRecords: detailedRows,
      flags: colFlags,
      warehouseName: whName,
      auditDate: queryDate,
      whColumns: whColsForExport,
      isAdminViewer,
      isConsolidatedScope: isConsolidated,
      formatSingleWhBreakdownFn: formatWarehouseBreakdownText,
      isPt,
    });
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
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3 lg:gap-4 w-full lg:h-full lg:min-h-0 lg:overflow-hidden print:h-auto print:overflow-visible print:p-0">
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
            !isHistoryMode &&
            !isSessionFinalized && (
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

          {canRevertDaily && (
            <button
              type="button"
              onClick={handleRevertSalesUpload}
              title={t("salesUpload.revertBtnTooltip", "Undo last sales upload for this date")}
              className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t("salesUpload.revertBtn", "Revert Upload")}</span>
            </button>
          )}

          {isSuperAdmin && !isConsolidated && !isHistoryMode && isSessionFinalized && (
            <button
              type="button"
              onClick={handleUnlockSession}
              className="px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{t("reconciliation.unlockBtn", "Unlock Day")}</span>
            </button>
          )}

          {!isConsolidated && (
            <button
              type="button"
              onClick={() => setShowUploadHistoryModal(true)}
              className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-indigo-600" />
              <span>{t("salesUpload.historyBtn", "Upload History")}</span>
            </button>
          )}

          <button
            type="button"
            disabled={exportingExcel || !filteredRecords.length}
            onClick={handleExportExcel}
            className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{exportingExcel ? t("common.loading", "Loading...") : t("reconciliation.exportExcelBtn", "Export Excel")}</span>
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
            !isHistoryMode &&
            !isSessionFinalized && (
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

      {/* Active Sales Upload Banner (Operational Mode) */}
      {!isConsolidated && !isHistoryMode && isAlreadyUploadedToday && sheetData?.daily_sales_log && (
        <div className="shrink-0 px-3.5 py-2 rounded-2xl bg-emerald-50/75 border border-emerald-200 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
            <span className="font-bold text-emerald-800 inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              {isPt ? "Excel de Vendas Aplicado:" : "Active Sales Excel:"}{" "}
              <strong className="font-mono">{sheetData.daily_sales_log.filename}</strong>
            </span>
            <span>
              <strong>{isPt ? "Unidades:" : "Units:"}</strong>{" "}
              {(sheetData.daily_sales_log.total_units_sold || 0).toLocaleString()}
            </span>
            <span>
              <strong>{isPt ? "Carregado por:" : "Uploaded by:"}</strong>{" "}
              {sheetData.daily_sales_log.uploaded_by} ({sheetData.daily_sales_log.created_at})
            </span>
          </div>
          {isSessionFinalized && isSuperAdmin && (
            <span className="text-[11px] font-semibold text-amber-800">
              {isPt
                ? "Dia finalizado — clique em 'Desbloquear Dia' para reverter ou substituir."
                : "Day finalized — click 'Unlock Day' to revert or replace."}
            </span>
          )}
        </div>
      )}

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

            {/* Consolidated vs Detailed View Mode Toggle (HQ Admin & Super Admin only) */}
            {isAdminViewer && (
              <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewMode("consolidated")}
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
                "Detailed View — Showing warehouse-wise stock, transfers, arrivals, and FEFO lot breakdown."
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
                <div className="pt-1">
                  {renderWarehouseBreakdownCell(r)}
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
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 left-0 bg-slate-50 z-30 w-32 border-r border-slate-200/70">
                  {t("reconciliation.colSku", "SKU")}
                </th>
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 bg-slate-50 z-20 min-w-52">
                  {t("reconciliation.colDescription", "Description & Pack")}
                </th>
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 bg-slate-50 z-20 text-right">
                  {t("reconciliation.colOpening", "Opening")}
                </th>
                {colFlags.showSea && (
                  <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right text-emerald-700 bg-emerald-50 z-20">
                    {t("reconciliation.colSeaArrival", "Sea Arrival")}
                  </th>
                )}
                {colFlags.showAir && (
                  <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right text-sky-700 bg-sky-50 z-20">
                    {t("reconciliation.colAirArrival", "Air Arrival")}
                  </th>
                )}
                {colFlags.showInternal && (
                  <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right text-teal-700 bg-teal-50 z-20">
                    {t("reconciliation.colInternalArrival", "Internal WH Arrivals")}
                  </th>
                )}
                {colFlags.showTransfers && (
                  <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right text-amber-700 bg-amber-50 z-20">
                    {t("reconciliation.colTransfers", "Transfers Out")}
                  </th>
                )}
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right bg-indigo-50 z-20 text-indigo-900 font-black">
                  {isDetailed
                    ? t("reconciliation.colOverallSales", "Overall Sales")
                    : t("reconciliation.colSalesReadOnly", "Sales")}
                </th>
                {isDetailed && isConsolidated && (
                  <th
                    colSpan={consolidatedWhColumns.length}
                    className="py-2 px-3 bg-indigo-50/95 text-center text-indigo-900 border-b border-indigo-200/80 border-x border-indigo-100 whitespace-nowrap"
                  >
                    {isPt ? "Vendas por Armazém" : "Warehouse Sales Breakdown"}
                  </th>
                )}
                {isDetailed && !isConsolidated && (
                  <th className="p-3 sticky top-0 bg-indigo-50/90 z-20 min-w-[225px] text-indigo-900">
                    {t("reconciliation.colWhBreakdown", "Warehouse Breakdown")}
                  </th>
                )}
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 text-right bg-slate-100 z-20 font-black text-slate-900">
                  {isDetailed
                    ? t("reconciliation.colOverallBookStock", "Overall Book Stock")
                    : t("reconciliation.colApprox", "Book Stock")}
                </th>
                {isDetailed && isConsolidated && (
                  <th
                    colSpan={consolidatedWhColumns.length}
                    className="py-2 px-3 bg-slate-100 text-center text-slate-800 border-b border-slate-200 border-x border-slate-200/80 whitespace-nowrap"
                  >
                    {isPt ? "Stock Contab. por Armazém" : "Warehouse Book Stock Breakdown"}
                  </th>
                )}
                <th rowSpan={isDetailed && isConsolidated ? 2 : 1} className="p-3 sticky top-0 bg-slate-50 z-20 min-w-[175px]">
                  {t("reconciliation.colExpiryFefo", "Expiry (FEFO)")}
                </th>
              </tr>
              {isDetailed && isConsolidated && (
                <tr className="border-b border-slate-200/90 text-[10px] font-bold uppercase tracking-wider">
                  {consolidatedWhColumns.map((wh) => (
                    <th
                      key={`sls-hdr-${wh.id}`}
                      className="py-1.5 px-3 text-right bg-indigo-50/60 text-indigo-800 border-x border-indigo-100/80 min-w-[82px] whitespace-nowrap"
                    >
                      {wh.label}
                    </th>
                  ))}
                  {consolidatedWhColumns.map((wh) => (
                    <th
                      key={`stk-hdr-${wh.id}`}
                      className="py-1.5 px-3 text-right bg-slate-50 text-slate-700 border-x border-slate-200/70 min-w-[88px] whitespace-nowrap"
                    >
                      {wh.label}
                    </th>
                  ))}
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {filteredRecords.map((r) => {
                const packSize = r.units_per_carton || 1;
                const transfersOut = r.transfers_qty || 0;
                const seaQty = r.sea_arrivals_qty || 0;
                const airQty = r.air_arrivals_qty || 0;
                const internalQty = r.internal_arrivals_qty || 0;
                const isRowExpanded = Boolean(expandedRows[r.record_id]);
                const totalCols =
                  6 +
                  (colFlags.showSea ? 1 : 0) +
                  (colFlags.showAir ? 1 : 0) +
                  (colFlags.showInternal ? 1 : 0) +
                  (colFlags.showTransfers ? 1 : 0) +
                  (isDetailed && !isConsolidated ? 1 : 0);
                return (
                  <React.Fragment key={r.record_id}>
                    <tr
                      onClick={() => {
                        if (isDetailed && !isConsolidated) {
                          setExpandedRows((prev) => ({ ...prev, [r.record_id]: !prev[r.record_id] }));
                        }
                      }}
                      className={`hover:bg-slate-50/80 transition-colors align-top ${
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
                      {colFlags.showSea && (
                        <td className="p-3 text-right font-mono font-bold text-emerald-700 bg-emerald-50/30">
                          {seaQty > 0 ? `+${seaQty.toLocaleString()}` : "0"}
                        </td>
                      )}

                      {/* Air Arrival */}
                      {colFlags.showAir && (
                        <td className="p-3 text-right font-mono font-bold text-sky-700 bg-sky-50/30">
                          {airQty > 0 ? `+${airQty.toLocaleString()}` : "0"}
                        </td>
                      )}

                      {/* Internal WH Arrivals */}
                      {colFlags.showInternal && (
                        <td className="p-3 text-right font-mono font-bold text-teal-700 bg-teal-50/30">
                          {internalQty > 0 ? `+${internalQty.toLocaleString()}` : "0"}
                        </td>
                      )}

                      {/* Transfers */}
                      {colFlags.showTransfers && (
                        <td className="p-3 text-right font-mono font-bold text-amber-700 bg-amber-50/30">
                          {transfersOut > 0 ? `-${transfersOut.toLocaleString()}` : "0"}
                        </td>
                      )}

                      {/* Sales (Read-only, updated via Daily Sales Excel) */}
                      <td className="p-3 text-right font-mono font-bold text-indigo-800 bg-indigo-50/30">
                        {(r.sales_qty || 0).toLocaleString()}
                      </td>

                      {/* Warehouse Sales Breakdown beside Sales (Consolidated Detailed View) */}
                      {isDetailed && isConsolidated && consolidatedWhColumns.map((wh) => {
                        const wb = (r.warehouse_breakdown || []).find((b) => b.warehouse_id === wh.id);
                        const sls = wb ? wb.sales_qty || 0 : 0;
                        return (
                          <td key={`sls-${wh.id}`} className="p-3 text-right font-mono bg-indigo-50/15 border-x border-indigo-100/50">
                            <span className={sls > 0 ? "font-bold text-indigo-800" : "text-slate-400"}>
                              {sls.toLocaleString()}
                            </span>
                          </td>
                        );
                      })}
                      {isDetailed && !isConsolidated && (
                        <td className="p-2.5 bg-indigo-50/15">
                          {renderWarehouseBreakdownCell(r)}
                        </td>
                      )}

                      {/* Book Stock Total */}
                      <td className="p-3 text-right font-mono font-black text-slate-900 bg-slate-50/80">
                        {(r.required_stock || 0).toLocaleString()}
                      </td>

                      {/* Warehouse Book Stock Breakdown beside Book Stock (Consolidated Detailed View) */}
                      {isDetailed && isConsolidated && consolidatedWhColumns.map((wh) => {
                        const wb = (r.warehouse_breakdown || []).find((b) => b.warehouse_id === wh.id);
                        const stk = wb ? wb.required_stock || 0 : 0;
                        const arrIn = wb
                          ? (wb.sea_arrivals_qty || 0) + (wb.air_arrivals_qty || 0) + (wb.internal_arrivals_qty || 0)
                          : 0;
                        const trf = wb ? wb.transfers_qty || 0 : 0;
                        return (
                          <td key={`stk-${wh.id}`} className="p-3 text-right font-mono bg-slate-50/40 border-x border-slate-200/50">
                            <div className={`font-bold ${stk > 0 ? "text-slate-900" : "text-slate-400"}`}>
                              {stk.toLocaleString()}
                            </div>
                            {(arrIn > 0 || trf > 0) && (
                              <div className="text-[9px] flex items-center justify-end gap-1 mt-0.5 whitespace-nowrap">
                                {arrIn > 0 && <span className="text-emerald-700 font-semibold">+{arrIn.toLocaleString()}</span>}
                                {trf > 0 && <span className="text-amber-700 font-semibold">-{trf.toLocaleString()}</span>}
                              </div>
                            )}
                          </td>
                        );
                      })}

                      {/* FEFO Expiry Lots */}
                      <td className="p-3">
                        <FefoExpiryBadges lots={r.expiry_lots} isPt={isPt} showCartons={isDetailed} />
                      </td>
                    </tr>

                    {/* Single-Warehouse Detailed Drawer Row (Lots, Today's Movements & Permission-Gated Cross-WH Comparison) */}
                    {isDetailed && !isConsolidated && isRowExpanded && (
                      <tr className="bg-indigo-50/35">
                        <td colSpan={totalCols} className="p-3 sm:p-4">
                          <div className={`grid grid-cols-1 ${canViewCrossWhDemand ? "lg:grid-cols-3" : "lg:grid-cols-2"} gap-3 text-xs`}>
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
                                        {mv.kind}: {mv.ref || mv.doc || "-"} {mv.wh_name ? `(${mv.wh_name.split(" ")[0]})` : ""} {mv.batch ? `[${mv.batch}]` : ""}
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

                            {/* Panel 3: Permission-gated Cross-Warehouse Transfers & Stock */}
                            {canViewCrossWhDemand && Array.isArray(r.cross_warehouse_comparison) && (
                              <div className="bg-white rounded-xl border border-indigo-200 p-3 space-y-2">
                                <div className="text-[11px] font-bold text-indigo-800">
                                  {t("reconciliation.crossWhComparisonTitle", "Cross-Warehouse Stock & Transfers")}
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
                                        {(cw.transfers_qty || 0) > 0 && (
                                          <span className="text-amber-700">Trf:-{cw.transfers_qty}</span>
                                        )}
                                        <span className="text-indigo-700">Sls:{cw.sales_qty || 0}</span>
                                        <span className="text-slate-900 font-bold">{(cw.required_stock || 0).toLocaleString()}u</span>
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
        warehouseId={sheetData?.session?.warehouse_id || activeWarehouse?.id || 1}
        warehouseName={sheetData?.session?.warehouse_name || activeWarehouse?.name || "Mulemba"}
        targetDate={effectiveDate}
        isAlreadyUploaded={isAlreadyUploadedToday}
        onSuccess={() => loadSheet()}
      />

      <SalesUploadHistoryModal
        isOpen={showUploadHistoryModal}
        onClose={() => setShowUploadHistoryModal(false)}
        uploadType="DAILY"
        warehouseId={sheetData?.session?.warehouse_id || activeWarehouse?.id || 1}
        warehouseName={sheetData?.session?.warehouse_name || activeWarehouse?.name || "Mulemba"}
        targetDate={queryDate}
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
              {colFlags.showSea && (
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[11px] font-bold text-emerald-700">
                    {t("reconciliation.colSeaArrival", "Sea Arrival")}
                  </div>
                  <div className="text-sm font-black text-emerald-800 font-mono">
                    +{(activeDetailRec.sea_arrivals_qty || 0).toLocaleString()}
                  </div>
                </div>
              )}
              {colFlags.showAir && (
                <div className="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200">
                  <div className="text-[11px] font-bold text-sky-700">
                    {t("reconciliation.colAirArrival", "Air Arrival")}
                  </div>
                  <div className="text-sm font-black text-sky-800 font-mono">
                    +{(activeDetailRec.air_arrivals_qty || 0).toLocaleString()}
                  </div>
                </div>
              )}
              {colFlags.showInternal && (
                <div className="p-2.5 rounded-xl bg-teal-50/70 border border-teal-200">
                  <div className="text-[11px] font-bold text-teal-700">
                    {t("reconciliation.colInternalArrival", "Internal WH Arrivals")}
                  </div>
                  <div className="text-sm font-black text-teal-800 font-mono">
                    +{(activeDetailRec.internal_arrivals_qty || 0).toLocaleString()}
                  </div>
                </div>
              )}
              {colFlags.showTransfers && (
                <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                  <div className="text-[11px] font-bold text-amber-700">
                    {t("reconciliation.colTransfers", "Transfers Out")}
                  </div>
                  <div className="text-sm font-black text-amber-800 font-mono">
                    -{(activeDetailRec.transfers_qty || 0).toLocaleString()}
                  </div>
                </div>
              )}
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
                {isConsolidated && Array.isArray(activeDetailRec.warehouse_breakdown) && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-700">
                      {t("reconciliation.colWhBreakdown", "Warehouse Breakdown")}
                    </div>
                    {activeDetailRec.warehouse_breakdown.map((wb) => (
                      <div key={wb.warehouse_id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-[11px]">
                        <div className="flex items-center justify-between font-bold text-slate-800">
                          <span>{wb.warehouse_name}</span>
                          <span className="font-mono text-indigo-700">{(wb.required_stock || 0).toLocaleString()} {t("common.units", "units")}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-slate-500 font-mono">
                          <span>Open:{wb.opening_stock || 0} | Trf:-{wb.transfers_qty || 0} | Sales:{wb.sales_qty || 0}</span>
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
                          <span className="font-mono text-slate-700 truncate">
                            {mv.kind}: {mv.ref || mv.doc || "-"} {mv.wh_name ? `(${mv.wh_name.split(" ")[0]})` : ""}
                          </span>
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
                      {t("reconciliation.crossWhComparisonTitle", "Cross-Warehouse Stock & Transfers")}
                    </div>
                    {activeDetailRec.cross_warehouse_comparison.map((cw) => (
                      <div key={cw.warehouse_id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-50/50 border border-indigo-200 text-[11px]">
                        <span className="font-bold text-slate-800 truncate">{cw.warehouse_name}</span>
                        <div className="flex items-center gap-2 font-mono shrink-0">
                          {(cw.transfers_qty || 0) > 0 && <span className="text-amber-700">Trf:-{cw.transfers_qty}</span>}
                          <span className="text-indigo-700">Sls:{cw.sales_qty || 0}</span>
                          <span className="font-bold text-slate-900">{(cw.required_stock || 0).toLocaleString()}u</span>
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
