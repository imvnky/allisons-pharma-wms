import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import { exportToXlsx, XLSX_STYLE } from "../utils/exportUtils";
import PortalSelect from "../components/PortalSelect";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import FefoExpiryBadges, { formatFefoLotsForExcel, formatShortDate } from "../components/FefoExpiryBadges";
import {
  Globe,
  Activity,
  Search,
  Filter,
  FileSpreadsheet,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Building2,
  ArrowUpRight,
  ChevronRight,
  TrendingUp,
  MapPin,
  Sparkles
} from "lucide-react";

export default function HQMasterPage() {
  const { language, t } = useLanguage();
  const isPt = language === "pt";
  const [tab, setTab] = useState("monitor"); // 'monitor' | 'master'
  const [warehouseStatuses, setWarehouseStatuses] = useState([]);
  const [masterInventory, setMasterInventory] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split("T")[0]);

  // Filters
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [salesFilter, setSalesFilter] = useState("ALL");
  const [selectedMasterIdx, setSelectedMasterIdx] = useState(null);

  useEffect(() => {
    loadHQData();
  }, [selectedDate, categoryFilter, salesFilter]);

  useEffect(() => {
    apiRequest("/products/categories")
      .then((cats) => setCategories(cats || []))
      .catch(console.warn);
  }, []);

  function loadHQData() {
    apiRequest(`/hq/warehouse-status?audit_date=${selectedDate}`)
      .then((d) => setWarehouseStatuses(d || []))
      .catch(console.log);

    let url = `/hq/master-inventory?audit_date=${selectedDate}`;
    if (categoryFilter !== "All") url += `&product_category=${categoryFilter}`;
    if (salesFilter !== "ALL") url += `&sales_tier=${salesFilter}`;

    apiRequest(url)
      .then((data) => setMasterInventory(data.records || []))
      .catch(console.log);
  }

  const filteredMaster = masterInventory.filter(
    (item) =>
      item.product_name.toLowerCase().includes(search.toLowerCase()) ||
      item.sku.toLowerCase().includes(search.toLowerCase())
  );

  function handleExportMasterExcel() {
    if (!filteredMaster.length) return;
    const S = XLSX_STYLE;
    const headers = isPt
      ? [
          "SKU",
          "Descrição",
          "Categoria",
          "Validade (FEFO)",
          "Estoque Mulemba",
          "Estoque Palanca",
          "Estoque Lobito",
          "Total Físico Angola",
          "Vendas Hoje",
          "Variação Líquida"
        ]
      : [
          "SKU",
          "Description",
          "Category",
          "Expiry (FEFO)",
          "Mulemba Stock",
          "Palanca Stock",
          "Lobito Stock",
          "Total Angola Physical",
          "Sales Today",
          "Net Variance"
        ];

    const richRows = [
      {
        height: 22,
        cells: [
          { v: t("hq.tabMaster", "Master Angola Inventory"), s: S.BANNER_CENTER_BOLD },
          { v: `${isPt ? "Data" : "Date"}: ${formatShortDate(selectedDate)}`, s: S.BANNER_INFO },
          { v: `${isPt ? "Categoria" : "Category"}: ${categoryFilter}`, s: S.BANNER_INFO },
          { v: `${filteredMaster.length} SKUs`, s: S.BANNER_INFO },
          ...Array.from({ length: headers.length - 4 }, () => ({ v: "", s: S.BANNER_INFO }))
        ]
      },
      {
        height: 23,
        cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
      }
    ];

    let sumMul = 0;
    let sumPal = 0;
    let sumLob = 0;
    let sumTot = 0;
    let sumSales = 0;
    let sumDiff = 0;

    filteredMaster.forEach((item) => {
      const m = Number(item.mulemba_stock) || 0;
      const p = Number(item.palanca_stock) || 0;
      const l = Number(item.lobito_stock) || 0;
      const tot = Number(item.total_angola_stock) || 0;
      const sl = Number(item.total_sales_today) || 0;
      const df = Number(item.net_difference) || 0;

      sumMul += m;
      sumPal += p;
      sumLob += l;
      sumTot += tot;
      sumSales += sl;
      sumDiff += df;

      richRows.push({
        height: 19,
        cells: [
          { v: item.sku || "", s: S.CELL_CENTER },
          { v: item.product_name || "", s: S.CELL_LEFT },
          { v: item.category || "", s: S.CELL_LEFT },
          { v: formatFefoLotsForExcel(item.expiry_lots, isPt, false), s: S.CELL_LEFT },
          { v: m, s: S.CELL_RIGHT },
          { v: p, s: S.CELL_RIGHT },
          { v: l, s: S.CELL_RIGHT },
          { v: tot, s: S.CELL_RIGHT },
          { v: sl, s: S.CELL_RIGHT },
          { v: df, s: S.CELL_RIGHT }
        ]
      });
    });

    richRows.push({
      height: 21,
      cells: [
        { v: "", s: S.TOTAL_LABEL },
        { v: isPt ? "Total Geral" : "Grand Total", s: S.TOTAL_LABEL },
        { v: "", s: S.TOTAL_LABEL },
        { v: "", s: S.TOTAL_LABEL },
        { v: sumMul, s: S.TOTAL_PLAIN_RIGHT },
        { v: sumPal, s: S.TOTAL_PLAIN_RIGHT },
        { v: sumLob, s: S.TOTAL_PLAIN_RIGHT },
        { v: sumTot, s: S.TOTAL_PLAIN_RIGHT },
        { v: sumSales, s: S.TOTAL_PLAIN_RIGHT },
        { v: sumDiff, s: S.TOTAL_PLAIN_RIGHT }
      ]
    });

    const filename = isPt
      ? `Inventario_Master_Angola_${selectedDate}.xlsx`
      : `Master_Angola_Inventory_${selectedDate}.xlsx`;
    exportToXlsx(filename, [
      {
        name: "Master Angola",
        colWidths: [18, 36, 22, 42, 16, 16, 16, 20, 14, 14],
        richRows
      }
    ]);
  }

  const nationalStock = masterInventory.reduce((acc, i) => acc + (i.total_angola_stock || 0), 0);
  const nationalSales = masterInventory.reduce((acc, i) => acc + (i.total_sales_today || 0), 0);
  const nationalDiff = masterInventory.reduce((acc, i) => acc + (i.net_difference || 0), 0);

  return (
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3.5 lg:gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Globe className="w-5 h-5 text-indigo-600" />
              <span>{t("hq.title", "Headquarters (HQ) National Master Control")}</span>
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[10px] font-bold">
              {t("common.allWarehouses", "All Angola Branches")}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("hq.subtitle", "Consolidated pharmaceutical inventory surveillance across Luanda North, Luanda South, and Benguela.")}
          </p>
        </div>

        {/* Tab switch pills */}
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs">
          <button
            onClick={() => setTab("monitor")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${tab === "monitor"
                ? "bg-white text-indigo-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>{t("hq.tabMonitor", "Live Audit Monitor")}</span>
          </button>
          <button
            onClick={() => setTab("master")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${tab === "master"
                ? "bg-white text-indigo-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>{t("hq.tabMaster", "Master Angola Inventory")}</span>
          </button>
        </div>
      </div>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-6 pr-0.5">
      {/* National KPI Strip (PaceUI Bento Stat Row) */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("hq.nationalStock", "Total Angola Physical Stock")}
          </div>
          <div className="text-2xl font-black text-indigo-700 mt-1">
            {nationalStock.toLocaleString()} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{t("hq.branchSubtitle", "Mulemba + Palanca + Lobito")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("hq.nationalSales", "National Daily Sales")}
          </div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {nationalSales.toLocaleString()} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{t("hq.bookedBranches", "Booked across 3 branches")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("hq.branchesFinalized", "Branches Finalized")}
          </div>
          <div className="text-2xl font-black text-emerald-600 mt-1">
            {warehouseStatuses.filter((w) => w.status === "INVENTORY_DONE").length} / {warehouseStatuses.length || 3}
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{t("hq.auditCompletion", "Daily audit completion")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {t("hq.countrywideVariance", "Countrywide Net Variance")}
          </div>
          <div
            className={`text-2xl font-black mt-1 ${nationalDiff < 0 ? "text-rose-600" : nationalDiff > 0 ? "text-emerald-600" : "text-slate-900"
              }`}
          >
            {nationalDiff > 0 ? `+${nationalDiff}` : nationalDiff} <span className="text-xs font-semibold text-slate-400">{t("common.units", "units")}</span>
          </div>
          <div className="text-[10px] text-slate-400 mt-0.5">{t("hq.acrossTherapeutic", "Across all therapeutic lines")}</div>
        </div>
      </div>

      {/* TAB 1: Live Warehouse Audit Process Monitor */}
      {tab === "monitor" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {warehouseStatuses.map((wh) => {
              const isDone = wh.status === "INVENTORY_DONE";
              const isProcess = wh.status === "UNDER_PROCESS";

              return (
                <div
                  key={wh.warehouse_id}
                  className={`bento-card p-6 space-y-4 flex flex-col justify-between ${isDone ? "border-emerald-200" : isProcess ? "border-indigo-200" : "border-slate-200"
                    }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-slate-500" />
                        <h3 className="text-sm font-bold text-slate-900">{wh.warehouse_name}</h3>
                      </div>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${isDone
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : isProcess
                              ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}
                      >
                        {wh.status}
                      </span>
                    </div>

                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between text-slate-600">
                        <span>{t("hq.cartonCounting", "Carton Counting:")}</span>
                        <span className="font-bold text-slate-900">
                          {wh.carton_completed ? t("hq.done100", "100% Done") : t("hq.inProgress", "In Progress")}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>{t("hq.looseCounting", "Loose Counting:")}</span>
                        <span className="font-bold text-slate-900">
                          {wh.loose_completed ? t("hq.done100", "100% Done") : t("hq.inProgress", "In Progress")}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>{t("hq.displayCounter", "Display Counter:")}</span>
                        <span className="font-bold text-slate-900">
                          {wh.display_completed ? t("hq.verified", "Verified") : t("hq.pending", "Pending")}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600 border-t border-slate-100 pt-2 font-semibold">
                        <span>{t("hq.skusAudited", "Total SKUs Audited:")}</span>
                        <span className="font-bold text-indigo-700">
                          {wh.counted_skus} / {wh.total_skus} {isPt ? "Artigos" : "Items"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px]">
                    <span className="text-slate-400">
                      {t("hq.supervisor", "Supervisor")}: {wh.supervisor_name || t("hq.assigned", "Assigned")}
                    </span>
                    <span className="font-bold text-slate-700">
                      {t("hq.auditCycle", "Audit Cycle #")}
                      {selectedDate}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Master Angola Inventory Table */}
      {tab === "master" && (
        <div className="space-y-4">
          <div className="bento-card p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={t("hq.searchPlaceholder", "Search master catalog by SKU or Medicine...")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-800 placeholder:text-slate-400"
              />
            </div>

            <div className="flex items-center gap-2">
              <PortalSelect
                value={categoryFilter}
                onChange={(val) => setCategoryFilter(val)}
                menuMinWidth={220}
                align="right"
                title={t("hq.cols.category", "Category")}
                options={[
                  { value: "All", label: t("hq.allCategories", "All Categories") },
                  ...categories.map((c) => ({ value: c, label: c })),
                ]}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
              />

              <button
                type="button"
                onClick={handleExportMasterExcel}
                disabled={!filteredMaster.length}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>{t("hq.exportMasterExcel", "Export Excel")}</span>
              </button>
            </div>
          </div>

          {/* Mobile & Portrait Tablet Master Stock Cards (< 1024px) */}
          <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {filteredMaster.map((item, idx) => (
              <button
                key={`mob-hq-${item.sku}-${idx}`}
                type="button"
                onClick={() => setSelectedMasterIdx(idx)}
                className="bento-card p-3.5 text-left space-y-2.5 hover:border-indigo-300 cursor-pointer w-full"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-black text-slate-900 leading-snug break-words">
                      {item.product_name}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                      {item.sku} • <span className="font-sans">{item.category}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[10px] font-bold text-indigo-600 uppercase">Angola</div>
                    <div className="text-base font-black font-mono text-indigo-700">
                      {item.total_angola_stock?.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center font-mono text-[11px]">
                  <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[9px] font-sans text-slate-500">Mulemba</div>
                    <div className="font-bold text-slate-800">{item.mulemba_stock?.toLocaleString()}</div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[9px] font-sans text-slate-500">Palanca</div>
                    <div className="font-bold text-slate-800">{item.palanca_stock?.toLocaleString()}</div>
                  </div>
                  <div className="p-1.5 rounded-lg bg-slate-50 border border-slate-200/70">
                    <div className="text-[9px] font-sans text-slate-500">Lobito</div>
                    <div className="font-bold text-slate-800">{item.lobito_stock?.toLocaleString()}</div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 text-[11px]">
                  <div className="flex items-center gap-1.5 font-mono">
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {t("hq.cols.salesToday", "Sales")}: <strong>{item.total_sales_today?.toLocaleString()}</strong>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold border ${
                        item.net_difference < 0
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : item.net_difference > 0
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-slate-100 text-slate-600 border-slate-200"
                      }`}
                    >
                      {item.net_difference > 0 ? `+${item.net_difference}` : item.net_difference}
                    </span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-indigo-500" />
                </div>
              </button>
            ))}
          </div>

          <div className="hidden lg:block bento-card overflow-hidden">
            <div className="overflow-auto max-h-[60vh]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <th className="py-3 px-4">{t("hq.cols.sku", "SKU")}</th>
                    <th className="py-3 px-4 min-w-48">{t("hq.cols.description", "Description")}</th>
                    <th className="py-3 px-4">{t("hq.cols.category", "Category")}</th>
                    <th className="py-3 px-4 min-w-[165px]">{t("common.expiryFefo", "Expiry (FEFO)")}</th>
                    <th className="py-3 px-4 text-right">{t("hq.cols.mulembaStock", "Mulemba Stock")}</th>
                    <th className="py-3 px-4 text-right">{t("hq.cols.palancaStock", "Palanca Stock")}</th>
                    <th className="py-3 px-4 text-right">{t("hq.cols.lobitoStock", "Lobito Stock")}</th>
                    <th className="py-3 px-4 text-right bg-indigo-50/80 font-black text-indigo-900">
                      {t("hq.cols.totalAngola", "Total Angola Physical")}
                    </th>
                    <th className="py-3 px-4 text-right">{t("hq.cols.salesToday", "Sales Today")}</th>
                    <th className="py-3 px-4 text-center">{t("hq.cols.netVariance", "Net Variance")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {filteredMaster.map((item, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{item.sku}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{item.product_name}</td>
                      <td className="py-3 px-4 text-slate-500">{item.category}</td>
                      <td className="py-3 px-4">
                        <FefoExpiryBadges lots={item.expiry_lots} isPt={isPt} showCartons={false} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">
                        {item.mulemba_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">
                        {item.palanca_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">
                        {item.lobito_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-black text-indigo-700 bg-indigo-50/40">
                        {item.total_angola_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900">
                        {item.total_sales_today?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold border ${item.net_difference < 0
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : item.net_difference > 0
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-slate-100 text-slate-600 border-slate-200"
                            }`}
                        >
                          {item.net_difference > 0 ? `+${item.net_difference}` : item.net_difference}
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
      </div>

      {/* HQ Master Stock Detail Sheet */}
      {(() => {
        const activeHq = selectedMasterIdx !== null && filteredMaster[selectedMasterIdx] ? filteredMaster[selectedMasterIdx] : null;
        return (
          <ResponsiveDetailSheet
            isOpen={Boolean(activeHq)}
            onClose={() => setSelectedMasterIdx(null)}
            title={activeHq?.product_name || ""}
            subtitle={activeHq ? `${activeHq.sku} • ${activeHq.category}` : ""}
            onPrev={
              filteredMaster.length > 1
                ? () => setSelectedMasterIdx((i) => (i - 1 + filteredMaster.length) % filteredMaster.length)
                : null
            }
            onNext={
              filteredMaster.length > 1
                ? () => setSelectedMasterIdx((i) => (i + 1) % filteredMaster.length)
                : null
            }
            positionLabel={activeHq ? `${selectedMasterIdx + 1} / ${filteredMaster.length}` : ""}
          >
            {activeHq && (
              <>
                <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-800">
                    {t("hq.cols.totalAngola", "Total Angola Physical")}
                  </span>
                  <span className="text-xl font-black font-mono text-indigo-950">
                    {activeHq.total_angola_stock?.toLocaleString()}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs font-mono text-center">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-sans font-bold text-slate-500">Mulemba</div>
                    <div className="text-sm font-black text-slate-900 mt-0.5">{activeHq.mulemba_stock?.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-sans font-bold text-slate-500">Palanca</div>
                    <div className="text-sm font-black text-slate-900 mt-0.5">{activeHq.palanca_stock?.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-[10px] font-sans font-bold text-slate-500">Lobito</div>
                    <div className="text-sm font-black text-slate-900 mt-0.5">{activeHq.lobito_stock?.toLocaleString()}</div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="p-2.5 rounded-xl border border-slate-200">
                    <div className="text-[11px] font-bold text-slate-500">{t("hq.cols.salesToday", "Sales Today")}</div>
                    <div className="font-mono font-black text-sm mt-0.5">{activeHq.total_sales_today?.toLocaleString()}</div>
                  </div>
                  <div className="p-2.5 rounded-xl border border-slate-200">
                    <div className="text-[11px] font-bold text-slate-500">{t("hq.cols.netVariance", "Net Variance")}</div>
                    <div className="font-mono font-black text-sm mt-0.5">
                      {activeHq.net_difference > 0 ? `+${activeHq.net_difference}` : activeHq.net_difference}
                    </div>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-600">{t("common.expiryFefo", "Expiry (FEFO)")}</div>
                  <FefoExpiryBadges lots={activeHq.expiry_lots} isPt={isPt} showCartons={false} />
                </div>
              </>
            )}
          </ResponsiveDetailSheet>
        );
      })()}
    </div>
  );
}
