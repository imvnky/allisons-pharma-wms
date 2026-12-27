import React, { useEffect, useState, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import { formatExpiryMonthYear } from "../components/FefoExpiryBadges";
import {
  FileSpreadsheet,
  ArrowRight,
  AlertTriangle,
  Boxes,
  Truck,
  Clock,
  CheckCircle2,
  Ship,
  Activity,
  ArrowUpRight,
  RefreshCw,
  XCircle,
  TrendingDown,
  Search
} from "lucide-react";

export default function DashboardPage({ setCurrentView }) {
  const { user, activeWarehouse } = useAuth();
  const { language, t } = useLanguage();
  const isPt = language === "pt";
  const roleCode = user?.role?.code || "";
  const isSuperAdmin = roleCode === "SUPER_ADMIN";
  const isHQAdmin = roleCode === "HQ_ADMIN";
  const isAdmin = isSuperAdmin || isHQAdmin;

  const [summary, setSummary] = useState({
    is_consolidated: false,
    total_physical_units: 0,
    total_required_units: 0,
    total_difference_units: 0,
    total_sales_units: 0,
    discrepancy_count: 0,
    total_skus: 0,
    counted_skus: 0,
    progress_pct: 0,
    accuracy_pct: 100.0,
    status_text: "Audit In Progress",
    daily_sales_status: [],
    sales_uploaded_count: 0,
    sales_total_warehouses: 0,
    pending_transfers: 0,
  });

  const [nearExpiryData, setNearExpiryData] = useState({
    months: 8,
    tier_counts: { red_3m: 0, orange_6m: 0, yellow_8m: 0, total: 0 },
    consolidated_items: [],
    by_warehouse: [],
  });
  const [expiryMonths, setExpiryMonths] = useState(8);
  const [expiryWhTab, setExpiryWhTab] = useState("HQ");

  const [discrepancyData, setDiscrepancyData] = useState({
    total_discrepancies: 0,
    by_warehouse: [],
    items: [],
  });
  const [discrepancyWhFilter, setDiscrepancyWhFilter] = useState("ALL");

  const [runwayData, setRunwayData] = useState({
    tier_counts: { critical_7d: 0, watch_15d: 0, healthy: 0, moving_skus: 0, total: 0 },
    consolidated_items: [],
    by_warehouse: [],
  });
  const [runwayWhTab, setRunwayWhTab] = useState("HQ");
  const [runwaySearch, setRunwaySearch] = useState("");
  const [runwayMovingOnly, setRunwayMovingOnly] = useState(true);

  const [logistics, setLogistics] = useState({
    latest_arrival: null,
    latest_transfer: null,
    sales_today: 0,
  });
  const [feed, setFeed] = useState([]);
  const [loading, setLoading] = useState(true);

  const effectiveWhParam =
    activeWarehouse?.id || (isAdmin ? "ALL" : user?.warehouse?.id || 1);

  useEffect(() => {
    setExpiryWhTab(isSuperAdmin ? "HQ" : "FIRST");
    setDiscrepancyWhFilter("ALL");
    setRunwayWhTab("HQ");
  }, [effectiveWhParam, isSuperAdmin]);

  useEffect(() => {
    loadDashboardData();
  }, [effectiveWhParam]);

  useEffect(() => {
    loadNearExpiry(expiryMonths);
  }, [effectiveWhParam, expiryMonths]);

  async function loadNearExpiry(monthsVal) {
    try {
      const data = await apiRequest(
        `/dashboard/near-expiry?months=${monthsVal}&warehouse_id=${effectiveWhParam}`
      );
      if (data) setNearExpiryData(data);
    } catch (err) {
      console.error("Near expiry load error:", err);
    }
  }

  async function loadDashboardData() {
    setLoading(true);
    try {
      const [sumData, discData, logData, feedData, rwData] = await Promise.all([
        apiRequest(`/dashboard/summary?warehouse_id=${effectiveWhParam}`),
        apiRequest(`/dashboard/discrepancies?warehouse_id=${effectiveWhParam}`),
        apiRequest(`/dashboard/logistics-inflow?warehouse_id=${effectiveWhParam}`),
        apiRequest(`/dashboard/live-stream?warehouse_id=${effectiveWhParam}`),
        isAdmin
          ? apiRequest(`/dashboard/stock-runway?warehouse_id=${effectiveWhParam}`).catch(() => null)
          : Promise.resolve(null),
      ]);

      if (sumData) setSummary(sumData);
      if (discData) setDiscrepancyData(discData);
      if (logData) setLogistics(logData);
      if (feedData) setFeed(feedData);
      if (rwData) setRunwayData(rwData);
    } catch (err) {
      console.error("Dashboard data load error:", err);
    } finally {
      setLoading(false);
    }
  }

  const isConsolidated = Boolean(summary?.is_consolidated || activeWarehouse?.id === "ALL");

  // Resolve visible Near Expiry rows + counts based on role & active sub-tab
  const { visibleExpiryRows, visibleTierCounts } = useMemo(() => {
    const whList = nearExpiryData.by_warehouse || [];
    if (!isConsolidated || whList.length <= 1) {
      const rows = nearExpiryData.consolidated_items || whList[0]?.items || [];
      return {
        visibleExpiryRows: rows,
        visibleTierCounts: nearExpiryData.tier_counts || {
          red_3m: rows.filter((r) => r.expiry_tier === "RED_3M").length,
          orange_6m: rows.filter((r) => r.expiry_tier === "ORANGE_6M").length,
          yellow_8m: rows.filter((r) => r.expiry_tier === "YELLOW_8M").length,
          total: rows.length,
        },
      };
    }

    if (expiryWhTab === "HQ") {
      return {
        visibleExpiryRows: nearExpiryData.consolidated_items || [],
        visibleTierCounts: nearExpiryData.tier_counts || { red_3m: 0, orange_6m: 0, yellow_8m: 0, total: 0 },
      };
    }

    const targetWh =
      expiryWhTab === "FIRST"
        ? whList[0]
        : whList.find((w) => String(w.warehouse_id) === String(expiryWhTab)) || whList[0];

    const rows = targetWh?.items || [];
    return {
      visibleExpiryRows: rows,
      visibleTierCounts: {
        red_3m: targetWh?.red_3m ?? 0,
        orange_6m: targetWh?.orange_6m ?? 0,
        yellow_8m: targetWh?.yellow_8m ?? 0,
        total: rows.length,
      },
    };
  }, [nearExpiryData, isConsolidated, expiryWhTab]);

  // Resolve visible discrepancies filtered by optional warehouse pill
  const visibleDiscrepancies = useMemo(() => {
    const all = discrepancyData.items || [];
    if (!isConsolidated || discrepancyWhFilter === "ALL") return all;
    return all.filter((it) => String(it.warehouse_id) === String(discrepancyWhFilter));
  }, [discrepancyData.items, isConsolidated, discrepancyWhFilter]);

  // Resolve visible stock runway rows + counts for Super Admin & HQ Admin
  const { visibleRunwayRows, visibleRunwayCounts } = useMemo(() => {
    const whList = runwayData.by_warehouse || [];
    let baseRows = [];
    let counts = { critical_7d: 0, watch_15d: 0, healthy: 0, moving_skus: 0 };

    if (!isConsolidated || whList.length <= 1 || runwayWhTab === "HQ") {
      baseRows = runwayData.consolidated_items || whList[0]?.items || [];
      counts = runwayData.tier_counts || {
        critical_7d: baseRows.filter((r) => r.runway_tier === "CRITICAL_7D").length,
        watch_15d: baseRows.filter((r) => r.runway_tier === "WATCH_15D").length,
        healthy: baseRows.filter((r) => r.runway_tier === "HEALTHY").length,
        moving_skus: baseRows.filter((r) => (r.avg_daily_sales || 0) > 0).length,
      };
    } else {
      const targetWh = whList.find((w) => String(w.warehouse_id) === String(runwayWhTab)) || whList[0];
      baseRows = targetWh?.items || [];
      counts = {
        critical_7d: targetWh?.critical_7d ?? 0,
        watch_15d: targetWh?.watch_15d ?? 0,
        healthy: targetWh?.healthy ?? 0,
        moving_skus: targetWh?.moving_skus ?? 0,
      };
    }

    const q = runwaySearch.trim().toLowerCase();
    const filtered = baseRows.filter((it) => {
      if (runwayMovingOnly && !(it.avg_daily_sales > 0)) return false;
      if (!q) return true;
      return (
        (it.product_name || "").toLowerCase().includes(q) ||
        (it.sku || "").toLowerCase().includes(q)
      );
    });

    return { visibleRunwayRows: filtered, visibleRunwayCounts: counts };
  }, [runwayData, isConsolidated, runwayWhTab, runwaySearch, runwayMovingOnly]);

  const salesList = summary.daily_sales_status || [];
  const allSalesUploaded =
    salesList.length > 0 && salesList.every((s) => Boolean(s.uploaded));

  return (
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3.5 lg:gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top Banner & Quick Controls */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-black text-slate-900 tracking-tight">
              {t("dashboard.stockPerformance", "Warehouse Stock Performance")}
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-bold">
              {activeWarehouse?.id === "ALL"
                ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)")
                : activeWarehouse?.name || summary.warehouse_name}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("dashboard.stockPerformanceSubtitle", "Real-time physical audit surveillance, container intake, and inter-warehouse balance.")}
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => {
              loadDashboardData();
              loadNearExpiry(expiryMonths);
            }}
            title={t("common.refresh", "Refresh Live Metrics")}
            className="p-2 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 rounded-xl text-xs font-bold transition-colors shadow-2xs cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-indigo-600" : ""}`} />
          </button>
          <button
            onClick={() => setCurrentView("reconciliation")}
            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{t("dashboard.openDailySheet", "Open Daily Sheet")}</span>
          </button>
          <button
            onClick={() => setCurrentView("counting")}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Boxes className="w-3.5 h-3.5 text-indigo-600" />
            <span>{t("dashboard.floorTerminal", "Floor Terminal")}</span>
          </button>
        </div>
      </div>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-4 lg:space-y-6 pr-0.5">
        {/* 4 Core KPI Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 lg:gap-4">
          {/* KPI 1: Physical Stock Counted */}
          <div className="bento-card p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                {t("dashboard.physicalStockCounted", "Physical Stock Counted")}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full">
                <ArrowUpRight className="w-3 h-3 text-emerald-600" />
                <span>{summary.accuracy_pct}% {t("dashboard.accuracy", "Accurate")}</span>
              </span>
            </div>
            <div className="my-2">
              <div className="text-2xl font-black text-slate-900 tracking-tight">
                {(summary.total_physical_units || 0).toLocaleString()}{" "}
                <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {isConsolidated
                  ? t("dashboard.acrossAllWarehouses", "Consolidated across all warehouses")
                  : t("dashboard.verifiedFloorTotals", "Verified floor count totals")}
              </div>
            </div>
            <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
              <div
                className="bg-gradient-to-r from-indigo-600 to-blue-500 h-1.5 rounded-full transition-all duration-500"
                style={{ width: `${Math.min(100, summary.progress_pct || 5)}%` }}
              ></div>
            </div>
          </div>

          {/* KPI 2: Audit Completion Progress */}
          <div className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                {t("dashboard.auditProgress", "Audit Progress")}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2 py-0.5 rounded-full">
                <Activity className="w-3 h-3 text-indigo-600" />
                <span>{summary.progress_pct}% {t("common.finished", "Finished")}</span>
              </span>
            </div>
            <div className="my-2">
              <div className="text-2xl font-black text-slate-900 tracking-tight">
                {summary.monthly_cycle_active
                  ? summary.status_text === "Inventory Reconciled"
                    ? t("dashboard.inventoryReconciled", "Inventory Reconciled")
                    : t("dashboard.auditInProgress", "Audit In Progress")
                  : t("dashboard.cycleClosedStatus", "Cycle Closed")}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 truncate">
                {summary.monthly_cycle_active
                  ? `${summary.counted_skus} / ${summary.total_skus} ${t("dashboard.skusCounted", "SKUs counted today")}`
                  : Array.isArray(summary.completed_cycle_codes) && summary.completed_cycle_codes.length > 0
                  ? `${t("dashboard.lastAuditLabel", "Last Audit")}: ${summary.completed_cycle_codes.join(", ")}`
                  : `${summary.counted_skus} / ${summary.total_skus} ${t("dashboard.skusCounted", "SKUs counted today")}`}
              </div>
            </div>
            <div className="text-[11px] font-semibold text-slate-500">
              {!summary.monthly_cycle_active
                ? t("dashboard.auditLockedSub", "Locked until next Monthly Inventory")
                : isConsolidated
                ? t("dashboard.allBranchesCombined", "Combined branch completion")
                : t("dashboard.branchAuditCycle", "Active branch daily status")}
            </div>
          </div>

          {/* KPI 3: Inbound Shipments & Transfers */}
          <div className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                {t("dashboard.inboundTransfers", "Inbound Transfers")}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200/80 px-2 py-0.5 rounded-full">
                <Truck className="w-3 h-3 text-amber-600" />
                <span>{summary.pending_transfers} {t("dashboard.pending", "Pending")}</span>
              </span>
            </div>
            <div className="my-2">
              <div className="text-2xl font-black text-slate-900 tracking-tight">
                {summary.pending_transfers} {t("dashboard.dispatches", "Active Dispatches")}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                {t("dashboard.awaitingSignOff", "Inter-warehouse transit awaiting receipt")}
              </div>
            </div>
            <button
              onClick={() => setCurrentView("shipments")}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors pt-1 cursor-pointer"
            >
              <span>{t("dashboard.reviewArrivalsBtn", "Review Arrivals & Transfers")}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {/* KPI 4: Daily Sales Sheet Upload Status (Warehouse Checkmarks) */}
          <div className="bento-card p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                {t("dashboard.dailySalesUploadedTitle", "Daily Sales Sheet")}
              </span>
              <span
                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                  allSalesUploaded
                    ? "text-emerald-700 bg-emerald-50 border-emerald-200/80"
                    : "text-amber-700 bg-amber-50 border-amber-200/80"
                }`}
              >
                {allSalesUploaded ? (
                  <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Clock className="w-3 h-3 text-amber-600" />
                )}
                <span>
                  {summary.sales_uploaded_count || 0}/{summary.sales_total_warehouses || salesList.length || 1}{" "}
                  {t("dashboard.uploadedLabel", "Uploaded")}
                </span>
              </span>
            </div>

            <div className="my-2 space-y-1.5">
              {salesList.length > 0 ? (
                salesList.map((s) => (
                  <div
                    key={s.warehouse_id}
                    className="flex items-center justify-between text-xs px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-100"
                  >
                    <span className="font-bold text-slate-800 truncate">
                      {(s.warehouse_name || "").split(" ")[0]}
                    </span>
                    {s.uploaded ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{s.uploaded_at || t("dashboard.uploadedDone", "Done")}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-rose-600 font-bold text-[11px]">
                        <XCircle className="w-3.5 h-3.5 text-rose-500" />
                        <span>{t("dashboard.pendingUpload", "Pending")}</span>
                      </span>
                    )}
                  </div>
                ))
              ) : (
                <div className="text-xs text-slate-400 py-2">
                  {t("common.loading", "Loading...")}
                </div>
              )}
            </div>

            <button
              onClick={() => setCurrentView("reconciliation")}
              className="text-xs font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 transition-colors pt-1 cursor-pointer"
            >
              <span>{t("dashboard.openDailySheet", "Open Daily Sheet")}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* Middle Section: Near Expiry Products (7 cols) & Stock Discrepancies (5 cols) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column (7 cols): Near Expiry Products (Before 8m | 6m | 3m, Yellow/Orange/Red) */}
          <div className="lg:col-span-7 bento-card p-6 flex flex-col justify-between space-y-4">
            <div className="flex flex-col gap-3 border-b border-slate-100 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900 tracking-tight flex items-center gap-2">
                    <Clock className="w-4 h-4 text-orange-600" />
                    <span>{t("dashboard.nearExpiryTitle", "Near Expiry Products")}</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t("dashboard.nearExpirySubtitle", "Color-coded shelf life alerts across active FEFO batches")}
                  </p>
                </div>

                {/* Expiry Horizon Switcher: Before 8 Months | 6 Months | 3 Months */}
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-bold text-slate-600 shrink-0">
                  {[8, 6, 3].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setExpiryMonths(m)}
                      className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                        expiryMonths === m
                          ? "bg-white text-slate-900 shadow-2xs font-bold"
                          : "hover:text-slate-900"
                      }`}
                    >
                      {isPt ? `${m} Meses` : `${m} Months`}
                    </button>
                  ))}
                </div>
              </div>

              {/* Color Tier Counters + Role-Aware Warehouse Breakdown Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-bold">
                  <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-300">
                    ≤ 3m: {visibleTierCounts.red_3m}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-300">
                    3–6m: {visibleTierCounts.orange_6m}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-yellow-50 text-yellow-800 border border-yellow-300">
                    6–8m: {visibleTierCounts.yellow_8m}
                  </span>
                </div>

                {isConsolidated && (nearExpiryData.by_warehouse || []).length > 1 && (
                  <div className="flex items-center gap-1 flex-wrap text-[11px] font-bold">
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() => setExpiryWhTab("HQ")}
                        className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                          expiryWhTab === "HQ"
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {t("dashboard.totalHqTab", "Total HQ")} ({nearExpiryData.tier_counts?.total || 0})
                      </button>
                    )}
                    {(nearExpiryData.by_warehouse || []).map((w, idx) => {
                      const active =
                        expiryWhTab === String(w.warehouse_id) ||
                        (expiryWhTab === "FIRST" && idx === 0);
                      return (
                        <button
                          key={w.warehouse_id}
                          type="button"
                          onClick={() => setExpiryWhTab(String(w.warehouse_id))}
                          className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                            active
                              ? "bg-indigo-600 text-white border-indigo-600"
                              : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {(w.warehouse_name || "").split(" ")[0]} ({w.total})
                        </button>
                      );
                    })}
                    {isHQAdmin && (
                      <button
                        type="button"
                        onClick={() => setExpiryWhTab("HQ")}
                        className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                          expiryWhTab === "HQ"
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        {t("common.all", "All")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Near Expiry List */}
            <div className="overflow-auto max-h-[260px] divide-y divide-slate-100">
              {visibleExpiryRows.length > 0 ? (
                visibleExpiryRows.slice(0, 25).map((item, idx) => {
                  const tier = item.expiry_tier || "YELLOW_8M";
                  const pillCls =
                    tier === "RED_3M"
                      ? "bg-rose-50 text-rose-700 border-rose-300"
                      : tier === "ORANGE_6M"
                      ? "bg-orange-50 text-orange-700 border-orange-300"
                      : "bg-yellow-50 text-yellow-800 border-yellow-300";
                  return (
                    <div
                      key={`${item.warehouse_id || 0}-${item.id || idx}`}
                      className="py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                          <span>{item.product_name}</span>
                          {isConsolidated && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold shrink-0">
                              {(item.warehouse_name || "").split(" ")[0]}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                          {item.sku} • {(item.units ?? item.remaining_units ?? 0).toLocaleString()} {t("common.units", "units")}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${pillCls}`}>
                          {formatExpiryMonthYear(item.expiry_date)} ({item.days_remaining}d)
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-12 text-center text-xs text-slate-400">
                  {isPt
                    ? `Nenhum medicamento a expirar nos próximos ${expiryMonths} meses.`
                    : `No batches expiring within the next ${expiryMonths} months.`}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-[11px] font-bold text-slate-500">
                {visibleExpiryRows.length} {t("alerts.colsExpiry.batchesFlagged", "Batches Flagged")}
              </span>
              <button
                onClick={() => setCurrentView("alerts")}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                {t("dashboard.viewAll", "View All")} →
              </button>
            </div>
          </div>

          {/* Right Column (5 cols): Stock Discrepancies Card (Replaces Top Monitored Medicines) */}
          <div className="lg:col-span-5 bento-card p-6 flex flex-col justify-between space-y-4">
            <div className="space-y-2.5 border-b border-slate-100 pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-black text-slate-900 tracking-tight flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    <span>{t("dashboard.discrepanciesTitle", "Stock Discrepancies")}</span>
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span>{t("dashboard.discrepanciesSubtitle", "Active variances between physical count & book stock")}</span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-bold font-mono">
                      {!isConsolidated && discrepancyData.cycle_code
                        ? discrepancyData.cycle_code
                        : t("dashboard.monthlyAuditLockedBadge", "Monthly Audit")}
                    </span>
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-black">
                  {visibleDiscrepancies.length} {t("dashboard.skus", "SKUs")}
                </span>
              </div>

              {isConsolidated && (discrepancyData.by_warehouse || []).length > 1 && (
                <div className="flex items-center gap-1 flex-wrap text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setDiscrepancyWhFilter("ALL")}
                    className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                      discrepancyWhFilter === "ALL"
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-slate-50 text-slate-600 border-slate-200"
                    }`}
                  >
                    {t("common.all", "All")} ({discrepancyData.total_discrepancies || 0})
                  </button>
                  {(discrepancyData.by_warehouse || []).map((w) => (
                    <button
                      key={w.warehouse_id}
                      type="button"
                      onClick={() => setDiscrepancyWhFilter(String(w.warehouse_id))}
                      className={`px-2 py-0.5 rounded-md border cursor-pointer ${
                        discrepancyWhFilter === String(w.warehouse_id)
                          ? "bg-rose-600 text-white border-rose-600"
                          : "bg-slate-50 text-slate-600 border-slate-200"
                      }`}
                    >
                      {(w.warehouse_name || "").split(" ")[0]} ({w.count})
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="divide-y divide-slate-100 overflow-y-auto max-h-[260px]">
              {visibleDiscrepancies.length > 0 ? (
                visibleDiscrepancies.slice(0, 20).map((d, idx) => (
                  <div
                    key={`${d.warehouse_id || 0}-${d.record_id || idx}`}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate flex items-center gap-1.5">
                        <span>{d.name}</span>
                        {isConsolidated && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold shrink-0">
                            {(d.warehouse_name || "").split(" ")[0]}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                        {d.sku} • {isPt ? "Razão" : "Book"}: {(d.required_stock || 0).toLocaleString()} {isPt ? "vs Fís" : "vs Phys"}:{" "}
                        {(d.physical_stock || 0).toLocaleString()}
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border shrink-0 ${
                        d.difference < 0
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {d.difference > 0 ? `+${d.difference}` : d.difference} un
                    </span>
                  </div>
                ))
              ) : (
                <div className="py-12 text-center text-xs text-slate-400">
                  {t("dashboard.zeroVariance", "All counted stock matches ledger")}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100">
              <button
                onClick={() => setCurrentView("alerts")}
                className="w-full py-2 px-3 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>{t("dashboard.inspectDiscrepanciesBtn", "Inspect Discrepancies")}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Bottom Section: Logistics Inflow & Live Audit Stream (6 + 6 cols; Physical Breakdown & Local Sales Deducted removed) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column (6 cols): Sea Shipments & Transfer Inflow */}
          <div className="lg:col-span-6 bento-card p-6 flex flex-col justify-between space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-sm font-black text-slate-900 tracking-tight">
                {t("dashboard.logisticsInflow", "Logistics & Transfer Inflow")}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t("dashboard.portShipmentsSubtitle", "Port shipments and inter-branch movement")}
              </p>
            </div>

            <div className="space-y-3">
              {logistics.latest_arrival ? (
                <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-100/90 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-indigo-600 text-white shadow-2xs">
                      <Ship className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900">{logistics.latest_arrival.title}</div>
                      <div className="text-[10px] text-slate-500">{logistics.latest_arrival.subtitle}</div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                    {logistics.latest_arrival.status}
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center gap-3">
                  <Ship className="w-4 h-4 text-slate-400" />
                  <div className="text-xs text-slate-500">
                    {t("dashboard.noShipmentsToday", "No inward shipments logged today.")}
                  </div>
                </div>
              )}

              {logistics.latest_transfer ? (
                <div className="p-3.5 rounded-xl bg-blue-50/60 border border-blue-100/90 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-blue-600 text-white shadow-2xs">
                      <Truck className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900">{logistics.latest_transfer.title}</div>
                      <div className="text-[10px] text-slate-500">{logistics.latest_transfer.subtitle}</div>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                    {logistics.latest_transfer.status}
                  </span>
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-100 flex items-center gap-3">
                  <Truck className="w-4 h-4 text-slate-400" />
                  <div className="text-xs text-slate-500">
                    {t("dashboard.noTransfersTransit", "No inter-warehouse transfers in transit.")}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={() => setCurrentView("shipments")}
              className="w-full py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>{t("dashboard.manageShipmentsBtn", "Manage Shipments & Transfers")}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right Column (6 cols): Live Floor Counting Audit Feed */}
          <div className="lg:col-span-6 bento-card p-6 flex flex-col justify-between space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                <h2 className="text-sm font-black text-slate-900 tracking-tight">
                  {t("dashboard.liveAuditStream", "Live Audit Stream")}
                </h2>
              </div>
              <span className="text-[10px] font-bold text-slate-400 uppercase">
                {t("dashboard.realTime", "Real-Time")}
              </span>
            </div>

            <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
              {feed.map((item, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100/70 transition-colors border border-slate-100"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="font-bold text-slate-900">{item.user}</div>
                    <span className="text-[10px] font-medium text-slate-400">{item.time}</span>
                  </div>
                  <div className="text-[10px] text-indigo-600 font-semibold">{item.role}</div>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">{item.text}</p>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
              <span className="text-slate-400">{t("dashboard.postgresAuditTrail", "PostgreSQL Audit Trail")}</span>
              <button
                onClick={() => setCurrentView("counting")}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                {t("dashboard.floorTerminal", "Floor Terminal")} →
              </button>
            </div>
          </div>
        </div>

        {/* Super Admin & HQ Admin Only: Stock Movement & Days Remaining Card */}
        {isAdmin && (
          <div className="bento-card p-6 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-sm font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <TrendingDown className="w-4 h-4 text-indigo-600" />
                  <span>{t("dashboard.runwayTitle", "Stock Movement & Days Remaining")}</span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t("dashboard.runwaySubtitle", "Estimated stock runway based on remaining balance and daily sales sheet velocity")}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-bold">
                  {t("dashboard.critical7d", "≤ 7d Critical")}: {visibleRunwayCounts.critical_7d}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 text-[11px] font-bold">
                  {t("dashboard.watch15d", "8–15d Watch")}: {visibleRunwayCounts.watch_15d}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold">
                  {t("dashboard.healthyRunway", "> 15d Healthy")}: {visibleRunwayCounts.healthy}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[11px] font-bold">
                  {visibleRunwayCounts.moving_skus} {t("dashboard.movingSkusCount", "Moving SKUs")}
                </span>
              </div>
            </div>

            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-64">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={runwaySearch}
                    onChange={(e) => setRunwaySearch(e.target.value)}
                    placeholder={t("dashboard.searchRunwayPlaceholder", "Search SKU or medicine name...")}
                    className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={runwayMovingOnly}
                    onChange={(e) => setRunwayMovingOnly(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>{t("dashboard.movingOnly", "Moving SKUs Only")}</span>
                </label>
              </div>

              {isConsolidated && (runwayData.by_warehouse || []).length > 1 && (
                <div className="flex items-center gap-1 flex-wrap text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setRunwayWhTab("HQ")}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                      runwayWhTab === "HQ"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {t("dashboard.totalHqTab", "Total HQ")}
                  </button>
                  {(runwayData.by_warehouse || []).map((w) => (
                    <button
                      key={w.warehouse_id}
                      type="button"
                      onClick={() => setRunwayWhTab(String(w.warehouse_id))}
                      className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                        runwayWhTab === String(w.warehouse_id)
                          ? "bg-indigo-600 text-white border-indigo-600"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {(w.warehouse_name || "").split(" ")[0]} ({w.moving_skus || 0})
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Mobile Stock Runway Cards (< 768px) */}
            <div className="md:hidden space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
              {visibleRunwayRows.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-slate-200 rounded-xl bg-slate-50">
                  {t("dashboard.noRunwayItems", "No products match the selected filter.")}
                </div>
              ) : (
                visibleRunwayRows.map((item) => {
                  const tier = item.runway_tier || "NO_MOVEMENT";
                  const badgeCls =
                    tier === "CRITICAL_7D"
                      ? "bg-rose-50 text-rose-700 border-rose-300"
                      : tier === "WATCH_15D"
                      ? "bg-orange-50 text-orange-700 border-orange-300"
                      : tier === "HEALTHY"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-50 text-slate-500 border-slate-200";
                  return (
                    <div
                      key={`mob-${item.warehouse_id || "HQ"}-${item.product_id}`}
                      className="p-3 rounded-xl border border-slate-200 bg-white space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-black text-slate-900 break-words">
                            {item.product_name}
                          </div>
                          <div className="text-[11px] font-mono text-indigo-700 truncate">
                            {item.sku} • <span className="font-sans text-slate-400">{item.category}</span>
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-black border shrink-0 ${badgeCls}`}>
                          {item.days_remaining !== null && item.days_remaining !== undefined
                            ? `~${item.days_remaining} ${t("dashboard.daysLeftLabel", "days")}`
                            : "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[11px] font-mono">
                        <span className="text-slate-600">
                          {t("dashboard.remainingCol", "Remaining")}:{" "}
                          <strong className="text-slate-900">{(item.remaining_units || 0).toLocaleString()}</strong>
                        </span>
                        <span className="text-slate-600">
                          {item.avg_daily_sales > 0
                            ? `${Number(item.avg_daily_sales).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${t("dashboard.perDayUnit", "/ day")} (${item.sales_days_count}d)`
                            : t("dashboard.noMovement", "No movement")}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop/Tablet Stock Runway Table (>= 768px) */}
            <div className="hidden md:block overflow-auto max-h-[320px] border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="py-2.5 px-4">{t("products.cols.productCode", "SKU")}</th>
                    <th className="py-2.5 px-4 min-w-[220px]">{t("products.cols.productName", "Product")}</th>
                    <th className="py-2.5 px-4 text-right">{t("dashboard.remainingCol", "Remaining Stock")}</th>
                    <th className="py-2.5 px-4 text-right">{t("dashboard.avgDailySalesCol", "Avg Daily Sales")}</th>
                    <th className="py-2.5 px-4 text-right">{t("dashboard.estDaysLeftCol", "Est. Stock Runway")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {visibleRunwayRows.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="py-8 text-center text-xs text-slate-400">
                        {t("dashboard.noRunwayItems", "No products match the selected filter.")}
                      </td>
                    </tr>
                  ) : (
                    visibleRunwayRows.map((item) => {
                      const tier = item.runway_tier || "NO_MOVEMENT";
                      const badgeCls =
                        tier === "CRITICAL_7D"
                          ? "bg-rose-50 text-rose-700 border-rose-300"
                          : tier === "WATCH_15D"
                          ? "bg-orange-50 text-orange-700 border-orange-300"
                          : tier === "HEALTHY"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-50 text-slate-500 border-slate-200";
                      return (
                        <tr key={`${item.warehouse_id || "HQ"}-${item.product_id}`} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">
                            {item.sku}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-bold text-slate-900">{item.product_name}</div>
                            <div className="text-[10px] text-slate-400">{item.category}</div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900">
                            {(item.remaining_units || 0).toLocaleString()} {t("common.units", "units")}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-700">
                            {item.avg_daily_sales > 0 ? (
                              <span>
                                {Number(item.avg_daily_sales).toLocaleString(undefined, { maximumFractionDigits: 1 })}{" "}
                                {t("dashboard.perDayUnit", "/ day")}
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({item.sales_days_count}d)
                                </span>
                              </span>
                            ) : (
                              <span className="text-slate-400 font-sans">
                                {t("dashboard.noMovement", "No movement")}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full font-mono text-[11px] font-black border ${badgeCls}`}>
                              {item.days_remaining !== null && item.days_remaining !== undefined
                                ? `~${item.days_remaining} ${t("dashboard.daysLeftLabel", "days")}`
                                : "—"}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
