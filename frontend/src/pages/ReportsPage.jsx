import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import { exportToXlsx, XLSX_STYLE } from "../utils/exportUtils";
import PortalSelect from "../components/PortalSelect";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import FefoExpiryBadges, { formatFefoLotsForExcel, formatShortDate, formatExpiryMonthYear } from "../components/FefoExpiryBadges";
import {
  FileBarChart2,
  Building2,
  ClipboardCheck,
  PackageCheck,
  FileSpreadsheet,
  Eye,
  Calendar,
  Search,
  RefreshCw,
  ChevronRight,
  X,
  Lock
} from "lucide-react";

export default function ReportsPage() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const { toast } = useDialog();
  const isPt = language === "pt";
  const canViewReports = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code);
  const currentYear = new Date().getFullYear();

  const [warehouses, setWarehouses] = useState([]);
  const [selectedWhId, setSelectedWhId] = useState(null);
  const [activeTab, setActiveTab] = useState("physical"); // 'physical' | 'net'
  const [loadingWarehouses, setLoadingWarehouses] = useState(true);

  // Tab 1: Physical Inventories
  const [physYearFilter, setPhysYearFilter] = useState("ALL");
  const [physData, setPhysData] = useState(null);
  const [loadingPhys, setLoadingPhys] = useState(false);
  const [viewSheetModal, setViewSheetModal] = useState(null);
  const [loadingSheetId, setLoadingSheetId] = useState(null);
  const [exportingCycleId, setExportingCycleId] = useState(null);
  const [selectedNetDetail, setSelectedNetDetail] = useState(null);
  const [selectedSheetItemDetail, setSelectedSheetItemDetail] = useState(null);

  // Tab 2: Net Inventory (Annual Closing)
  const [netYear, setNetYear] = useState(currentYear);
  const [netData, setNetData] = useState(null);
  const [loadingNet, setLoadingNet] = useState(false);
  const [netSearch, setNetSearch] = useState("");
  const [inStockOnly, setInStockOnly] = useState(false);

  useEffect(() => {
    if (canViewReports) {
      loadWarehouses();
    } else {
      setLoadingWarehouses(false);
    }
  }, [canViewReports]);

  useEffect(() => {
    if (!selectedWhId || !canViewReports) return;
    if (activeTab === "physical") {
      loadPhysicalInventories(selectedWhId, physYearFilter);
    } else {
      loadNetInventory(selectedWhId, netYear);
    }
  }, [selectedWhId, activeTab, physYearFilter, netYear, canViewReports]);

  async function loadWarehouses() {
    setLoadingWarehouses(true);
    try {
      const res = await apiRequest("/reports/warehouses");
      const list = res?.warehouses || [];
      setWarehouses(list);
      if (list.length > 0) {
        setSelectedWhId((prev) =>
          prev && list.some((w) => w.warehouse_id === prev) ? prev : list[0].warehouse_id
        );
      }
    } catch (err) {
      console.error("Failed to load report warehouses:", err);
    } finally {
      setLoadingWarehouses(false);
    }
  }

  async function loadPhysicalInventories(whId, yearVal) {
    setLoadingPhys(true);
    try {
      const qs = yearVal !== "ALL" ? `?year=${yearVal}` : "";
      const res = await apiRequest(`/reports/${whId}/physical-inventories${qs}`);
      setPhysData(res);
    } catch (err) {
      console.error("Failed to load physical inventory reports:", err);
    } finally {
      setLoadingPhys(false);
    }
  }

  async function loadNetInventory(whId, yr) {
    setLoadingNet(true);
    try {
      const res = await apiRequest(`/reports/${whId}/net-inventory?year=${yr}`);
      setNetData(res);
    } catch (err) {
      console.error("Failed to load net inventory report:", err);
    } finally {
      setLoadingNet(false);
    }
  }

  async function _fetchCycleSheetPayload(cycleOrId) {
    if (typeof cycleOrId === "object" && cycleOrId !== null) {
      if (cycleOrId.is_consolidated || String(cycleOrId.cycle_id || "").startsWith("ALL-")) {
        return apiRequest(`/reports/ALL/physical-inventories/${cycleOrId.cycle_month}/sheet`);
      }
      return apiRequest(`/inventory-cycles/${cycleOrId.cycle_id}/sheet`);
    }
    return apiRequest(`/inventory-cycles/${cycleOrId}/sheet`);
  }

  async function handleViewCycleSheet(cycleOrId) {
    const cid = typeof cycleOrId === "object" ? cycleOrId.cycle_id : cycleOrId;
    setLoadingSheetId(cid);
    try {
      const res = await _fetchCycleSheetPayload(cycleOrId);
      setViewSheetModal(res);
    } catch (err) {
      toast.error((isPt ? "Erro ao carregar folha: " : "Failed to load sheet: ") + err.message);
    } finally {
      setLoadingSheetId(null);
    }
  }

  async function handleExportCycleExcel(cycleSummary) {
    setExportingCycleId(cycleSummary.cycle_id);
    try {
      const sheet = await _fetchCycleSheetPayload(cycleSummary);
      const S = XLSX_STYLE;
      const whName = sheet.cycle?.warehouse_name || cycleSummary.warehouse_name || "Warehouse";
      const code = sheet.cycle?.cycle_code || cycleSummary.cycle_code;
      const headers = isPt
        ? [
            "SKU",
            "Produto",
            "Categoria",
            "Unid./Cx",
            "Abertura",
            "Chegada Mar",
            "Chegada Ar",
            "Entradas Internas",
            "Saídas Mês",
            "Vendas Mês",
            "Razão",
            "Caixas",
            "Validade Caixas",
            "Avulso",
            "Validade Avulso",
            "Vitrine",
            "Físico",
            "Variação",
            "Retificado Por"
          ]
        : [
            "SKU",
            "Product",
            "Category",
            "Units/Ctn",
            "Opening",
            "Sea Arrival",
            "Air Arrival",
            "Internal WH Arrivals",
            "Month Out",
            "Monthly Sales",
            "Book Stock",
            "Cartons",
            "Carton Expiry",
            "Loose",
            "Loose Expiry",
            "Display",
            "Physical",
            "Variance",
            "Rectified By"
          ];

      const richRows = [
        {
          height: 22,
          cells: [
            { v: `${whName} — ${code}`, s: S.BANNER_CENTER_BOLD },
            { v: `${isPt ? "Mês" : "Month"}: ${sheet.cycle?.cycle_month || ""}`, s: S.BANNER_INFO },
            {
              v: `${formatShortDate(sheet.cycle?.period_start_date)} - ${formatShortDate(sheet.cycle?.period_end_date)}`,
              s: S.BANNER_INFO
            },
            { v: sheet.cycle?.status || "", s: S.BANNER_CENTER_BOLD },
            ...Array.from({ length: headers.length - 4 }, () => ({ v: "", s: S.BANNER_INFO }))
          ]
        },
        {
          height: 23,
          cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
        }
      ];

      (sheet.items || []).forEach((it) => {
        richRows.push({
          height: 19,
          cells: [
            { v: it.sku || "", s: S.CELL_CENTER },
            { v: it.product_name || "", s: S.CELL_LEFT },
            { v: it.category || "", s: S.CELL_LEFT },
            { v: Number(it.units_per_carton) || 1, s: S.CELL_RIGHT },
            { v: Number(it.opening_stock) || 0, s: S.CELL_RIGHT },
            { v: Number(it.sea_arrivals_qty) || 0, s: S.CELL_RIGHT },
            { v: Number(it.air_arrivals_qty) || 0, s: S.CELL_RIGHT },
            { v: Number(it.internal_arrivals_qty) || 0, s: S.CELL_RIGHT },
            { v: Number(it.transfers_qty) || 0, s: S.CELL_RIGHT },
            { v: Number(it.sales_qty) || 0, s: S.CELL_RIGHT },
            { v: Number(it.book_stock) || 0, s: S.CELL_RIGHT },
            { v: Number(it.carton_count) || 0, s: S.CELL_RIGHT },
            {
              v: (it.carton_expiry_lots || [])
                .map((l) => `${l.cartons ?? 0} ${isPt ? "cx" : "ctn"} • ${formatExpiryMonthYear(l.expiry_date)}`)
                .join(" | ") || "—",
              s: S.CELL_LEFT
            },
            { v: Number(it.loose_count) || 0, s: S.CELL_RIGHT },
            {
              v: (it.loose_expiry_lots || [])
                .map((l) => `${l.loose ?? 0} ${isPt ? "un" : "pcs"} • ${formatExpiryMonthYear(l.expiry_date)}`)
                .join(" | ") || "—",
              s: S.CELL_LEFT
            },
            { v: Number(it.display_count) || 0, s: S.CELL_RIGHT },
            { v: Number(it.physical_stock) || 0, s: S.CELL_RIGHT },
            { v: Number(it.variance) || 0, s: S.CELL_RIGHT },
            { v: it.is_rectified ? (it.rectified_by_name || "Admin") : "—", s: S.CELL_LEFT }
          ]
        });
      });

      const filename = isPt ? `Inventario_Fisico_${code}.xlsx` : `Physical_Inventory_${code}.xlsx`;
      exportToXlsx(filename, [
        {
          name: sheet.cycle?.cycle_month || "Physical",
          colWidths: [16, 32, 18, 10, 12, 12, 12, 18, 12, 14, 12, 10, 28, 10, 26, 10, 12, 12, 24],
          richRows
        }
      ]);
    } catch (err) {
      toast.error((isPt ? "Erro ao exportar: " : "Export failed: ") + err.message);
    } finally {
      setExportingCycleId(null);
    }
  }

  const filteredNetItems = useMemo(() => {
    const list = netData?.items || [];
    const q = netSearch.trim().toLowerCase();
    return list.filter((it) => {
      if (inStockOnly && (it.closing_units || 0) <= 0) return false;
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q)
      );
    });
  }, [netData, netSearch, inStockOnly]);

  function handleExportNetExcel() {
    if (!netData || !filteredNetItems.length) return;
    const S = XLSX_STYLE;
    const whCode = netData.warehouse?.warehouse_code || "WH";
    const whName = netData.warehouse?.warehouse_name || "Warehouse";
    const headers = isPt
      ? ["SKU", "Produto", "Categoria", "Quantidade de Fecho (Unid.)", "Validade por Quantidade (FEFO)"]
      : ["SKU", "Product", "Category", "Closing Quantity (Units)", "Expiry Breakdown (FEFO Qty)"];

    const richRows = [
      {
        height: 22,
        cells: [
          { v: `${whName} (${whCode})`, s: S.BANNER_CENTER_BOLD },
          { v: `${isPt ? "Inventário Líquido Ano" : "Net Inventory Year"}: ${netData.year}`, s: S.BANNER_INFO },
          { v: `${isPt ? "Data Base" : "As Of"}: ${formatShortDate(netData.closing_date)}`, s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO }
        ]
      },
      {
        height: 23,
        cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
      }
    ];

    let sumUnits = 0;
    filteredNetItems.forEach((it) => {
      const units = Number(it.closing_units) || 0;
      sumUnits += units;
      richRows.push({
        height: 19,
        cells: [
          { v: it.sku || "", s: S.CELL_CENTER },
          { v: it.product_name || "", s: S.CELL_LEFT },
          { v: it.category || "", s: S.CELL_LEFT },
          { v: units, s: S.CELL_RIGHT },
          { v: formatFefoLotsForExcel(it.expiry_lots, isPt, false), s: S.CELL_LEFT }
        ]
      });
    });

    richRows.push({
      height: 21,
      cells: [
        { v: "", s: S.TOTAL_LABEL },
        { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
        { v: "", s: S.TOTAL_LABEL },
        { v: sumUnits, s: S.TOTAL_PLAIN_RIGHT },
        { v: "", s: S.TOTAL_LABEL }
      ]
    });

    const filename = isPt
      ? `Inventario_Liquido_${whCode}_${netData.year}.xlsx`
      : `Net_Inventory_${whCode}_${netData.year}.xlsx`;
    exportToXlsx(filename, [{ name: `${whCode}-${netData.year}`, colWidths: [20, 38, 26, 22, 46], richRows }]);
  }

  if (!canViewReports) {
    return (
      <div className="p-8 max-w-xl mx-auto">
        <div className="bento-card p-6 text-center space-y-2 border-rose-200 bg-rose-50/50">
          <Lock className="w-8 h-8 text-rose-600 mx-auto" />
          <h2 className="text-sm font-black text-slate-900">
            {t("reports.restrictedTitle", "Authorized Management Only")}
          </h2>
          <p className="text-xs text-slate-600">
            {t("reports.restrictedDesc", "Warehouse Reports are accessible only to Super Admin, HQ Admin, and Warehouse Supervisors.")}
          </p>
        </div>
      </div>
    );
  }

  const selectedWh = warehouses.find((w) => w.warehouse_id === selectedWhId);

  return (
    <div className="p-4 sm:p-6 lg:p-8 flex flex-col gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden font-sans">
      {/* Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <FileBarChart2 className="w-5 h-5 text-indigo-600" />
            <span>{t("reports.title", "Warehouse Inventory Reports")}</span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("reports.subtitle", "Select a warehouse card below to view monthly Physical Inventory sheets and annual Net Inventory closing stock.")}
          </p>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-6 pr-0.5">
      {/* Per-Warehouse Cards */}
      {loadingWarehouses ? (
        <div className="bento-card p-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
          <span>{t("common.loading", "Loading...")}</span>
        </div>
      ) : (
        <div className={`grid grid-cols-1 ${warehouses.length > 3 ? "md:grid-cols-2 lg:grid-cols-4" : warehouses.length > 1 ? "md:grid-cols-3" : "md:grid-cols-1 max-w-md"} gap-4`}>
          {warehouses.map((w) => {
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
                    <span>
                      {w.warehouse_code === "ALL" || w.is_consolidated
                        ? t("allWarehousesConsolidated", w.warehouse_name)
                        : w.warehouse_name}
                    </span>
                  </div>
                  {selected && (
                    <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-black uppercase">
                      {t("openingStock.selectedBadge", "Selected")}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-600 font-mono">
                  <span>
                    {w.total_monthly_cycles} {t("reports.cyclesLabel", "monthly files")}
                  </span>
                  <span className="font-bold text-slate-900">
                    {(w.latest_closing_units || 0).toLocaleString()} {t("common.units", "units")}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Warehouse Reports Workspace */}
      {selectedWh && (
        <div className="bento-card overflow-hidden">
          <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 font-black tracking-wide">
              <Building2 className="w-4 h-4 text-indigo-300" />
              <span>
                {selectedWh.warehouse_code === "ALL" || selectedWh.is_consolidated
                  ? t("allWarehousesConsolidated", selectedWh.warehouse_name)
                  : selectedWh.warehouse_name}
              </span>
              <span className="px-2 py-0.5 rounded bg-white/10 font-mono text-[10px] text-indigo-200">
                {selectedWh.warehouse_code}
              </span>
            </div>

            {/* 2 Report Tabs */}
            <div className="flex items-center p-1 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveTab("physical")}
                className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "physical" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>{t("reports.tabPhysical", "Physical Inventory (Monthly)")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("net")}
                className={`px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "net" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <PackageCheck className="w-3.5 h-3.5" />
                <span>{t("reports.tabNet", "Net Inventory (Closing Stock)")}</span>
              </button>
            </div>
          </div>

          {/* ================= TAB 1: PHYSICAL INVENTORY MONTHLY FILES ================= */}
          {activeTab === "physical" && (
            <div className="p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-slate-600 font-semibold">
                  {t("reports.physicalListDesc", "Monthly physical audit records for this warehouse — inspect full sheets or export to Excel.")}
                </div>
                <div className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span className="font-bold text-slate-600">{t("reports.yearLabel", "Year:")}</span>
                  <PortalSelect
                    value={physYearFilter}
                    onChange={(val) => setPhysYearFilter(val)}
                    searchable={false}
                    menuMinWidth={120}
                    align="right"
                    title={t("reports.yearLabel", "Year")}
                    options={[
                      { value: "ALL", label: t("common.all", "All") },
                      ...(physData?.available_years || [currentYear]).map((yr) => ({
                        value: yr,
                        label: String(yr),
                      })),
                    ]}
                    className="px-3 py-1.5 border border-slate-200 rounded-xl bg-white font-bold text-slate-800 text-xs"
                  />
                </div>
              </div>

              {/* Mobile Physical Inventory Cycle Cards (< 1024px) */}
              <div className="lg:hidden space-y-2.5">
                {loadingPhys ? (
                  <div className="p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("common.loading", "Loading...")}
                  </div>
                ) : !(physData?.cycles?.length) ? (
                  <div className="p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("reports.noPhysicalCycles", "No monthly physical inventory reports found for this warehouse.")}
                  </div>
                ) : (
                  physData.cycles.map((c) => (
                    <div key={`mob-cyc-${c.cycle_id}`} className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-mono font-black text-sm text-indigo-700">{c.cycle_code}</div>
                          <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {c.cycle_month} • {formatShortDate(c.period_start_date)} → {formatShortDate(c.period_end_date)}
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                            c.status === "ACTIVE"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-700 border-slate-200"
                          }`}
                        >
                          {c.status}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] font-mono">
                        <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                          <div className="text-[9px] font-sans text-slate-500">{t("reports.colBookTotal", "Book")}</div>
                          <strong>{(c.total_book_stock || 0).toLocaleString()}</strong>
                        </div>
                        <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                          <div className="text-[9px] font-sans text-slate-500">{t("reports.colPhysicalTotal", "Physical")}</div>
                          <strong>{(c.total_physical_stock || 0).toLocaleString()}</strong>
                        </div>
                        <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                          <div className="text-[9px] font-sans text-slate-500">{t("common.variance", "Variance")}</div>
                          <strong className={c.total_variance < 0 ? "text-rose-600" : c.total_variance > 0 ? "text-amber-700" : "text-emerald-700"}>
                            {c.total_variance > 0 ? `+${c.total_variance.toLocaleString()}` : (c.total_variance || 0).toLocaleString()}
                          </strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={loadingSheetId === c.cycle_id}
                          onClick={() => handleViewCycleSheet(c)}
                          className="flex-1 py-2 rounded-xl border border-slate-200 bg-white hover:bg-indigo-50 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{t("reports.viewBtn", "View")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={exportingCycleId === c.cycle_id}
                          onClick={() => handleExportCycleExcel(c)}
                          className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>{t("common.exportExcel", "Export Excel")}</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="hidden lg:block overflow-auto max-h-[56vh] border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">{t("reports.colMonth", "Month")}</th>
                      <th className="py-3 px-4">{t("reports.colCycleCode", "Cycle Code")}</th>
                      <th className="py-3 px-4">{t("reports.colPeriod", "Audit Period")}</th>
                      <th className="py-3 px-4 text-center">{t("common.status", "Status")}</th>
                      <th className="py-3 px-4 text-right">{t("reports.colBookTotal", "Book Stock")}</th>
                      <th className="py-3 px-4 text-right">{t("reports.colPhysicalTotal", "Physical Stock")}</th>
                      <th className="py-3 px-4 text-right">{t("common.variance", "Variance")}</th>
                      <th className="py-3 px-4 text-right">{t("common.actions", "Actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingPhys ? (
                      <tr>
                        <td colSpan="8" className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : !(physData?.cycles?.length) ? (
                      <tr>
                        <td colSpan="8" className="p-8 text-center text-slate-400">
                          {t("reports.noPhysicalCycles", "No monthly physical inventory reports found for this warehouse.")}
                        </td>
                      </tr>
                    ) : (
                      physData.cycles.map((c) => (
                        <tr key={c.cycle_id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono font-black text-slate-900">{c.cycle_month}</td>
                          <td className="py-3 px-4 font-mono font-bold text-indigo-700">{c.cycle_code}</td>
                          <td className="py-3 px-4 font-mono text-slate-600">
                            {formatShortDate(c.period_start_date)} &rarr; {formatShortDate(c.period_end_date)}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                c.status === "ACTIVE"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                  : "bg-slate-100 text-slate-700 border-slate-200"
                              }`}
                            >
                              {c.status}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-700">
                            {(c.total_book_stock || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-black text-slate-900">
                            {(c.total_physical_stock || 0).toLocaleString()}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold">
                            <span
                              className={
                                c.total_variance < 0
                                  ? "text-rose-600"
                                  : c.total_variance > 0
                                  ? "text-amber-700"
                                  : "text-emerald-700"
                              }
                            >
                              {c.total_variance > 0 ? `+${c.total_variance.toLocaleString()}` : (c.total_variance || 0).toLocaleString()}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={loadingSheetId === c.cycle_id}
                                onClick={() => handleViewCycleSheet(c)}
                                className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 hover:text-indigo-700 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{t("reports.viewBtn", "View")}</span>
                              </button>
                              <button
                                type="button"
                                disabled={exportingCycleId === c.cycle_id}
                                onClick={() => handleExportCycleExcel(c)}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <FileSpreadsheet className="w-3.5 h-3.5" />
                                <span>{t("common.exportExcel", "Export Excel")}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ================= TAB 2: NET INVENTORY (ANNUAL CLOSING STOCK) ================= */}
          {activeTab === "net" && (
            <div className="p-4 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="font-bold text-slate-600">{t("reports.yearLabel", "Year:")}</span>
                    <PortalSelect
                      value={netYear}
                      onChange={(val) => setNetYear(parseInt(val, 10))}
                      searchable={false}
                      menuMinWidth={110}
                      title={t("reports.yearLabel", "Year")}
                      options={(netData?.available_years || [currentYear]).map((yr) => ({
                        value: yr,
                        label: String(yr),
                      }))}
                      className="font-mono font-black text-slate-900 bg-transparent px-1 py-0.5 focus:ring-0"
                    />
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder={t("reports.searchProduct", "Search SKU or medicine...")}
                      value={netSearch}
                      onChange={(e) => setNetSearch(e.target.value)}
                      className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl bg-white text-xs w-60"
                    />
                  </div>

                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={inStockOnly}
                      onChange={(e) => setInStockOnly(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>{t("reports.inStockOnly", "In-stock only (> 0)")}</span>
                  </label>
                </div>

                <div className="flex items-center gap-3">
                  {netData?.closing_date && (
                    <span className="text-[11px] font-mono text-slate-500">
                      {t("reports.asOfDate", "As of:")} <strong>{formatShortDate(netData.closing_date)}</strong>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleExportNetExcel}
                    disabled={!filteredNetItems.length}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t("common.exportExcel", "Export Excel")}</span>
                  </button>
                </div>
              </div>

              {/* Mobile & Portrait Tablet Net Inventory Cards (< 1024px) */}
              <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {loadingNet ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("common.loading", "Loading...")}
                  </div>
                ) : filteredNetItems.length === 0 ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("reports.noNetItems", "No products found for the selected filter.")}
                  </div>
                ) : (
                  filteredNetItems.map((it) => (
                    <button
                      key={`mob-net-${it.product_id}`}
                      type="button"
                      onClick={() => setSelectedNetDetail(it)}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-white text-left space-y-2 hover:border-indigo-300 cursor-pointer w-full"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-black text-slate-900 break-words">{it.product_name}</div>
                          <div className="text-[11px] font-mono text-indigo-700 truncate mt-0.5">
                            {it.sku} • <span className="font-sans text-slate-500">{it.category}</span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[10px] font-bold text-slate-400 uppercase">{t("reports.colClosingUnits", "Closing")}</div>
                          <div className="text-base font-black font-mono text-indigo-700">
                            {(it.closing_units || 0).toLocaleString()}
                          </div>
                        </div>
                      </div>
                      {Array.isArray(it.expiry_lots) && it.expiry_lots.length > 0 && (
                        <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2">
                          <FefoExpiryBadges lots={it.expiry_lots.slice(0, 2)} isPt={isPt} showCartons={false} />
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </div>
                      )}
                    </button>
                  ))
                )}
              </div>

              <div className="hidden lg:block overflow-auto max-h-[56vh] border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">{t("products.cols.productCode", "SKU")}</th>
                      <th className="py-3 px-4 min-w-[240px]">{t("products.cols.productName", "Product")}</th>
                      <th className="py-3 px-4">{t("products.cols.category", "Category")}</th>
                      <th className="py-3 px-4 text-right bg-indigo-50/70 text-indigo-950 font-black">
                        {t("reports.colClosingUnits", "Closing Quantity (Units)")}
                      </th>
                      <th className="py-3 px-4">{t("reports.colFefoExpiry", "Expiry Breakdown (FEFO Qty)")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingNet ? (
                      <tr>
                        <td colSpan="5" className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : filteredNetItems.length === 0 ? (
                      <tr>
                        <td colSpan="5" className="p-8 text-center text-slate-400">
                          {t("reports.noNetItems", "No products found for the selected filter.")}
                        </td>
                      </tr>
                    ) : (
                      filteredNetItems.map((it) => (
                        <tr key={it.product_id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">{it.sku}</td>
                          <td className="py-2.5 px-4 font-bold text-slate-900">{it.product_name}</td>
                          <td className="py-2.5 px-4 text-slate-600">{it.category}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-black text-slate-900 bg-indigo-50/30">
                            {(it.closing_units || 0).toLocaleString()} {t("common.units", "units")}
                          </td>
                          <td className="py-2.5 px-4">
                            <FefoExpiryBadges lots={it.expiry_lots} isPt={isPt} showCartons={false} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {netData && (
                <div className="p-3 bg-slate-100 rounded-xl border border-slate-200 flex items-center justify-between text-xs font-bold text-slate-800">
                  <span>
                    {filteredNetItems.length} {t("common.skus", "SKUs")}
                  </span>
                  <span>
                    {t("reports.totalClosingUnitsLabel", "Total Closing Stock:")}{" "}
                    <span className="font-mono text-indigo-700 text-sm">
                      {filteredNetItems.reduce((s, r) => s + (r.closing_units || 0), 0).toLocaleString()} {t("common.units", "units")}
                    </span>
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </div>

      {/* ================= VIEW PHYSICAL INVENTORY SHEET MODAL ================= */}
      {viewSheetModal && createPortal(
        <div
          onClick={() => setViewSheetModal(null)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-4 z-[9990] overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bento-card max-w-6xl w-full p-5 sm:p-6 space-y-4 shadow-2xl my-auto max-h-[90vh] flex flex-col"
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3 shrink-0">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2 flex-wrap">
                  <ClipboardCheck className="w-4 h-4 text-indigo-600" />
                  <span>
                    {viewSheetModal.cycle?.warehouse_id === "ALL"
                      ? t("allWarehousesConsolidated", viewSheetModal.cycle.warehouse_name)
                      : viewSheetModal.cycle?.warehouse_name}{" "}
                    — {viewSheetModal.cycle?.cycle_code}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
                    {viewSheetModal.cycle?.cycle_month} ({formatShortDate(viewSheetModal.cycle?.period_start_date)} &rarr;{" "}
                    {formatShortDate(viewSheetModal.cycle?.period_end_date)})
                  </span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewSheetModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Sheet Cards (< 1024px) inside View Modal */}
            <div className="lg:hidden overflow-y-auto space-y-2 flex-1">
              {(viewSheetModal.items || []).map((it) => (
                <button
                  key={`mob-sh-${it.item_id}`}
                  type="button"
                  onClick={() => setSelectedSheetItemDetail(it)}
                  className="w-full text-left p-3 rounded-xl border border-slate-200 bg-white space-y-1.5 hover:border-indigo-300 cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-black text-slate-900 break-words">{it.product_name}</div>
                      <div className="text-[10px] font-mono text-slate-400">{it.sku}</div>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-black font-mono shrink-0 ${
                      it.variance < 0 ? "bg-rose-50 text-rose-700" : it.variance > 0 ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"
                    }`}>
                      {it.variance > 0 ? `+${it.variance}` : it.variance}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-100">
                    <span>{t("reports.colBookTotal", "Book")}: <b>{(it.book_stock || 0).toLocaleString()}</b> • {t("reports.colPhysicalTotal", "Phys")}: <b>{(it.physical_stock || 0).toLocaleString()}</b></span>
                    <ChevronRight className="w-3.5 h-3.5 text-indigo-500" />
                  </div>
                </button>
              ))}
            </div>

            <div className="hidden lg:block overflow-auto border border-slate-200 rounded-xl flex-1">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 z-10">
                  <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                    <th className="py-2.5 px-3">{t("products.cols.productName", "Product")}</th>
                    <th className="py-2.5 px-3 text-right">{isPt ? "Inicial" : "Opening"}</th>
                    <th className="py-2.5 px-3 text-right text-emerald-700">{isPt ? "Mar" : "Sea Arrival"}</th>
                    <th className="py-2.5 px-3 text-right text-sky-700">{isPt ? "Ar" : "Air Arrival"}</th>
                    <th className="py-2.5 px-3 text-right text-teal-700">{isPt ? "Ent. Internas" : "Internal WH"}</th>
                    <th className="py-2.5 px-3 text-right">{isPt ? "Saídas" : "Out"}</th>
                    <th className="py-2.5 px-3 text-right">{isPt ? "Vendas" : "Sales"}</th>
                    <th className="py-2.5 px-3 text-right">{t("reports.colBookTotal", "Book")}</th>
                    <th className="py-2.5 px-3 text-center">{isPt ? "Caixas" : "Cartons"}</th>
                    <th className="py-2.5 px-3">{isPt ? "Validade" : "Expiry"}</th>
                    <th className="py-2.5 px-3 text-center">{isPt ? "Solto" : "Loose"}</th>
                    <th className="py-2.5 px-3">{isPt ? "Validade" : "Expiry"}</th>
                    <th className="py-2.5 px-3 text-center">{isPt ? "Vitrine" : "Display"}</th>
                    <th className="py-2.5 px-3 text-right">{t("reports.colPhysicalTotal", "Physical")}</th>
                    <th className="py-2.5 px-3 text-right">{t("common.variance", "Variance")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {(viewSheetModal.items || []).map((it) => (
                    <tr key={it.item_id} className="hover:bg-slate-50/50">
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900">{it.product_name}</span>
                          {it.is_rectified && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 text-[9px] font-black">
                              {t("monthly.rectifiedByPrefix", "Rectified by:")} {it.rectified_by_name || "Admin"}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">{it.sku}</div>
                      </td>
                      <td className="py-2 px-3 text-right font-mono">{(it.opening_stock || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono text-emerald-700">+{(it.sea_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono text-sky-700">+{(it.air_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono text-teal-700">+{(it.internal_arrivals_qty || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono text-amber-700">-{(it.transfers_qty || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono text-indigo-700">{(it.sales_qty || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{(it.book_stock || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-center font-mono font-bold">{it.carton_count}</td>
                      <td className="py-2 px-3 font-mono text-[10px]">
                        {(it.carton_expiry_lots || []).length > 0
                          ? it.carton_expiry_lots.map((l, idx) => (
                              <div key={idx} className="whitespace-nowrap">
                                {formatExpiryMonthYear(l.expiry_date)} ({l.cartons ?? 0} {isPt ? "cx" : "ctn"})
                              </div>
                            ))
                          : "—"}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-bold">{it.loose_count}</td>
                      <td className="py-2 px-3 font-mono text-[10px]">
                        {(it.loose_expiry_lots || []).length > 0
                          ? it.loose_expiry_lots.map((l, idx) => (
                              <div key={idx} className="whitespace-nowrap">
                                {formatExpiryMonthYear(l.expiry_date)} ({l.loose ?? 0} {isPt ? "un" : "pcs"})
                              </div>
                            ))
                          : "—"}
                      </td>
                      <td className="py-2 px-3 text-center font-mono">{it.display_count}</td>
                      <td className="py-2 px-3 text-right font-mono font-black text-slate-900">{(it.physical_stock || 0).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold">{it.variance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Net Inventory SKU Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedNetDetail)}
        onClose={() => setSelectedNetDetail(null)}
        title={selectedNetDetail?.product_name || ""}
        subtitle={selectedNetDetail ? `${selectedNetDetail.sku} • ${selectedNetDetail.category}` : ""}
      >
        {selectedNetDetail && (
          <>
            <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between">
              <span className="text-xs font-bold text-indigo-800">{t("reports.colClosingUnits", "Closing Quantity (Units)")}</span>
              <span className="text-xl font-black font-mono text-indigo-950">
                {(selectedNetDetail.closing_units || 0).toLocaleString()} {t("common.units", "units")}
              </span>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-600">{t("reports.colFefoExpiry", "Expiry Breakdown (FEFO Qty)")}</div>
              <FefoExpiryBadges lots={selectedNetDetail.expiry_lots} isPt={isPt} showCartons={false} />
            </div>
          </>
        )}
      </ResponsiveDetailSheet>

      {/* Archived Monthly Sheet Item Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedSheetItemDetail)}
        onClose={() => setSelectedSheetItemDetail(null)}
        title={selectedSheetItemDetail?.product_name || ""}
        subtitle={selectedSheetItemDetail?.sku || ""}
        zIndexClass="z-[10006]"
      >
        {selectedSheetItemDetail && (
          <div className="grid grid-cols-2 gap-2 text-xs font-mono">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans text-slate-500">{isPt ? "Inicial" : "Opening"}</div>
              <strong>{(selectedSheetItemDetail.opening_stock || 0).toLocaleString()}</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800">
              <div className="text-[10px] font-sans">{isPt ? "Mar / Ar / Ent." : "Sea / Air / Int."}</div>
              <strong>+{selectedSheetItemDetail.sea_arrivals_qty || 0} / +{selectedSheetItemDetail.air_arrivals_qty || 0} / +{selectedSheetItemDetail.internal_arrivals_qty || 0}</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800">
              <div className="text-[10px] font-sans">{isPt ? "Saídas / Vendas" : "Out / Sales"}</div>
              <strong>-{selectedSheetItemDetail.transfers_qty || 0} / {selectedSheetItemDetail.sales_qty || 0}</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900">
              <div className="text-[10px] font-sans">{t("reports.colBookTotal", "Book")} → {t("reports.colPhysicalTotal", "Physical")}</div>
              <strong>{(selectedSheetItemDetail.book_stock || 0).toLocaleString()} → {(selectedSheetItemDetail.physical_stock || 0).toLocaleString()}</strong>
            </div>
            <div className="col-span-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans text-slate-500 mb-1">Ctn: {selectedSheetItemDetail.carton_count} • Loose: {selectedSheetItemDetail.loose_count} • Disp: {selectedSheetItemDetail.display_count}</div>
              <div>{t("common.variance", "Variance")}: <strong>{selectedSheetItemDetail.variance > 0 ? `+${selectedSheetItemDetail.variance}` : selectedSheetItemDetail.variance}</strong></div>
            </div>
          </div>
        )}
      </ResponsiveDetailSheet>
    </div>
  );
}
