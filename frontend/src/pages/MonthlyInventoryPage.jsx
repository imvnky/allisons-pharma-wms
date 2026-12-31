import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import SalesExcelUploadModal from "../components/SalesExcelUploadModal";
import SalesUploadHistoryModal from "../components/SalesUploadHistoryModal";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import { exportMonthlyPhysicalSheetXlsx } from "../utils/exportUtils";
import { formatShortDate, formatExpiryMonthYear, MonthYearInput } from "../components/FefoExpiryBadges";
import {
  ClipboardCheck,
  Play,
  Square,
  FileSpreadsheet,
  Download,
  RefreshCw,
  Building2,
  Lock,
  RotateCcw,
  Calendar,
  AlertTriangle,
  History,
  Edit3,
  Plus,
  Trash2,
  ChevronRight,
  X
} from "lucide-react";

function renderLotExpiryPills(lots = [], unitSuffix = "ctns", mode = "cartons") {
  if (!lots || lots.length === 0) {
    return <span className="text-slate-400 font-mono text-[11px]">—</span>;
  }
  return (
    <div className="flex flex-col gap-1">
      {lots.map((lt, idx) => {
        const qty = mode === "cartons" ? (lt.cartons ?? 0) : (lt.loose ?? 0);
        const isRect = lt.source === "RECTIFIED";
        return (
          <div
            key={`${lt.expiry_date || "none"}-${idx}`}
            className={`inline-flex items-center justify-between gap-2 px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold whitespace-nowrap ${
              isRect
                ? "bg-amber-50 text-amber-800 border-amber-300"
                : "bg-indigo-50 text-indigo-800 border-indigo-200"
            }`}
          >
            <span>{formatExpiryMonthYear(lt.expiry_date)}</span>
            <span className="opacity-85">
              {qty} {unitSuffix}
            </span>
          </div>
        );
      })}
    </div>
  );
}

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
  const { language, t } = useLanguage();
  const { toast, showConfirm } = useDialog();
  const isPt = language === "pt";
  const roleCode = user?.role?.code || "";
  const isSuperAdmin = roleCode === "SUPER_ADMIN";
  const canManageCycles = ["SUPER_ADMIN", "HQ_ADMIN"].includes(roleCode);
  const canUploadSales = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(roleCode);

  const canRectifyCycle = (cycle) => {
    if (!cycle) return false;
    if (cycle.status === "COMPLETED") return isSuperAdmin;
    return ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(roleCode);
  };

  const initialMonth = new Date().toISOString().slice(0, 7);
  const initialBounds = getMonthBounds(initialMonth);

  const [cycleStatus, setCycleStatus] = useState(null);
  const [periodStartDate, setPeriodStartDate] = useState(initialBounds.start);
  const [periodEndDate, setPeriodEndDate] = useState(initialBounds.end);
  const [historyFrom, setHistoryFrom] = useState("");
  const [historyTo, setHistoryTo] = useState("");
  const [selectedCycleId, setSelectedCycleId] = useState(null);
  const [sheetData, setSheetData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [showSalesModal, setShowSalesModal] = useState(false);
  const [showUploadHistoryModal, setShowUploadHistoryModal] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyMissingExpiry, setOnlyMissingExpiry] = useState(false);
  const [remarkDrafts, setRemarkDrafts] = useState({});
  const [savingRemarkId, setSavingRemarkId] = useState(null);
  const [rectifyItem, setRectifyItem] = useState(null);
  const [rectCartons, setRectCartons] = useState(0);
  const [rectLoose, setRectLoose] = useState(0);
  const [rectDisplay, setRectDisplay] = useState(0);
  const [rectCartonLots, setRectCartonLots] = useState([]);
  const [rectLooseLots, setRectLooseLots] = useState([]);
  const [rectReason, setRectReason] = useState("");
  const [rectifying, setRectifying] = useState(false);
  const [selectedDetailIdx, setSelectedDetailIdx] = useState(null);

  async function handleRevertMonthlySales() {
    if (!sheetData?.cycle?.id || !sheetData.cycle.monthly_sales_uploaded) return;
    const fname = sheetData.cycle.monthly_sales_filename || "Monthly Sales Excel";
    const { confirmed, value } = await showConfirm({
      tone: "danger",
      title: t("salesUpload.revertTitle", "Revert Last Sales Upload"),
      message: t(
        "salesUpload.revertMonthlyDesc",
        `Revert "${fname}" for ${sheetData.cycle.warehouse_name} (${sheetData.cycle.cycle_code})? Monthly sales will return to the prior state and mistaken auto-saved aliases from this upload will be removed.`,
        {
          filename: fname,
          warehouse: sheetData.cycle.warehouse_name,
          cycle: sheetData.cycle.cycle_code,
        }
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
      const res = await apiRequest(
        `/inventory-cycles/${sheetData.cycle.id}/revert-sales-upload`,
        "POST",
        { reason }
      );
      toast.success(res.message || t("salesUpload.revertSuccess", "Sales upload reverted cleanly."));
      loadStatus();
      loadCycleSheet(sheetData.cycle.id);
    } catch (err) {
      toast.error(err.message || t("salesUpload.revertFailed", "Failed to revert sales upload."));
    }
  }

  function openRectifyModal(it) {
    setRectifyItem(it);
    setRectCartons(it.carton_count || 0);
    setRectLoose(it.loose_count || 0);
    setRectDisplay(it.display_count || 0);
    setRectCartonLots(
      (it.carton_expiry_lots || []).length > 0
        ? it.carton_expiry_lots.map((l) => ({ expiry_date: l.expiry_date || "", cartons: l.cartons ?? 0 }))
        : [{ expiry_date: "", cartons: it.carton_count || 0 }]
    );
    setRectLooseLots(
      (it.loose_expiry_lots || []).length > 0
        ? it.loose_expiry_lots.map((l) => ({ expiry_date: l.expiry_date || "", loose: l.loose ?? 0 }))
        : it.loose_count > 0
        ? [{ expiry_date: "", loose: it.loose_count || 0 }]
        : []
    );
    setRectReason("");
  }

  async function handleSaveRectify(e) {
    e.preventDefault();
    if (!rectifyItem || !sheetData?.cycle?.id) return;
    if (!rectReason.trim() || rectReason.trim().length < 3) {
      toast.error(isPt ? "Introduza o motivo da retificação (mín. 3 caracteres)." : "Please provide a clear Rectification Reason (min 3 characters).");
      return;
    }

    const isMedicine = (rectifyItem.product_type || "Medicines") !== "Promotional Articles";
    const reqCartonExp = sheetData?.expiry_rules?.mandatory_expiry_carton ?? true;
    const reqLooseExp = sheetData?.expiry_rules?.mandatory_expiry_loose ?? true;
    const cCount = Math.max(0, parseInt(rectCartons, 10) || 0);
    const lCount = Math.max(0, parseInt(rectLoose, 10) || 0);
    const nonZeroCartonLots = rectCartonLots.filter((l) => (parseInt(l.cartons, 10) || 0) > 0);
    const nonZeroLooseLots = rectLooseLots.filter((l) => (parseInt(l.loose, 10) || 0) > 0);

    if (isMedicine && cCount > 0) {
      if (reqCartonExp && (nonZeroCartonLots.length === 0 || nonZeroCartonLots.some((l) => !l.expiry_date))) {
        toast.error(
          isPt
            ? "A data de validade é obrigatória ao retificar caixas para medicamentos."
            : "Expiry date is mandatory for all non-zero carton lots on medicines."
        );
        return;
      }
      const cLotSum = nonZeroCartonLots.reduce((s, l) => s + (parseInt(l.cartons, 10) || 0), 0);
      if (nonZeroCartonLots.length > 0 && cLotSum !== cCount) {
        toast.error(
          isPt
            ? `A soma dos lotes de validade (${cLotSum} cx) deve corresponder ao total de caixas (${cCount} cx).`
            : `Sum of carton expiry lots (${cLotSum} ctns) must equal total Cartons (${cCount} ctns).`
        );
        return;
      }
    }
    if (isMedicine && lCount > 0) {
      if (reqLooseExp && (nonZeroLooseLots.length === 0 || nonZeroLooseLots.some((l) => !l.expiry_date))) {
        toast.error(
          isPt
            ? "A data de validade é obrigatória ao retificar unidades soltas para medicamentos."
            : "Expiry date is mandatory for all non-zero loose lots on medicines."
        );
        return;
      }
      const lLotSum = nonZeroLooseLots.reduce((s, l) => s + (parseInt(l.loose, 10) || 0), 0);
      if (nonZeroLooseLots.length > 0 && lLotSum !== lCount) {
        toast.error(
          isPt
            ? `A soma dos lotes de unidades soltas (${lLotSum}) deve corresponder ao total solto (${lCount}).`
            : `Sum of loose expiry lots (${lLotSum} pcs) must equal total Loose Units (${lCount} pcs).`
        );
        return;
      }
    }

    setRectifying(true);
    try {
      await apiRequest(
        `/inventory-cycles/${sheetData.cycle.id}/items/${rectifyItem.item_id}/rectify`,
        "POST",
        {
          carton_count: cCount,
          loose_count: lCount,
          display_count: Math.max(0, parseInt(rectDisplay, 10) || 0),
          carton_lots:
            cCount === 0
              ? []
              : rectCartonLots
                  .filter((l) => (parseInt(l.cartons, 10) || 0) > 0 || (!isMedicine && l.expiry_date))
                  .map((l) => ({ expiry_date: l.expiry_date || null, cartons: parseInt(l.cartons, 10) || 0 })),
          loose_lots:
            lCount === 0
              ? []
              : rectLooseLots
                  .filter((l) => (parseInt(l.loose, 10) || 0) > 0 || (!isMedicine && l.expiry_date))
                  .map((l) => ({ expiry_date: l.expiry_date || null, loose: parseInt(l.loose, 10) || 0 })),
          reason: rectReason.trim(),
        }
      );
      setRectifyItem(null);
      toast.success(isPt ? "Retificação guardada." : "Rectification saved successfully.");
      await loadCycleSheet(sheetData.cycle.id);
    } catch (err) {
      toast.error((isPt ? "Erro ao retificar: " : "Rectification error: ") + err.message);
    } finally {
      setRectifying(false);
    }
  }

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

  useEffect(() => {
    if (sheetData?.items) {
      const init = {};
      for (const it of sheetData.items) {
        init[it.item_id] = it.remarks || "";
      }
      setRemarkDrafts(init);
    }
  }, [sheetData]);

  async function handleSaveRemark(it) {
    if (!sheetData?.cycle?.id || !canRectifyCycle(sheetData.cycle)) return;
    const draft = (remarkDrafts[it.item_id] ?? "").trim();
    const existing = (it.remarks || "").trim();
    if (draft === existing) return;
    setSavingRemarkId(it.item_id);
    try {
      const res = await apiRequest(
        `/inventory-cycles/${sheetData.cycle.id}/items/${it.item_id}/remarks`,
        "PUT",
        { remarks: draft }
      );
      setSheetData((prev) =>
        prev
          ? {
              ...prev,
              items: (prev.items || []).map((row) =>
                row.item_id === it.item_id ? { ...row, remarks: res.remarks || "" } : row
              ),
            }
          : prev
      );
      toast.success(isPt ? "Observação guardada." : "Remark saved.");
    } catch (err) {
      toast.error((isPt ? "Erro ao guardar observação: " : "Failed to save remark: ") + err.message);
    } finally {
      setSavingRemarkId(null);
    }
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
      toast.error(isPt ? "A data final deve ser posterior à data inicial." : "Period end date cannot be earlier than start date.");
      return;
    }
    const derivedMonth = (periodEndDate || periodStartDate || new Date().toISOString().slice(0, 10)).slice(0, 7);
    const scopeLabel = warehouseId
      ? isPt
        ? "este armazém"
        : "this warehouse"
      : isPt
      ? "TODOS os armazéns"
      : "ALL warehouses";
    const rangeLabel = periodStartDate && periodEndDate ? ` (${periodStartDate} → ${periodEndDate})` : "";
    const ok = await showConfirm({
      title: isPt ? "Iniciar Inventário Físico Mensal" : "Start Monthly Physical Inventory",
      message: isPt
        ? `Iniciar o Inventário Físico Mensal para ${scopeLabel} (${derivedMonth})${rangeLabel}?\n\nEsta ação irá desbloquear a Contagem no Terreno para o pessoal do armazém.`
        : `Start Monthly Physical Inventory for ${scopeLabel} (${derivedMonth})${rangeLabel}?\n\nThis will unlock Floor Counting for warehouse staff.`,
      tone: "success",
      confirmLabel: isPt ? "Iniciar Inventário" : "Start Inventory",
    });
    if (!ok) {
      return;
    }
    setToggling(true);
    try {
      const res = await apiRequest("/inventory-cycles/start", "POST", {
        warehouse_id: warehouseId,
        cycle_month: derivedMonth,
        period_start_date: periodStartDate || null,
        period_end_date: periodEndDate || null,
      });
      toast.success(
        res.message ||
          (isPt ? "Inventário Físico Mensal iniciado!" : "Monthly Physical Inventory started!")
      );
      await loadStatus();
    } catch (err) {
      toast.error((isPt ? "Falha ao iniciar inventário: " : "Failed to start inventory: ") + err.message);
    } finally {
      setToggling(false);
    }
  }

  async function handleStopInventory(warehouseId = null, stopAll = false) {
    const scopeLabel = stopAll
      ? isPt
        ? "TODOS os armazéns ativos"
        : "ALL active warehouses"
      : isPt
      ? "este armazém"
      : "this warehouse";
    const missingCnt =
      sheetData && (stopAll || !warehouseId || sheetData.cycle?.warehouse_id === warehouseId)
        ? sheetData.missing_expiry_count || 0
        : 0;
    const warnNote =
      missingCnt > 0
        ? isPt
          ? `\n\nAviso: ${missingCnt} medicamento(s) contado(s) na folha ativa ainda têm Validade em Falta (pode atribuir via Retificar agora ou mais tarde).`
          : `\n\nWarning: ${missingCnt} counted medicine(s) on the active sheet still have Missing Expiry dates (you can assign them via Rectify now or later).`
        : "";
    const ok = await showConfirm({
      title: isPt ? "Finalizar Inventário Físico Mensal" : "Stop & Finalize Monthly Inventory",
      message: isPt
        ? `Parar e finalizar o Inventário Físico Mensal para ${scopeLabel}?\n\nEsta ação irá bloquear a Contagem no Terreno e redefinir o Stock Contabilístico Diário para o Estoque Físico verificado.${warnNote}`
        : `Stop & Finalize Monthly Physical Inventory for ${scopeLabel}?\n\nThis will lock Floor Counting and reset the Daily Book Stock baseline to the verified Physical Stock.${warnNote}`,
      tone: "danger",
      confirmLabel: isPt ? "Parar e Finalizar" : "Stop & Finalize",
    });
    if (!ok) {
      return;
    }
    setToggling(true);
    try {
      const res = await apiRequest("/inventory-cycles/stop", "POST", {
        warehouse_id: warehouseId,
        stop_all: stopAll,
      });
      toast.success(
        res.message ||
          (isPt
            ? "Inventário Físico Mensal parado e finalizado!"
            : "Monthly Physical Inventory stopped & finalized!")
      );
      await loadStatus();
      if (selectedCycleId) loadCycleSheet(selectedCycleId);
    } catch (err) {
      toast.error((isPt ? "Falha ao parar inventário: " : "Failed to stop inventory: ") + err.message);
    } finally {
      setToggling(false);
    }
  }

  const missingExpiryCount =
    sheetData?.missing_expiry_count ?? (sheetData?.items || []).filter((it) => it.has_missing_expiry).length;

  const filteredItems = (sheetData?.items || [])
    .filter((it) => {
      if (onlyMissingExpiry && !it.has_missing_expiry) return false;
      if (!search) return true;
      const t = search.toLowerCase();
      return (
        (it.product_name || "").toLowerCase().includes(t) ||
        (it.sku || "").toLowerCase().includes(t) ||
        (it.category || "").toLowerCase().includes(t)
      );
    })
    .sort((a, b) =>
      (a.product_name || "").localeCompare(b.product_name || "", undefined, { sensitivity: "base" }) ||
      (a.sku || "").localeCompare(b.sku || "")
    );

  const activeMonthlyDetail =
    selectedDetailIdx !== null && filteredItems[selectedDetailIdx]
      ? filteredItems[selectedDetailIdx]
      : null;

  return (
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3.5 lg:gap-5 w-full lg:h-full lg:min-h-0 lg:overflow-hidden font-sans">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-indigo-600" />
              <span>{t("monthlyInventory.title", isPt ? "Inventário Físico Mensal" : "Monthly Physical Inventory")}</span>
            </h1>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                cycleStatus?.any_active
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
            >
              {cycleStatus?.any_active
                ? isPt
                  ? "CICLO ATIVO"
                  : "CYCLE ACTIVE"
                : isPt
                ? "CICLO FECHADO"
                : "CYCLE CLOSED"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isPt
              ? "Auditoria física mensal de armazém controlada por Super Admin / Admin HQ, com reconciliação de Vendas Mensais via Excel."
              : "Once-a-month physical warehouse audit controlled by Super Admin / HQ Admin toggle, with Monthly Sales Excel reconciliation."}
          </p>
        </div>

        {canManageCycles && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 sm:px-3 py-1.5 shadow-2xs text-[11px] max-w-full">
              <Calendar className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span className="font-bold text-slate-500">{isPt ? "Período:" : "Period:"}</span>
              <input
                type="date"
                value={periodStartDate}
                onChange={(e) => setPeriodStartDate(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none bg-transparent cursor-pointer"
              />
              <span className="text-slate-400">→</span>
              <input
                type="date"
                value={periodEndDate}
                onChange={(e) => setPeriodEndDate(e.target.value)}
                className="font-mono font-bold text-slate-800 focus:outline-none bg-transparent cursor-pointer"
              />
            </div>
            <button
              disabled={toggling}
              onClick={() => handleStartInventory(null)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{t("monthlyInventory.startAllWarehouses", "Start All Warehouses")}</span>
            </button>
            {cycleStatus?.any_active && (
              <button
                disabled={toggling}
                onClick={() => handleStopInventory(null, true)}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>{t("monthlyInventory.stopAllWarehouses", "Stop All Warehouses")}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Scrollable Body below fixed header */}
      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-6 pr-0.5">
      {/* Per-Warehouse Toggle Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {loading ? (
          <div className="col-span-3 bento-card p-6 text-center text-xs text-slate-400">
            <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-600" />
            {t("monthlyInventory.loadingCycles", "Loading warehouse inventory cycles...")}
          </div>
        ) : (
          cycleStatus?.warehouses?.map((wh) => {
            const targetCycleId = wh.is_active ? wh.active_cycle?.id : wh.last_completed?.id;
            const isSelected = Boolean(
              targetCycleId &&
                (selectedCycleId === targetCycleId || sheetData?.cycle?.warehouse_id === wh.warehouse_id)
            );
            return (
              <div
                key={wh.warehouse_id}
                onClick={() => {
                  if (targetCycleId) setSelectedCycleId(targetCycleId);
                }}
                role={targetCycleId ? "button" : undefined}
                tabIndex={targetCycleId ? 0 : undefined}
                onKeyDown={(e) => {
                  if (targetCycleId && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setSelectedCycleId(targetCycleId);
                  }
                }}
                className={`bento-card p-4 space-y-3 border-l-4 transition-all duration-200 ${
                  wh.is_active ? "border-l-emerald-500" : "border-l-slate-300"
                } ${
                  targetCycleId ? "cursor-pointer hover:shadow-md hover:-translate-y-0.5" : ""
                } ${
                  isSelected
                    ? "ring-2 ring-indigo-500 border-indigo-400 bg-indigo-50/25 shadow-md"
                    : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-black text-slate-900 flex items-center gap-1.5 flex-wrap">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>{wh.warehouse_name}</span>
                      {isSelected && (
                        <span className="px-1.5 py-0.5 rounded-md bg-indigo-600 text-white text-[9px] font-bold uppercase tracking-wider">
                          {t("monthlyInventory.viewingBadge", "Viewing")}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      {wh.is_active
                        ? wh.active_cycle?.cycle_code
                        : wh.last_completed
                        ? `${isPt ? "Último" : "Last"}: ${wh.last_completed.cycle_code}`
                        : t("monthlyInventory.noCyclesYet", "No cycles yet")}
                    </div>
                    {(wh.active_cycle?.period_start_date || wh.last_completed?.period_start_date) && (
                      <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                        {formatShortDate((wh.active_cycle || wh.last_completed).period_start_date)} → {formatShortDate((wh.active_cycle || wh.last_completed).period_end_date)}
                      </div>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                      wh.is_active
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-slate-100 text-slate-600 border-slate-200"
                    }`}
                  >
                    {wh.is_active ? (isPt ? "ABERTO" : "OPEN") : (isPt ? "FECHADO" : "CLOSED")}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-wrap">
                  {wh.is_active ? (
                    <>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedCycleId(wh.active_cycle.id);
                        }}
                        className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                      >
                        {t("monthlyInventory.viewActiveSheet", "View Active Sheet")} →
                      </button>
                      {canManageCycles && (
                        <button
                          type="button"
                          disabled={toggling}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStopInventory(wh.warehouse_id, false);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Square className="w-3 h-3" />
                          <span>{t("monthlyInventory.stopInventory", "Stop Inventory")}</span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {wh.last_completed ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCycleId(wh.last_completed.id);
                          }}
                          className="text-[11px] font-bold text-indigo-600 hover:underline cursor-pointer"
                        >
                          {t("monthlyInventory.viewLastSheet", "View Last Sheet")} →
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400 flex items-center gap-1">
                          <Lock className="w-3 h-3" />
                          {t("monthlyInventory.floorCountingLocked", "Floor counting locked")}
                        </span>
                      )}
                      {canManageCycles && (
                        <button
                          type="button"
                          disabled={toggling}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStartInventory(wh.warehouse_id);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          <span>{t("monthlyInventory.startInventory", "Start Inventory")}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Prominent Cycle Switcher & History Bar (Right below Warehouse Cards for instant discoverability) */}
      {cycleStatus && (
        <div className="bento-card p-3.5 sm:p-4 space-y-2.5 border border-indigo-100 bg-linear-to-r from-slate-50/80 via-white to-indigo-50/40">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <History className="w-4 h-4 text-indigo-600" />
                <span>{isPt ? "Histórico de Ciclos de Inventário Mensal" : "Monthly Inventory Cycle History"}</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t("monthlyInventory.switchPrompt", "Click a warehouse card above or choose any cycle below to switch sheets.")}
              </p>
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
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-all ${
                    selectedCycleId === c.id
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-xs scale-[1.01]"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-indigo-50/60 hover:border-indigo-300"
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
            <div className="text-xs text-slate-400 py-1">
              {isPt ? "Nenhum ciclo encontrado para este intervalo de datas." : "No cycles found for the selected date range."}
            </div>
          )}
        </div>
      )}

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
                  <span className="text-amber-700 font-semibold">
                    {isPt ? "Ainda não carregado" : "Not uploaded yet"}
                  </span>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              {(missingExpiryCount > 0 || onlyMissingExpiry) && (
                <button
                  type="button"
                  onClick={() => setOnlyMissingExpiry((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    onlyMissingExpiry
                      ? "bg-amber-600 text-white border-amber-700 shadow-xs"
                      : "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>
                    {t("monthly.missingExpiryFilter", isPt ? "Sem Validade" : "Missing Expiry")} ({missingExpiryCount})
                  </span>
                </button>
              )}
              <input
                type="text"
                placeholder={t("monthlyInventory.searchPlaceholder", "Search SKU or product...")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="px-3 py-1.5 border border-slate-200 rounded-xl text-xs bg-slate-50 focus:bg-white w-full sm:w-56"
              />
              <button
                type="button"
                onClick={() =>
                  exportMonthlyPhysicalSheetXlsx(
                    {
                      ...sheetData,
                      items: (sheetData.items || []).map((it) => ({
                        ...it,
                        remarks: remarkDrafts[it.item_id] ?? it.remarks ?? "",
                      })),
                    },
                    {
                      warehouseName: sheetData.cycle.warehouse_name,
                      isPt,
                    }
                  )
                }
                className="px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t("monthlyInventory.exportExcelBtn", "Export Excel")}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUploadHistoryModal(true)}
                className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <History className="w-3.5 h-3.5 text-indigo-600" />
                <span>{t("salesUpload.historyBtn", "Upload History")}</span>
              </button>
              {canUploadSales && sheetData.cycle.status === "ACTIVE" && sheetData.cycle.monthly_sales_uploaded && (
                <button
                  type="button"
                  onClick={handleRevertMonthlySales}
                  className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t("salesUpload.revertBtn", "Revert Upload")}</span>
                </button>
              )}
              {canUploadSales && sheetData.cycle.status === "ACTIVE" && (
                <button
                  onClick={() => setShowSalesModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{t("monthlyInventory.uploadSalesExcel", "Upload Monthly Sales Excel")}</span>
                </button>
              )}
            </div>
          </div>

          {/* Mobile & Portrait Tablet SKU Cards (< 1024px) */}
          <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredItems.map((it, idx) => (
              <div
                key={it.item_id}
                onClick={() => setSelectedDetailIdx(idx)}
                className={`bento-card p-3.5 space-y-2.5 cursor-pointer hover:border-indigo-300 transition-colors ${
                  it.has_missing_expiry ? "border-amber-300" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-black text-slate-900 leading-snug break-words">
                      {it.product_name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                      {it.sku} • {it.units_per_carton}/ctn
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-xs font-black font-mono border shrink-0 ${
                      it.variance === 0
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : it.variance < 0
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : "bg-amber-50 text-amber-700 border-amber-200"
                    }`}
                  >
                    {it.variance > 0 ? `+${it.variance}` : it.variance}
                  </span>
                </div>

                {(it.has_missing_expiry || it.is_rectified) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {it.has_missing_expiry && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 text-amber-700" />
                        <span>{t("monthly.missingExpiryBadge", isPt ? "Sem Validade" : "Missing Expiry")}</span>
                      </span>
                    )}
                    {it.is_rectified && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[10px] font-black">
                        {t("monthly.rectifiedByPrefix", "Rectified by:")} {it.rectified_by_name || "Admin"}
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono">
                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                      {isPt ? "Livro" : "Book"}: <strong>{it.book_stock.toLocaleString()}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-800">
                      {isPt ? "Físico" : "Phys"}: <strong>{it.physical_stock.toLocaleString()}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-600">
                      {it.carton_count}c / {it.loose_count}l / {it.display_count}d
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {canRectifyCycle(sheetData.cycle) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openRectifyModal(it);
                        }}
                        className="px-2 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{t("monthly.rectifyBtn", "Rectify")}</span>
                      </button>
                    )}
                    <ChevronRight className="w-4 h-4 text-indigo-500" />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop 16-column Monthly Sheet Table (>= 1024px) */}
          <div className="hidden lg:block bento-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-3">{isPt ? "Produto" : "Product"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Inicial" : "Opening"}</th>
                    <th className="py-3 px-3 text-right text-emerald-700">{isPt ? "Mar" : "Sea Arrival"}</th>
                    <th className="py-3 px-3 text-right text-sky-700">{isPt ? "Ar" : "Air Arrival"}</th>
                    <th className="py-3 px-3 text-right text-teal-700">{isPt ? "Ent. Internas" : "Internal WH Arrivals"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Saídas" : "Month Out"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Vendas Mês" : "Monthly Sales"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Livro (Book)" : "Book Stock"}</th>
                    <th className="py-3 px-3 text-center">{isPt ? "Caixas" : "Cartons"}</th>
                    <th className="py-3 px-3 min-w-[140px]">{isPt ? "Validade" : "Expiry"}</th>
                    <th className="py-3 px-3 text-center">{isPt ? "Soltos" : "Loose"}</th>
                    <th className="py-3 px-3 min-w-[140px]">{isPt ? "Validade" : "Expiry"}</th>
                    <th className="py-3 px-3 text-center">{isPt ? "Vitrine" : "Display"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Físico" : "Physical"}</th>
                    <th className="py-3 px-3 text-right">{isPt ? "Diferença" : "Variance"}</th>
                    <th className="py-3 px-3 min-w-[165px]">{t("monthlyInventory.remarksCol", "Remarks")}</th>
                    {canRectifyCycle(sheetData.cycle) && (
                      <th className="py-3 px-3 text-right">{t("common.actions", "Actions")}</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredItems.map((it) => (
                    <tr key={it.item_id} className="hover:bg-slate-50/60 align-top">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900">{it.product_name}</span>
                          {it.has_missing_expiry && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[9px] font-black inline-flex items-center gap-1 whitespace-nowrap">
                              <AlertTriangle className="w-2.5 h-2.5 text-amber-700" />
                              <span>{t("monthly.missingExpiryBadge", isPt ? "Sem Validade" : "Missing Expiry")}</span>
                            </span>
                          )}
                          {it.is_rectified && (
                            <span
                              title={it.rectified_reason ? `${it.rectified_by_name}: ${it.rectified_reason}` : undefined}
                              className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[9px] font-black whitespace-nowrap"
                            >
                              {t("monthly.rectifiedByPrefix", "Rectified by:")} {it.rectified_by_name || "Admin"}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {it.sku} • {it.units_per_carton}/ctn
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{it.opening_stock.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-700">+{Number(it.sea_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-sky-700">+{Number(it.air_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-teal-700">+{Number(it.internal_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-700">-{it.transfers_qty.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">{it.sales_qty.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">{it.book_stock.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">{it.carton_count}</td>
                      <td className="py-2.5 px-3">
                        {renderLotExpiryPills(it.carton_expiry_lots, isPt ? "cxs" : "ctns", "cartons")}
                      </td>
                      <td className="py-2.5 px-3 text-center font-mono font-bold">{it.loose_count}</td>
                      <td className="py-2.5 px-3">
                        {renderLotExpiryPills(it.loose_expiry_lots, isPt ? "un" : "pcs", "loose")}
                      </td>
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
                      <td className="py-2 px-3">
                        <input
                          type="text"
                          disabled={!canRectifyCycle(sheetData.cycle) || savingRemarkId === it.item_id}
                          placeholder={t("monthlyInventory.remarksPlaceholder", "Add audit remark...")}
                          value={remarkDrafts[it.item_id] ?? it.remarks ?? ""}
                          onChange={(e) =>
                            setRemarkDrafts((prev) => ({ ...prev, [it.item_id]: e.target.value }))
                          }
                          onBlur={() => handleSaveRemark(it)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleSaveRemark(it);
                              e.currentTarget.blur();
                            }
                          }}
                          className="w-full min-w-[140px] px-2.5 py-1 border border-slate-200 rounded-lg text-[11px] bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-400 disabled:bg-slate-100 disabled:text-slate-500"
                        />
                      </td>
                      {canRectifyCycle(sheetData.cycle) && (
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => openRectifyModal(it)}
                            className="px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>{t("monthly.rectifyBtn", "Rectify")}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Close Scrollable Body Wrapper */}
      </div>

      {/* Monthly Sales Excel Upload Modal */}
      {sheetData && (
        <>
          <SalesExcelUploadModal
            isOpen={showSalesModal}
            onClose={() => setShowSalesModal(false)}
            mode="MONTHLY"
            warehouseId={sheetData.cycle.warehouse_id}
            warehouseName={sheetData.cycle.warehouse_name}
            cycleId={sheetData.cycle.id}
            cycleCode={sheetData.cycle.cycle_code}
            isAlreadyUploaded={Boolean(sheetData.cycle.monthly_sales_uploaded)}
            onSuccess={() => {
              loadStatus();
              loadCycleSheet(sheetData.cycle.id);
            }}
          />
          <SalesUploadHistoryModal
            isOpen={showUploadHistoryModal}
            onClose={() => setShowUploadHistoryModal(false)}
            uploadType="MONTHLY"
            warehouseId={sheetData.cycle.warehouse_id}
            warehouseName={sheetData.cycle.warehouse_name}
            cycleId={sheetData.cycle.id}
            cycleCode={sheetData.cycle.cycle_code}
          />
        </>
      )}

      {/* Monthly Physical Inventory Rectification Modal */}
      {rectifyItem && createPortal(
        <div
          onClick={() => !rectifying && setRectifyItem(null)}
          className="fixed inset-0 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-[10004] overflow-y-auto"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveRectify}
            className="bento-card max-w-2xl w-full rounded-t-3xl rounded-b-none sm:rounded-2xl p-4 sm:p-6 space-y-4 shadow-2xl my-auto max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto text-xs pb-safe sm:pb-6"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Edit3 className="w-4 h-4 text-amber-600" />
                  <span>{t("monthly.rectifyModalTitle", "Rectify Physical Count & Expiry")}</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  <strong>{rectifyItem.product_name}</strong> ({rectifyItem.sku}) • {rectifyItem.units_per_carton}/ctn
                </p>
              </div>
              <button
                type="button"
                disabled={rectifying}
                onClick={() => setRectifyItem(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t("common.cartons", "Cartons")}
                </label>
                <input
                  type="number"
                  min="0"
                  value={rectCartons}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRectCartons(val);
                    const num = Math.max(0, parseInt(val, 10) || 0);
                    setRectCartonLots((prev) =>
                      prev.length === 0 && num > 0
                        ? [{ expiry_date: "", cartons: num }]
                        : prev.length === 1
                        ? [{ ...prev[0], cartons: num }]
                        : prev
                    );
                  }}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-xl font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t("monthly.looseCol", "Loose Units")}
                </label>
                <input
                  type="number"
                  min="0"
                  value={rectLoose}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRectLoose(val);
                    const num = Math.max(0, parseInt(val, 10) || 0);
                    setRectLooseLots((prev) =>
                      prev.length === 0 && num > 0
                        ? [{ expiry_date: "", loose: num }]
                        : prev.length === 1
                        ? [{ ...prev[0], loose: num }]
                        : prev
                    );
                  }}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-xl font-mono font-bold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  {t("monthly.displayCol", "Display Units")}
                </label>
                <input
                  type="number"
                  min="0"
                  value={rectDisplay}
                  onChange={(e) => setRectDisplay(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-200 rounded-xl font-mono font-bold"
                />
              </div>
            </div>

            {/* Carton Expiry Lots */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">
                  {t("monthly.cartonExpiryLots", "Carton Expiry Lots")}
                  {(rectifyItem.product_type || "Medicines") !== "Promotional Articles" && (parseInt(rectCartons, 10) || 0) > 0 && (
                    <span className="text-rose-500 ml-1">*</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setRectCartonLots((prev) => [...prev, { expiry_date: "", cartons: 0 }])}
                  className="text-[11px] font-bold text-indigo-700 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t("openingStock.addAnotherExpiry", "Add lot")}</span>
                </button>
              </div>
              {rectCartonLots.map((lt, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <MonthYearInput
                    value={lt.expiry_date || ""}
                    highlightRequired={
                      (rectifyItem.product_type || "Medicines") !== "Promotional Articles" &&
                      (parseInt(lt.cartons, 10) || 0) > 0
                    }
                    onChange={(val) =>
                      setRectCartonLots((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, expiry_date: val } : r))
                      )
                    }
                  />
                  <input
                    type="number"
                    min="0"
                    placeholder={isPt ? "Caixas" : "Cartons"}
                    value={lt.cartons}
                    onChange={(e) => {
                      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                      setRectCartonLots((prev) => {
                        const next = prev.map((r, i) => (i === idx ? { ...r, cartons: val } : r));
                        setRectCartons(next.reduce((s, r) => s + (parseInt(r.cartons, 10) || 0), 0));
                        return next;
                      });
                    }}
                    className="w-28 px-2.5 py-1 border border-slate-200 rounded-lg bg-white font-mono font-bold text-right"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setRectCartonLots((prev) => {
                        const next = prev.filter((_, i) => i !== idx);
                        setRectCartons(next.reduce((s, r) => s + (parseInt(r.cartons, 10) || 0), 0));
                        return next;
                      })
                    }
                    className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Loose Expiry Lots */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-800">
                  {t("monthly.looseExpiryLots", "Loose Expiry Lots")}
                  {(rectifyItem.product_type || "Medicines") !== "Promotional Articles" && (parseInt(rectLoose, 10) || 0) > 0 && (
                    <span className="text-rose-500 ml-1">*</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setRectLooseLots((prev) => [...prev, { expiry_date: "", loose: 0 }])}
                  className="text-[11px] font-bold text-indigo-700 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t("openingStock.addAnotherExpiry", "Add lot")}</span>
                </button>
              </div>
              {rectLooseLots.length === 0 ? (
                <div className="text-[11px] text-slate-400">
                  {isPt ? "Nenhum lote de validade solta adicionado." : "No loose expiry lots added."}
                </div>
              ) : (
                rectLooseLots.map((lt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <MonthYearInput
                      value={lt.expiry_date || ""}
                      highlightRequired={
                        (rectifyItem.product_type || "Medicines") !== "Promotional Articles" &&
                        (parseInt(lt.loose, 10) || 0) > 0
                      }
                      onChange={(val) =>
                        setRectLooseLots((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, expiry_date: val } : r))
                        )
                      }
                    />
                    <input
                      type="number"
                      min="0"
                      placeholder={isPt ? "Unid. soltas" : "Loose pcs"}
                      value={lt.loose}
                      onChange={(e) => {
                        const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                        setRectLooseLots((prev) => {
                          const next = prev.map((r, i) => (i === idx ? { ...r, loose: val } : r));
                          setRectLoose(next.reduce((s, r) => s + (parseInt(r.loose, 10) || 0), 0));
                          return next;
                        });
                      }}
                      className="w-28 px-2.5 py-1 border border-slate-200 rounded-lg bg-white font-mono font-bold text-right"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setRectLooseLots((prev) => {
                          const next = prev.filter((_, i) => i !== idx);
                          setRectLoose(next.reduce((s, r) => s + (parseInt(r.loose, 10) || 0), 0));
                          return next;
                        })
                      }
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                {t("monthly.rectifyReasonLabel", "Rectification Reason / Audit Note")} <span className="text-rose-500">*</span>
              </label>
              <textarea
                rows={2}
                required
                value={rectReason}
                onChange={(e) => setRectReason(e.target.value)}
                placeholder={t("monthly.rectifyReasonPlaceholder", "e.g., Recounted pallet #3 after cycle audit...")}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white"
              />
            </div>

            {rectifyItem.rectification_logs?.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-1.5">
                <div className="text-[11px] font-black text-amber-900">
                  {t("monthly.rectifyAuditHistory", "Previous Rectification Audit")}
                </div>
                {rectifyItem.rectification_logs.map((lg) => (
                  <div key={lg.id} className="text-[11px] text-slate-700 border-t border-amber-200/70 pt-1">
                    <span className="font-bold">{t("monthly.rectifiedByPrefix", "Rectified by:")} {lg.actor_name}</span>{" "}
                    <span className="font-mono text-[10px] text-slate-500">({lg.performed_at})</span> — {lg.reason}
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-slate-100">
              <div className="text-[11px] font-mono text-slate-600">
                {isPt ? "Novo Físico:" : "New Physical:"}{" "}
                <strong className="text-indigo-700">
                  {(
                    (parseInt(rectCartons, 10) || 0) * (rectifyItem.units_per_carton || 1) +
                    (parseInt(rectLoose, 10) || 0) +
                    (parseInt(rectDisplay, 10) || 0)
                  ).toLocaleString()}
                </strong>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={rectifying}
                  onClick={() => setRectifyItem(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  {t("common.cancel", "Cancel")}
                </button>
                <button
                  type="submit"
                  disabled={rectifying}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {rectifying ? t("common.saving", "Saving...") : t("monthly.saveRectifyBtn", "Save Rectification")}
                </button>
              </div>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Mobile/Tablet Monthly Sheet SKU Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(activeMonthlyDetail)}
        onClose={() => setSelectedDetailIdx(null)}
        title={activeMonthlyDetail?.product_name || ""}
        subtitle={
          activeMonthlyDetail
            ? `${activeMonthlyDetail.sku} • ${activeMonthlyDetail.units_per_carton}/ctn`
            : ""
        }
        badge={
          activeMonthlyDetail ? (
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-black font-mono border ${
                activeMonthlyDetail.variance === 0
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : activeMonthlyDetail.variance < 0
                  ? "bg-rose-50 text-rose-700 border-rose-200"
                  : "bg-amber-50 text-amber-700 border-amber-200"
              }`}
            >
              {isPt ? "Dif" : "Var"}: {activeMonthlyDetail.variance > 0 ? `+${activeMonthlyDetail.variance}` : activeMonthlyDetail.variance}
            </span>
          ) : null
        }
        onPrev={
          filteredItems.length > 1
            ? () => setSelectedDetailIdx((i) => (i - 1 + filteredItems.length) % filteredItems.length)
            : null
        }
        onNext={
          filteredItems.length > 1
            ? () => setSelectedDetailIdx((i) => (i + 1) % filteredItems.length)
            : null
        }
        positionLabel={
          activeMonthlyDetail ? `${selectedDetailIdx + 1} / ${filteredItems.length}` : ""
        }
        footer={
          activeMonthlyDetail && sheetData?.cycle && canRectifyCycle(sheetData.cycle) ? (
            <div className="flex items-center gap-2 w-full">
              <button
                type="button"
                onClick={() => setSelectedDetailIdx(null)}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                {t("common.close", "Close")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = activeMonthlyDetail;
                  setSelectedDetailIdx(null);
                  openRectifyModal(target);
                }}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{t("monthly.rectifyBtn", "Rectify")}</span>
              </button>
            </div>
          ) : null
        }
      >
        {activeMonthlyDetail && (
          <>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500 uppercase">{isPt ? "Livro" : "Book"}</div>
                <div className="font-mono font-black text-sm text-slate-900 mt-0.5">
                  {activeMonthlyDetail.book_stock.toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[10px] font-bold text-indigo-700 uppercase">{isPt ? "Físico" : "Physical"}</div>
                <div className="font-mono font-black text-sm text-indigo-900 mt-0.5">
                  {activeMonthlyDetail.physical_stock.toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500 uppercase">{isPt ? "Inicial" : "Opening"}</div>
                <div className="font-mono font-black text-sm text-slate-900 mt-0.5">
                  {activeMonthlyDetail.opening_stock.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                <div className="text-[11px] font-bold text-emerald-700">{isPt ? "Mar" : "Sea Arrival"}</div>
                <div className="font-mono font-black text-emerald-800">
                  +{Number(activeMonthlyDetail.sea_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200">
                <div className="text-[11px] font-bold text-sky-700">{isPt ? "Ar" : "Air Arrival"}</div>
                <div className="font-mono font-black text-sky-800">
                  +{Number(activeMonthlyDetail.air_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-teal-50/70 border border-teal-200">
                <div className="text-[11px] font-bold text-teal-700">{isPt ? "Ent. Internas" : "Internal WH"}</div>
                <div className="font-mono font-black text-teal-800">
                  +{Number(activeMonthlyDetail.internal_arrivals_qty || 0).toLocaleString()}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
                <div className="text-[11px] font-bold text-amber-700">{isPt ? "Saídas / Vendas" : "Out / Sales"}</div>
                <div className="font-mono font-black text-amber-900">
                  -{activeMonthlyDetail.transfers_qty.toLocaleString()} / {activeMonthlyDetail.sales_qty.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="font-bold text-slate-800">
                {isPt ? "Contagens Físicas e Validades" : "Physical Counts & Expiry Lots"}
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono text-center">
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">{isPt ? "Caixas" : "Cartons"}</div>
                  <div className="font-black text-slate-900">{activeMonthlyDetail.carton_count}</div>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">{isPt ? "Soltos" : "Loose"}</div>
                  <div className="font-black text-slate-900">{activeMonthlyDetail.loose_count}</div>
                </div>
                <div className="p-2 rounded-lg bg-white border border-slate-200">
                  <div className="text-[10px] font-sans text-slate-500">{isPt ? "Vitrine" : "Display"}</div>
                  <div className="font-black text-slate-900">{activeMonthlyDetail.display_count}</div>
                </div>
              </div>
              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-slate-600">{isPt ? "Lotes Caixas:" : "Carton Lots:"}</div>
                {renderLotExpiryPills(activeMonthlyDetail.carton_expiry_lots, isPt ? "cxs" : "ctns", "cartons")}
                <div className="text-[11px] font-semibold text-slate-600 pt-1">{isPt ? "Lotes Soltos:" : "Loose Lots:"}</div>
                {renderLotExpiryPills(activeMonthlyDetail.loose_expiry_lots, isPt ? "un" : "pcs", "loose")}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs">
              <div className="font-bold text-slate-800">{t("monthlyInventory.remarksCol", "Remarks")}</div>
              <input
                type="text"
                disabled={!canRectifyCycle(sheetData?.cycle) || savingRemarkId === activeMonthlyDetail.item_id}
                placeholder={t("monthlyInventory.remarksPlaceholder", "Add audit remark...")}
                value={remarkDrafts[activeMonthlyDetail.item_id] ?? activeMonthlyDetail.remarks ?? ""}
                onChange={(e) =>
                  setRemarkDrafts((prev) => ({
                    ...prev,
                    [activeMonthlyDetail.item_id]: e.target.value,
                  }))
                }
                onBlur={() => handleSaveRemark(activeMonthlyDetail)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </>
        )}
      </ResponsiveDetailSheet>
    </div>
  );
}
