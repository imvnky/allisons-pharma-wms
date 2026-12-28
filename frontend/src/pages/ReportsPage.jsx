import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import {
  exportMonthlyPhysicalSheetXlsx,
  exportNetInventoryXlsx,
  exportMonthlySalesMatrixXlsx,
  exportMonthlyStockSummaryXlsx,
  exportAllExpiriesXlsx,
  getMonthCalendarDates
} from "../utils/exportUtils";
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
  Lock,
  TrendingUp,
  Layers,
  AlertTriangle
} from "lucide-react";

export default function ReportsPage() {
  const { user } = useAuth();
  const { language, t } = useLanguage();
  const { toast } = useDialog();
  const isPt = language === "pt";
  const canViewReports = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code);
  const currentYear = new Date().getFullYear();
  const currentMonthStr = new Date().toISOString().slice(0, 7);

  const [warehouses, setWarehouses] = useState([]);
  const [selectedWhId, setSelectedWhId] = useState(null);
  const [activeTab, setActiveTab] = useState("physical"); // 'physical' | 'net' | 'sales' | 'summary' | 'expiries'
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

  // Tab 3: Monthly Sales (Date-by-Date Matrix)
  const [salesMonth, setSalesMonth] = useState(currentMonthStr);
  const [salesData, setSalesData] = useState(null);
  const [loadingSales, setLoadingSales] = useState(false);
  const [salesSearch, setSalesSearch] = useState("");
  const [soldOnly, setSoldOnly] = useState(false);
  const [selectedSalesDetail, setSelectedSalesDetail] = useState(null);

  // Tab 4: Monthly Stock Balance Summary (Closing Stock Across Months)
  const [summaryYear, setSummaryYear] = useState("ALL");
  const [summaryData, setSummaryData] = useState(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summarySearch, setSummarySearch] = useState("");
  const [selectedSummaryDetail, setSelectedSummaryDetail] = useState(null);

  // Tab 5: All Expiries Report
  const [expUrgency, setExpUrgency] = useState("ALL");
  const [expData, setExpData] = useState(null);
  const [loadingExp, setLoadingExp] = useState(false);
  const [expSearch, setExpSearch] = useState("");
  const [selectedExpDetail, setSelectedExpDetail] = useState(null);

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
    } else if (activeTab === "net") {
      loadNetInventory(selectedWhId, netYear);
    } else if (activeTab === "sales") {
      loadMonthlySales(selectedWhId, salesMonth);
    } else if (activeTab === "summary") {
      loadStockSummary(selectedWhId, summaryYear);
    } else if (activeTab === "expiries") {
      loadExpiries(selectedWhId, expUrgency);
    }
  }, [selectedWhId, activeTab, physYearFilter, netYear, salesMonth, summaryYear, expUrgency, canViewReports]);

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

  async function loadMonthlySales(whId, monthVal) {
    setLoadingSales(true);
    try {
      const res = await apiRequest(`/reports/${whId}/monthly-sales?month=${encodeURIComponent(monthVal)}`);
      setSalesData(res);
    } catch (err) {
      console.error("Failed to load monthly sales report:", err);
    } finally {
      setLoadingSales(false);
    }
  }

  async function loadStockSummary(whId, yearVal) {
    setLoadingSummary(true);
    try {
      const qs = yearVal !== "ALL" ? `?year=${yearVal}` : "";
      const res = await apiRequest(`/reports/${whId}/monthly-stock-summary${qs}`);
      setSummaryData(res);
    } catch (err) {
      console.error("Failed to load monthly stock balance summary:", err);
    } finally {
      setLoadingSummary(false);
    }
  }

  async function loadExpiries(whId, urgencyVal) {
    setLoadingExp(true);
    try {
      const qs = urgencyVal && urgencyVal !== "ALL" ? `?urgency=${encodeURIComponent(urgencyVal)}` : "";
      const res = await apiRequest(`/reports/${whId}/expiries${qs}`);
      setExpData(res);
    } catch (err) {
      console.error("Failed to load expiries report:", err);
    } finally {
      setLoadingExp(false);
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
      const whName = sheet.cycle?.warehouse_name || cycleSummary.warehouse_name || "Warehouse";
      exportMonthlyPhysicalSheetXlsx(sheet, { warehouseName: whName, isPt });
    } catch (err) {
      toast.error((isPt ? "Erro ao exportar: " : "Export failed: ") + err.message);
    } finally {
      setExportingCycleId(null);
    }
  }

  function filterNetList(list) {
    const q = netSearch.trim().toLowerCase();
    return (list || []).filter((it) => {
      if (inStockOnly && (it.closing_units || 0) <= 0) return false;
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q)
      );
    });
  }

  const filteredNetItems = useMemo(() => filterNetList(netData?.items), [netData, netSearch, inStockOnly]);

  const netExpiryBuckets = useMemo(() => {
    const map = new Map();
    (filteredNetItems || []).forEach((it) => {
      (it.expiry_lots || []).forEach((lot) => {
        const qty = Number(lot?.remaining_units ?? lot?.units ?? 0);
        if (!lot || qty <= 0) return;
        const raw = (lot.expiry_date || "").trim();
        let key = "9999-99";
        let label = "TBD";
        if (raw && raw !== "TBD" && /^\d{4}-\d{2}/.test(raw)) {
          key = raw.slice(0, 7); // YYYY-MM
          label = `${raw.slice(5, 7)}/${raw.slice(0, 4)}`; // MM/YYYY
        }
        if (!map.has(key)) {
          map.set(key, { key, label });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
  }, [filteredNetItems]);

  function getNetExpiryMap(lots) {
    const out = {};
    (lots || []).forEach((lot) => {
      const qty = Number(lot?.remaining_units ?? lot?.units ?? 0);
      if (!lot || qty <= 0) return;
      const raw = (lot.expiry_date || "").trim();
      const key = raw && raw !== "TBD" && /^\d{4}-\d{2}/.test(raw) ? raw.slice(0, 7) : "9999-99";
      const prev = out[key] || { units: 0, tier: "GREEN" };
      let tier = lot.expiry_tier;
      if (!tier && lot.days_remaining != null) {
        if (lot.days_remaining <= 0) tier = "EXPIRED";
        else if (lot.days_remaining <= 90) tier = "RED_3M";
        else if (lot.days_remaining <= 240) tier = "AMBER_8M";
        else tier = "GREEN";
      }
      tier = tier || "GREEN";
      const rank = { EXPIRED: 3, RED_3M: 3, AMBER_8M: 2, GREEN: 1 };
      const nextTier = (rank[tier] || 1) >= (rank[prev.tier] || 1) ? tier : prev.tier;
      out[key] = { units: prev.units + qty, tier: nextTier };
    });
    return out;
  }

  function handleExportNetExcel() {
    if (!netData || !filteredNetItems.length) return;
    exportNetInventoryXlsx(netData, {
      filterItemsFn: filterNetList,
      formatLotsFn: formatFefoLotsForExcel,
      isPt
    });
  }

  function filterSalesList(list) {
    const q = salesSearch.trim().toLowerCase();
    return (list || []).filter((it) => {
      if (soldOnly && (it.total_sales || 0) <= 0) return false;
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q)
      );
    });
  }

  const filteredSalesItems = useMemo(() => filterSalesList(salesData?.items), [salesData, salesSearch, soldOnly]);
  const salesMonthDates = useMemo(
    () => getMonthCalendarDates(salesData?.month || salesMonth, salesData?.dates || []),
    [salesData, salesMonth]
  );
  const salesActiveDates = useMemo(
    () =>
      salesMonthDates.filter((d) =>
        (salesData?.items || []).some((it) => Number(it.sales_by_date?.[d] || 0) > 0)
      ),
    [salesMonthDates, salesData]
  );

  function handleExportSalesExcel() {
    if (!salesData || !filteredSalesItems.length) return;
    exportMonthlySalesMatrixXlsx(salesData, {
      filterItemsFn: filterSalesList,
      isPt
    });
  }

  function filterSummaryList(list) {
    const q = summarySearch.trim().toLowerCase();
    return (list || []).filter((it) => {
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.category || "").toLowerCase().includes(q)
      );
    });
  }

  const filteredSummaryItems = useMemo(() => filterSummaryList(summaryData?.items), [summaryData, summarySearch]);
  const summaryActiveColumns = useMemo(
    () =>
      (summaryData?.columns || []).filter((col) =>
        (summaryData?.items || []).some((it) => Number(it.balances_by_col?.[col.col_key] || 0) > 0)
      ),
    [summaryData]
  );

  function handleExportSummaryExcel() {
    if (!summaryData || !filteredSummaryItems.length) return;
    exportMonthlyStockSummaryXlsx(summaryData, {
      filterItemsFn: filterSummaryList,
      yearLabel: summaryYear,
      isPt
    });
  }

  function filterExpiriesList(list) {
    const q = expSearch.trim().toLowerCase();
    return (list || []).filter((it) => {
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q) ||
        (it.batch_number || "").toLowerCase().includes(q) ||
        (it.warehouse_name || "").toLowerCase().includes(q)
      );
    });
  }

  const filteredExpItems = useMemo(() => filterExpiriesList(expData?.items), [expData, expSearch]);

  function handleExportExpiriesExcel() {
    if (!expData || !filteredExpItems.length) return;
    exportAllExpiriesXlsx(expData, {
      filterItemsFn: filterExpiriesList,
      isPt
    });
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

            {/* 5 Report Tabs */}
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold">
              <button
                type="button"
                onClick={() => setActiveTab("physical")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "physical" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                <span>{t("reports.tabPhysical", "Physical Monthly")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("net")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "net" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <PackageCheck className="w-3.5 h-3.5" />
                <span>{t("reports.tabNet", "Net Monthly")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("sales")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "sales" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>{t("reports.tabMonthlySales", "Monthly Sales")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("summary")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "summary" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{t("reports.tabStockSummary", "Stock Balance Summary")}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("expiries")}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer transition-all ${
                  activeTab === "expiries" ? "bg-indigo-600 text-white shadow-xs" : "text-slate-300 hover:text-white"
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>{t("reports.tabExpiries", "All Expiries")}</span>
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

              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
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

              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-20 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th rowSpan={netExpiryBuckets.length > 0 ? 2 : 1} className="py-3 px-4 sticky left-0 z-30 bg-slate-50">
                        {t("products.cols.productCode", "SKU")}
                      </th>
                      <th rowSpan={netExpiryBuckets.length > 0 ? 2 : 1} className="py-3 px-4 min-w-[240px] sticky left-[160px] z-30 bg-slate-50 border-r border-slate-200">
                        {t("products.cols.productName", "Product")}
                      </th>
                      <th rowSpan={netExpiryBuckets.length > 0 ? 2 : 1} className="py-3 px-4 text-right bg-indigo-50/70 text-indigo-950 font-black whitespace-nowrap">
                        {t("reports.colClosingUnits", "Closing Quantity (Units)")}
                      </th>
                      <th
                        colSpan={Math.max(1, netExpiryBuckets.length)}
                        className="py-2 px-4 text-center bg-emerald-50/80 text-emerald-900 border-b border-emerald-200/80 border-l border-emerald-100"
                      >
                        {t("reports.colFefoExpiry", "Expiry Breakdown (FEFO Qty)")}
                      </th>
                    </tr>
                    {netExpiryBuckets.length > 0 && (
                      <tr className="bg-emerald-50/50 border-b border-slate-200 text-[10px] font-bold text-emerald-800 uppercase tracking-wider">
                        {netExpiryBuckets.map((b) => (
                          <th key={b.key} className="py-1.5 px-3 text-right font-mono border-l border-emerald-100/80 whitespace-nowrap">
                            {b.label}
                          </th>
                        ))}
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingNet ? (
                      <tr>
                        <td colSpan={3 + Math.max(1, netExpiryBuckets.length)} className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : filteredNetItems.length === 0 ? (
                      <tr>
                        <td colSpan={3 + Math.max(1, netExpiryBuckets.length)} className="p-8 text-center text-slate-400">
                          {t("reports.noNetItems", "No products found for the selected filter.")}
                        </td>
                      </tr>
                    ) : (
                      filteredNetItems.map((it) => {
                        const expMap = getNetExpiryMap(it.expiry_lots);
                        return (
                          <tr key={it.product_id} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap sticky left-0 bg-white">
                              {it.sku}
                            </td>
                            <td className="py-2.5 px-4 font-bold text-slate-900 sticky left-[160px] bg-white border-r border-slate-100">
                              {it.product_name}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-black text-slate-900 bg-indigo-50/30 whitespace-nowrap">
                              {(it.closing_units || 0).toLocaleString()} {t("common.units", "units")}
                            </td>
                            {netExpiryBuckets.length === 0 ? (
                              <td className="py-2.5 px-4 text-center text-slate-300">—</td>
                            ) : (
                              netExpiryBuckets.map((b) => {
                                const entry = expMap[b.key];
                                if (!entry || entry.units <= 0) {
                                  return (
                                    <td key={b.key} className="py-2.5 px-3 text-right font-mono text-slate-300 border-l border-slate-100 whitespace-nowrap">
                                      —
                                    </td>
                                  );
                                }
                                const tone =
                                  entry.tier === "EXPIRED" || entry.tier === "RED_3M"
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : entry.tier === "AMBER_8M"
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200";
                                return (
                                  <td key={b.key} className="py-2 px-3 text-right font-mono border-l border-slate-100 whitespace-nowrap">
                                    <span className={`inline-block px-2 py-0.5 rounded-md border text-[11px] font-bold ${tone}`}>
                                      {entry.units.toLocaleString()} un
                                    </span>
                                  </td>
                                );
                              })
                            )}
                          </tr>
                        );
                      })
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

          {/* ================= TAB 3: MONTHLY SALES (DATE-BY-DATE MATRIX) ================= */}
          {activeTab === "sales" && (
            <div className="p-4 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="font-bold text-slate-600">{t("reports.monthLabel", "Month:")}</span>
                    <PortalSelect
                      value={salesMonth}
                      onChange={(val) => setSalesMonth(val)}
                      searchable={false}
                      menuMinWidth={130}
                      title={t("reports.monthLabel", "Month")}
                      options={(salesData?.available_months || [currentMonthStr]).map((m) => ({
                        value: m,
                        label: m,
                      }))}
                      className="font-mono font-black text-slate-900 bg-transparent px-1 py-0.5 focus:ring-0"
                    />
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder={t("reports.searchProduct", "Search SKU or medicine...")}
                      value={salesSearch}
                      onChange={(e) => setSalesSearch(e.target.value)}
                      className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl bg-white text-xs w-60"
                    />
                  </div>

                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={soldOnly}
                      onChange={(e) => setSoldOnly(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>{t("reports.soldOnly", "Sold items only (> 0)")}</span>
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  {!loadingSales && salesActiveDates.length === 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                      {isPt
                        ? `Sem vendas diárias (> 0) registadas em ${salesMonth}`
                        : `No daily sales (> 0) recorded in ${salesMonth} yet`}
                    </span>
                  )}
                  {selectedWhId === "ALL" && (
                    <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                      {t("reports.multiSheetNote", "Excel: Consolidated + Branch Tabs")}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleExportSalesExcel}
                    disabled={!filteredSalesItems.length}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t("common.exportExcel", "Export Excel")}</span>
                  </button>
                </div>
              </div>

              {/* Mobile Monthly Sales Cards (< 1024px) */}
              <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {loadingSales ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("common.loading", "Loading...")}
                  </div>
                ) : filteredSalesItems.length === 0 ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("reports.noSalesRecords", "No monthly sales entries found for this filter.")}
                  </div>
                ) : (
                  filteredSalesItems.map((it) => (
                    <button
                      key={`mob-sales-${it.product_id}`}
                      type="button"
                      onClick={() => setSelectedSalesDetail(it)}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-white text-left space-y-2 hover:border-indigo-300 cursor-pointer w-full"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-black text-slate-900 break-words">{it.product_name}</div>
                          <div className="text-[11px] font-mono text-indigo-700 truncate mt-0.5">{it.sku}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[10px] font-bold text-slate-400 uppercase">{t("reports.colTotalSales", "Total")}</div>
                          <div className="text-base font-black font-mono text-indigo-700">
                            {(it.total_sales || 0).toLocaleString()}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                        <span>{salesActiveDates.length} {t("reports.salesDatesTracked", "sales dates")}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </button>
                  ))
                )}
              </div>

              {/* Desktop Day-by-Day Sales Matrix */}
              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-20 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-3 w-16 text-center sticky left-0 z-30 bg-slate-50">
                        {isPt ? "Nº" : "Sr. No."}
                      </th>
                      <th className="py-3 px-4 min-w-[230px] sticky left-[64px] z-30 bg-slate-50 border-r border-slate-200">
                        {t("products.cols.productName", "Product Name")}
                      </th>
                      {salesActiveDates.map((d) => (
                        <th key={d} className="py-3 px-3 text-right font-mono whitespace-nowrap">
                          {d.slice(8, 10)}/{d.slice(5, 7)}
                        </th>
                      ))}
                      <th className="py-3 px-4 text-right bg-indigo-50 text-indigo-950 font-black whitespace-nowrap">
                        {t("reports.colTotalSales", "Total Sales")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingSales ? (
                      <tr>
                        <td colSpan={3 + salesActiveDates.length} className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : filteredSalesItems.length === 0 ? (
                      <tr>
                        <td colSpan={3 + salesActiveDates.length} className="p-8 text-center text-slate-400">
                          {t("reports.noSalesRecords", "No monthly sales entries found for this filter.")}
                        </td>
                      </tr>
                    ) : (
                      filteredSalesItems.map((it, idx) => (
                        <tr key={it.product_id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-500 whitespace-nowrap sticky left-0 bg-white">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-slate-900 sticky left-[64px] bg-white border-r border-slate-100">
                            {it.product_name}
                          </td>
                          {salesActiveDates.map((d) => {
                            const qty = it.sales_by_date?.[d] || 0;
                            return (
                              <td
                                key={d}
                                className={`py-2.5 px-3 text-right font-mono whitespace-nowrap ${
                                  qty > 0 ? "text-slate-900 font-bold" : "text-slate-300"
                                }`}
                              >
                                {qty.toLocaleString()}
                              </td>
                            );
                          })}
                          <td className="py-2.5 px-4 text-right font-mono font-black text-indigo-800 bg-indigo-50/40 whitespace-nowrap">
                            {(it.total_sales || 0).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {filteredSalesItems.length > 0 && (
                    <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 font-black text-slate-900">
                      <tr>
                        <td className="py-2.5 px-3 text-center sticky left-0 bg-slate-100">{t("common.total", "Total")}</td>
                        <td className="py-2.5 px-4 sticky left-[64px] bg-slate-100 border-r border-slate-200">
                          {filteredSalesItems.length} {t("common.skus", "SKUs")}
                        </td>
                        {salesActiveDates.map((d) => (
                          <td key={`tot-${d}`} className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                            {filteredSalesItems.reduce((s, r) => s + (r.sales_by_date?.[d] || 0), 0).toLocaleString()}
                          </td>
                        ))}
                        <td className="py-2.5 px-4 text-right font-mono text-indigo-800 bg-indigo-100 whitespace-nowrap">
                          {filteredSalesItems.reduce((s, r) => s + (r.total_sales || 0), 0).toLocaleString()}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* ================= TAB 4: MONTHLY STOCK BALANCE SUMMARY ================= */}
          {activeTab === "summary" && (
            <div className="p-4 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                    <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="font-bold text-slate-600">{t("reports.yearLabel", "Year:")}</span>
                    <PortalSelect
                      value={summaryYear}
                      onChange={(val) => setSummaryYear(val)}
                      searchable={false}
                      menuMinWidth={120}
                      title={t("reports.yearLabel", "Year")}
                      options={[
                        { value: "ALL", label: t("common.all", "All") },
                        ...(summaryData?.available_years || [currentYear]).map((yr) => ({
                          value: yr,
                          label: String(yr),
                        })),
                      ]}
                      className="font-mono font-black text-slate-900 bg-transparent px-1 py-0.5 focus:ring-0"
                    />
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder={t("reports.searchProduct", "Search SKU or medicine...")}
                      value={summarySearch}
                      onChange={(e) => setSummarySearch(e.target.value)}
                      className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl bg-white text-xs w-60"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!loadingSales && salesActiveDates.length === 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                      {isPt
                        ? `Sem vendas diárias (> 0) registadas em ${salesMonth}`
                        : `No daily sales (> 0) recorded in ${salesMonth} yet`}
                    </span>
                  )}
                  {selectedWhId === "ALL" && (
                    <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                      {t("reports.multiSheetNote", "Excel: Consolidated + Branch Tabs")}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleExportSummaryExcel}
                    disabled={!filteredSummaryItems.length}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t("common.exportExcel", "Export Excel")}</span>
                  </button>
                </div>
              </div>

              {/* Mobile Stock Summary Cards (< 1024px) */}
              <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {loadingSummary ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("common.loading", "Loading...")}
                  </div>
                ) : !(summaryData?.columns?.length) ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("reports.noCompletedSummary", "No completed monthly inventory cycles found yet.")}
                  </div>
                ) : (
                  filteredSummaryItems.map((it) => (
                    <button
                      key={`mob-sum-${it.product_id}`}
                      type="button"
                      onClick={() => setSelectedSummaryDetail(it)}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-white text-left space-y-2 hover:border-indigo-300 cursor-pointer w-full"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-black text-slate-900 break-words">{it.product_name}</div>
                          <div className="text-[11px] font-mono text-indigo-700 truncate mt-0.5">{it.sku}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[10px] font-bold text-slate-400 uppercase">{t("reports.colLatestClosing", "Latest")}</div>
                          <div className="text-base font-black font-mono text-indigo-700">
                            {(it.latest_closing || 0).toLocaleString()}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1.5 border-t border-slate-100">
                        <span>{summaryData.columns.length} {t("reports.cyclesLabel", "monthly files")}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </button>
                  ))
                )}
              </div>

              {/* Desktop Monthly Stock Balance Summary Table */}
              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-20 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4 sticky left-0 z-30 bg-slate-50">{t("products.cols.productCode", "SKU")}</th>
                      <th className="py-3 px-4 min-w-[230px] sticky left-[140px] z-30 bg-slate-50 border-r border-slate-200">
                        {t("products.cols.productName", "Product Name")}
                      </th>
                      {(summaryActiveColumns || []).map((col) => (
                        <th key={col.col_key} title={col.cycle_code || col.cycle_month} className="py-2.5 px-4 text-right font-mono whitespace-nowrap">
                          <div className="text-[11px] font-black text-indigo-800">{col.cycle_month}</div>
                          <div className="text-[9px] text-slate-500">{formatShortDate(col.period_end_date)}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingSummary ? (
                      <tr>
                        <td colSpan={2 + summaryActiveColumns.length} className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : !summaryActiveColumns.length ? (
                      <tr>
                        <td colSpan={2 + summaryActiveColumns.length} className="p-8 text-center text-slate-400">
                          {t("reports.noCompletedSummary", "No completed monthly inventory cycles found yet.")}
                        </td>
                      </tr>
                    ) : (
                      filteredSummaryItems.map((it) => (
                        <tr key={it.product_id} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap sticky left-0 bg-white">
                            {it.sku}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-slate-900 sticky left-[140px] bg-white border-r border-slate-100">
                            {it.product_name}
                          </td>
                          {summaryActiveColumns.map((col) => (
                            <td key={col.col_key} className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                              {(it.balances_by_col?.[col.col_key] || 0).toLocaleString()}
                            </td>
                          ))}
                        </tr>
                      ))
                    )}
                  </tbody>
                  {filteredSummaryItems.length > 0 && summaryActiveColumns.length > 0 && (
                    <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 font-black text-slate-900">
                      <tr>
                        <td className="py-2.5 px-4 sticky left-0 bg-slate-100">{t("common.total", "Total")}</td>
                        <td className="py-2.5 px-4 sticky left-[140px] bg-slate-100 border-r border-slate-200">
                          {filteredSummaryItems.length} {t("common.skus", "SKUs")}
                        </td>
                        {summaryActiveColumns.map((col) => (
                          <td key={`stot-${col.col_key}`} className="py-2.5 px-4 text-right font-mono text-indigo-800 whitespace-nowrap">
                            {filteredSummaryItems.reduce((s, r) => s + (r.balances_by_col?.[col.col_key] || 0), 0).toLocaleString()}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          )}

          {/* ================= TAB 5: ALL EXPIRIES REPORT ================= */}
          {activeTab === "expiries" && (
            <div className="p-4 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    <span className="font-bold text-slate-600">{t("reports.urgencyLabel", "Expiry Tier:")}</span>
                    <PortalSelect
                      value={expUrgency}
                      onChange={(val) => setExpUrgency(val)}
                      searchable={false}
                      menuMinWidth={160}
                      title={t("reports.urgencyLabel", "Expiry Tier")}
                      options={[
                        { value: "ALL", label: t("common.all", "All Tiers") },
                        { value: "EXPIRED", label: t("reports.urgExpired", "Expired") },
                        { value: "CRITICAL", label: t("reports.urgCritical", "Critical (≤30d)") },
                        { value: "WARNING", label: t("reports.urgWarning", "Warning (31–60d)") },
                        { value: "NOTICE", label: t("reports.urgNotice", "Notice (61–90d)") },
                        { value: "OK", label: t("reports.urgOk", "Safe (>90d)") },
                      ]}
                      className="font-bold text-slate-900 bg-transparent px-1 py-0.5 focus:ring-0"
                    />
                  </div>

                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder={t("reports.searchExpiryPlaceholder", "Search SKU, medicine or batch...")}
                      value={expSearch}
                      onChange={(e) => setExpSearch(e.target.value)}
                      className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-xl bg-white text-xs w-64"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!loadingSales && salesActiveDates.length === 0 && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                      {isPt
                        ? `Sem vendas diárias (> 0) registadas em ${salesMonth}`
                        : `No daily sales (> 0) recorded in ${salesMonth} yet`}
                    </span>
                  )}
                  {selectedWhId === "ALL" && (
                    <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                      {t("reports.multiSheetNote", "Excel: Consolidated + Branch Tabs")}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleExportExpiriesExcel}
                    disabled={!filteredExpItems.length}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>{t("common.exportExcel", "Export Excel")}</span>
                  </button>
                </div>
              </div>

              {expData?.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-bold text-slate-500 uppercase">{t("reports.expTotalLots", "Active Lots")}</div>
                    <div className="text-base font-black font-mono text-slate-900">{expData.summary.total_lots}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                    <div className="text-[10px] font-bold text-rose-700 uppercase">{t("reports.urgExpired", "Expired")}</div>
                    <div className="text-base font-black font-mono text-rose-800">{expData.summary.expired_count}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-orange-50 border border-orange-200">
                    <div className="text-[10px] font-bold text-orange-700 uppercase">{t("reports.urgCritical", "Critical ≤30d")}</div>
                    <div className="text-base font-black font-mono text-orange-800">{expData.summary.critical_count}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-[10px] font-bold text-amber-700 uppercase">{t("reports.urgWarning", "Warning (31–60d)")}</div>
                    <div className="text-base font-black font-mono text-amber-800">{expData.summary.warning_count}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200">
                    <div className="text-[10px] font-bold text-sky-700 uppercase">{t("reports.urgNotice", "Notice (61–90d)")}</div>
                    <div className="text-base font-black font-mono text-sky-800">{expData.summary.notice_count}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
                    <div className="text-[10px] font-bold text-indigo-700 uppercase">{t("common.units", "Total Units")}</div>
                    <div className="text-base font-black font-mono text-indigo-900">{(expData.summary.total_units || 0).toLocaleString()}</div>
                  </div>
                </div>
              )}

              {/* Mobile Expiry Cards (< 1024px) */}
              <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {loadingExp ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("common.loading", "Loading...")}
                  </div>
                ) : filteredExpItems.length === 0 ? (
                  <div className="col-span-full p-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl">
                    {t("reports.noExpiriesFound", "No active expiry batches found.")}
                  </div>
                ) : (
                  filteredExpItems.map((it, idx) => (
                    <button
                      key={`mob-exp-${it.warehouse_id}-${it.product_id}-${it.batch_number}-${idx}`}
                      type="button"
                      onClick={() => setSelectedExpDetail(it)}
                      className="p-3.5 rounded-2xl border border-slate-200 bg-white text-left space-y-2 hover:border-indigo-300 cursor-pointer w-full"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-black text-slate-900 break-words">{it.product_name}</div>
                          <div className="text-[11px] font-mono text-indigo-700 truncate mt-0.5">
                            {it.sku} • {it.warehouse_name}
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 whitespace-nowrap ${
                          it.urgency === "EXPIRED" || it.urgency === "CRITICAL"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : it.urgency === "WARNING"
                            ? "bg-amber-50 text-amber-700 border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border-emerald-200"
                        }`}>
                          {formatExpiryMonthYear(it.expiry_date)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 pt-1.5 border-t border-slate-100">
                        <span>{it.batch_number} • <strong>{(it.remaining_units || 0).toLocaleString()}</strong> {t("common.units", "units")}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </button>
                  ))
                )}
              </div>

              {/* Desktop Expiries Table */}
              <div className="hidden lg:block overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">{t("products.cols.productCode", "SKU")}</th>
                      <th className="py-3 px-4 min-w-[210px]">{t("products.cols.productName", "Product Name")}</th>
                      <th className="py-3 px-4">{t("common.warehouse", "Warehouse")}</th>
                      <th className="py-3 px-4">{t("reports.colBatchNo", "Batch #")}</th>
                      <th className="py-3 px-4 text-center">{t("reports.colExpiryDate", "Expiry")}</th>
                      <th className="py-3 px-4 text-right">{t("reports.colDaysLeft", "Days Left")}</th>
                      <th className="py-3 px-4 text-center">{t("reports.colUrgency", "Tier")}</th>
                      <th className="py-3 px-4 text-right">{isPt ? "Caixas" : "Cartons"}</th>
                      <th className="py-3 px-4 text-right">{isPt ? "Avulso" : "Loose"}</th>
                      <th className="py-3 px-4 text-right bg-indigo-50/70 text-indigo-950 font-black">{t("common.units", "Total Units")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {loadingExp ? (
                      <tr>
                        <td colSpan="10" className="p-8 text-center text-slate-400">
                          {t("common.loading", "Loading...")}
                        </td>
                      </tr>
                    ) : filteredExpItems.length === 0 ? (
                      <tr>
                        <td colSpan="10" className="p-8 text-center text-slate-400">
                          {t("reports.noExpiriesFound", "No active expiry batches found.")}
                        </td>
                      </tr>
                    ) : (
                      filteredExpItems.map((it, idx) => (
                        <tr key={`${it.warehouse_id}-${it.product_id}-${it.batch_number}-${idx}`} className="hover:bg-slate-50/60">
                          <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">{it.sku}</td>
                          <td className="py-2.5 px-4 font-bold text-slate-900">{it.product_name}</td>
                          <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">{it.warehouse_name}</td>
                          <td className="py-2.5 px-4 font-mono text-slate-700 whitespace-nowrap">{it.batch_number}</td>
                          <td className="py-2.5 px-4 text-center font-mono font-bold whitespace-nowrap">{formatShortDate(it.expiry_date)}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold">
                            <span className={it.days_remaining <= 30 ? "text-rose-700" : it.days_remaining <= 90 ? "text-amber-700" : "text-slate-700"}>
                              {it.days_remaining}d
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-black border ${
                              it.urgency === "EXPIRED" || it.urgency === "CRITICAL"
                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                : it.urgency === "WARNING"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : it.urgency === "NOTICE"
                                ? "bg-sky-50 text-sky-700 border-sky-200"
                                : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}>
                              {it.urgency}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono">{it.remaining_cartons}</td>
                          <td className="py-2.5 px-4 text-right font-mono">{it.loose_units}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-black text-indigo-900 bg-indigo-50/30 whitespace-nowrap">
                            {(it.remaining_units || 0).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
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
      {/* Monthly Sales SKU Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedSalesDetail)}
        onClose={() => setSelectedSalesDetail(null)}
        title={selectedSalesDetail?.product_name || ""}
        subtitle={selectedSalesDetail ? `${selectedSalesDetail.sku} • ${salesMonth}` : ""}
      >
        {selectedSalesDetail && (
          <div className="space-y-2.5">
            <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between">
              <span className="text-xs font-bold text-indigo-800">{t("reports.colTotalSales", "Total Sales")}</span>
              <span className="text-xl font-black font-mono text-indigo-950">
                {(selectedSalesDetail.total_sales || 0).toLocaleString()} {t("common.units", "units")}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs font-mono">
              {salesMonthDates.map((d) => (
                <div key={d} className="p-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <span className="text-slate-500">{formatShortDate(d)}</span>
                  <strong className="text-slate-900">{(selectedSalesDetail.sales_by_date?.[d] || 0).toLocaleString()}</strong>
                </div>
              ))}
            </div>
          </div>
        )}
      </ResponsiveDetailSheet>

      {/* Stock Balance Summary SKU Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedSummaryDetail)}
        onClose={() => setSelectedSummaryDetail(null)}
        title={selectedSummaryDetail?.product_name || ""}
        subtitle={selectedSummaryDetail?.sku || ""}
      >
        {selectedSummaryDetail && (
          <div className="space-y-2 text-xs font-mono">
            {(summaryData?.columns || []).map((col) => (
              <div key={col.col_key} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-indigo-800">{col.cycle_code || col.cycle_month}</div>
                  <div className="text-[10px] text-slate-500">{formatShortDate(col.period_end_date)}</div>
                </div>
                <strong className="text-sm text-slate-900">{(selectedSummaryDetail.balances_by_col?.[col.col_key] || 0).toLocaleString()}</strong>
              </div>
            ))}
          </div>
        )}
      </ResponsiveDetailSheet>

      {/* All Expiries Detail Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedExpDetail)}
        onClose={() => setSelectedExpDetail(null)}
        title={selectedExpDetail?.product_name || ""}
        subtitle={selectedExpDetail ? `${selectedExpDetail.sku} • ${selectedExpDetail.warehouse_name}` : ""}
      >
        {selectedExpDetail && (
          <div className="grid grid-cols-2 gap-2 text-xs font-mono">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans text-slate-500">{t("reports.colBatchNo", "Batch #")}</div>
              <strong>{selectedExpDetail.batch_number}</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900">
              <div className="text-[10px] font-sans">{t("reports.colExpiryDate", "Expiry Date")}</div>
              <strong>{formatShortDate(selectedExpDetail.expiry_date)} ({selectedExpDetail.days_remaining}d)</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans text-slate-500">{isPt ? "Caixas / Avulso" : "Cartons / Loose"}</div>
              <strong>{selectedExpDetail.remaining_cartons} / {selectedExpDetail.loose_units}</strong>
            </div>
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900">
              <div className="text-[10px] font-sans">{t("common.units", "Total Units")}</div>
              <strong>{(selectedExpDetail.remaining_units || 0).toLocaleString()}</strong>
            </div>
          </div>
        )}
      </ResponsiveDetailSheet>
    </div>
  );
}
