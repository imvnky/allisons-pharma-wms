import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import FefoExpiryBadges, { formatExpiryMonthYear } from "../components/FefoExpiryBadges";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import {
  AlertTriangle,
  Clock,
  ShieldAlert,
  CheckCircle2,
  DollarSign,
  Calendar,
  Filter,
  ArrowRight,
  ChevronRight,
  ShieldX,
  PackageX,
  Sparkles
} from "lucide-react";

export default function AlertsPage() {
  const { user, activeWarehouse } = useAuth();
  const { language, t, formatCurrency } = useLanguage();
  const isPt = language === "pt";
  const [tab, setTab] = useState("diff"); // 'diff' | 'expiry'
  const [differences, setDifferences] = useState([]);
  const [nearExpiry, setNearExpiry] = useState([]);
  const [tierCounts, setTierCounts] = useState({ red_3m: 0, orange_6m: 0, yellow_8m: 0, total: 0 });
  const [expiryMonths, setExpiryMonths] = useState(8);
  const [selectedDiff, setSelectedDiff] = useState(null);
  const isConsolidated = activeWarehouse?.id === "ALL";

  useEffect(() => {
    const whId = activeWarehouse?.id || (["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code) ? "ALL" : 1);
    const diffUrl = `/alerts/differences?warehouse_id=${whId}`;
    const expUrl = `/alerts/near-expiry?months=${expiryMonths}&warehouse_id=${whId}`;
    apiRequest(diffUrl).then((d) => setDifferences(d?.items || [])).catch(console.log);
    apiRequest(expUrl)
      .then((d) => {
        setNearExpiry(d?.items || []);
        setTierCounts(d?.tier_counts || { red_3m: 0, orange_6m: 0, yellow_8m: 0, total: (d?.items || []).length });
      })
      .catch(console.log);
  }, [activeWarehouse?.id, expiryMonths, user?.role?.code]);

  const totalFinancialImpact = differences.reduce(
    (acc, d) => acc + (d.financial_impact_usd || 0),
    0
  );

  return (
    <div className="p-3 sm:p-5 lg:p-8 flex flex-col gap-3.5 lg:gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Top Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-rose-600" />
              <span>{t("alerts.title", "Quality & Discrepancy Alerts")}</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
              {activeWarehouse?.code === "ALL"
                ? isPt
                  ? "Todos os Armazéns (Consolidado)"
                  : "All Warehouses (Consolidated)"
                : activeWarehouse?.name || "Mulemba"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("alerts.subtitle", "Active stock discrepancies, supervisor sign-offs, and pharmaceutical batch shelf life monitoring.")}
          </p>
        </div>

        {/* Tab switch pills */}
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs">
          <button
            onClick={() => setTab("diff")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              tab === "diff"
                ? "bg-white text-rose-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>{t("alerts.tabDifferences", "Product Differences")} ({differences.length})</span>
          </button>
          <button
            onClick={() => setTab("expiry")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              tab === "expiry"
                ? "bg-white text-amber-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{t("alerts.tabExpiry", "Near Expiry Goods")} ({nearExpiry.length})</span>
          </button>
        </div>
      </div>

      <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto space-y-6 pr-0.5">
      {/* Summary Bento KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t("alerts.kpiVariances", "Flagged Variances")}</div>
          <div className="text-2xl font-black text-rose-600 mt-1">{differences.length} SKUs</div>
          <div className="text-[10px] text-slate-500 mt-0.5">{t("alerts.kpiMismatch", "Physical count mismatch")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t("alerts.kpiImpact", "Estimated Value Impact")}</div>
          <div className="text-2xl font-black text-slate-900 mt-1">
            {formatCurrency(Math.abs(totalFinancialImpact))}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{t("alerts.kpiWholesale", "At current wholesale pricing")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {isPt ? "Crítico ≤ 3 Meses (Vermelho)" : "Critical ≤ 3 Months (Red)"}
          </div>
          <div className="text-2xl font-black text-rose-600 mt-1">
            {tierCounts.red_3m} {isPt ? "Lotes" : "Batches"}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">{t("alerts.kpiUrgentClearance", "Urgent clearance or return")}</div>
        </div>

        <div className="bento-card p-4">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
            {isPt ? "Atenção ≤ 8 Meses (Laranja / Amarelo)" : `Expiring ≤ ${expiryMonths} Months`}
          </div>
          <div className="text-2xl font-black text-orange-600 mt-1">
            {nearExpiry.length} {isPt ? "Lotes" : "Batches"}
          </div>
          <div className="text-[10px] text-slate-500 mt-0.5">
            {isPt
              ? `${tierCounts.orange_6m} Laranja (3-6m) • ${tierCounts.yellow_8m} Amarelo (6-8m)`
              : `${tierCounts.orange_6m} Orange (3-6m) • ${tierCounts.yellow_8m} Yellow (6-8m)`}
          </div>
        </div>
      </div>

      {/* TAB 1: Product Differences */}
      {tab === "diff" && (
        <div className="bento-card overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-rose-50/40">
            <div>
              <h2 className="text-xs font-bold text-rose-900 uppercase tracking-wider">
                {t("alerts.variancesTitle", "Active Product Variances (Physical Count ≠ Required Stock)")}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {t("alerts.variancesSubtitle", `Discrepancies flagged during today's audit cycle at ${isConsolidated ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)") : activeWarehouse?.name}`, { wh: isConsolidated ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)") : activeWarehouse?.name })}
              </p>
            </div>
            <span className="text-[11px] font-bold text-rose-700 bg-rose-100 px-3 py-1 rounded-full border border-rose-200">
              {differences.length} {t("alerts.flagsPending", "Flags Pending Review")}
            </span>
          </div>

          {/* Mobile & Portrait Tablet Differences Cards (< 1024px) */}
          <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {differences.length === 0 ? (
              <div className="col-span-full py-8 text-center text-xs text-slate-400">
                {t("alerts.noDifferences", "🎉 No discrepancies detected! All physical counts match required stock perfectly.")}
              </div>
            ) : (
              differences.map((d) => (
                <button
                  key={`mob-diff-${d.warehouse_id || 0}-${d.record_id}`}
                  type="button"
                  onClick={() => setSelectedDiff(d)}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 text-left space-y-2 hover:border-indigo-300 cursor-pointer w-full"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {isConsolidated && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                            {(d.warehouse_name || "").split(" ")[0]}
                          </span>
                        )}
                        <span className="text-sm font-black text-slate-900 break-words">{d.product_name}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">
                        {d.sku} • <span className="font-sans">{d.category}</span>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-black border shrink-0 ${
                        d.difference < 0
                          ? "bg-rose-50 text-rose-700 border-rose-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {d.difference > 0 ? `+${d.difference}` : d.difference}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] font-mono">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        Req: <b>{d.required_stock?.toLocaleString()}</b>
                      </span>
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                        Phys: <b>{d.physical_stock?.toLocaleString()}</b>
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-800">
                        {(d.financial_impact_usd || 0) < 0 ? "-" : "+"} {formatCurrency(Math.abs(d.financial_impact_usd || 0))}
                      </span>
                    </div>
                    <ChevronRight className="w-4 h-4 text-indigo-500" />
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="hidden lg:block overflow-auto max-h-[58vh]">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  {isConsolidated && <th className="py-3 px-4">{t("warehouse", "Warehouse")}</th>}
                  <th className="py-3 px-4">{t("alerts.colsDifferences.sku", "SKU")}</th>
                  <th className="py-3 px-4">{t("alerts.colsDifferences.nameCategory", "Product Name & Category")}</th>
                  <th className="py-3 px-4 min-w-[160px]">{t("common.expiryFefo", "Expiry (FEFO)")}</th>
                  <th className="py-3 px-4 text-right">{t("alerts.colsDifferences.requiredStock", "Required Stock")}</th>
                  <th className="py-3 px-4 text-right">{t("alerts.colsDifferences.physicalCount", "Physical Count")}</th>
                  <th className="py-3 px-4 text-center">{t("alerts.colsDifferences.varianceQty", "Variance Qty")}</th>
                  <th className="py-3 px-4 text-right">{t("alerts.colsDifferences.financialImpact", "Estimated Financial Impact")}</th>
                  <th className="py-3 px-4 min-w-48">{t("common.remarks", "Remarks")}</th>
                  <th className="py-3 px-4 text-center">{t("alerts.colsDifferences.status", "Status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {differences.length === 0 ? (
                  <tr>
                    <td colSpan={isConsolidated ? 10 : 9} className="p-8 text-center text-slate-400">
                      {t("alerts.noDifferences", "🎉 No discrepancies detected! All physical counts match required stock perfectly.")}
                    </td>
                  </tr>
                ) : (
                  differences.map((d) => (
                    <tr key={`${d.warehouse_id || 0}-${d.record_id}`} className="hover:bg-slate-50/70 transition-colors">
                      {isConsolidated && (
                        <td className="py-3 px-4 font-bold text-indigo-700 whitespace-nowrap">
                          {(d.warehouse_name || "").split(" ")[0]}
                        </td>
                      )}
                      <td className="py-3 px-4 font-mono font-bold text-slate-900">{d.sku}</td>
                      <td className="py-3 px-4">
                        <div className="font-bold text-slate-900">{d.product_name}</div>
                        <div className="text-[10px] text-slate-400">{d.category}</div>
                      </td>
                      <td className="py-3 px-4">
                        <FefoExpiryBadges lots={d.expiry_lots} isPt={isPt} showCartons={false} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-700">
                        {d.required_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-indigo-700">
                        {d.physical_stock?.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full font-mono text-[11px] font-black border ${
                            d.difference < 0
                              ? "bg-rose-50 text-rose-700 border-rose-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {d.difference > 0 ? `+${d.difference}` : d.difference} {isPt ? "Unidades" : "Units"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                        {(d.financial_impact_usd || 0) < 0 ? "-" : "+"} {formatCurrency(Math.abs(d.financial_impact_usd || 0))}
                      </td>
                      <td className="py-3 px-4 text-slate-600 italic">
                        {d.remarks ? `"${d.remarks}"` : <span className="text-slate-400">{t("alerts.colsDifferences.noRemarks", "No remark logged")}</span>}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="inline-flex items-center whitespace-nowrap px-2.5 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
                          {d.status || "PENDING"}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Near Expiry Goods */}
      {tab === "expiry" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500">{t("alerts.colsExpiry.urgencyHorizon", "Expiry Window:")}</span>
              {[8, 6, 3].map((m) => (
                <button
                  key={m}
                  onClick={() => setExpiryMonths(m)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                    expiryMonths === m
                      ? "bg-slate-900 text-white shadow-2xs"
                      : "bg-white border border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {isPt ? `Antes de ${m} Meses` : `Before ${m} Months`}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-bold">
              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">≤ 3m ({tierCounts.red_3m})</span>
              <span className="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200">3–6m ({tierCounts.orange_6m})</span>
              <span className="px-2 py-0.5 rounded-full bg-yellow-50 text-yellow-800 border border-yellow-300">6–8m ({tierCounts.yellow_8m})</span>
            </div>
          </div>

          <div className="bento-card overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-amber-50/40">
              <div>
                <h2 className="text-xs font-bold text-amber-900 uppercase tracking-wider">
                  {isPt ? `Lotes a Expirar Antes de ${expiryMonths} Meses` : `Products Expiring Before ${expiryMonths} Months`}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isPt
                    ? `Gestão proativa de validade para produtos farmacêuticos em ${
                        activeWarehouse?.code === "ALL" ? "Todos os Armazéns" : activeWarehouse?.name
                      }`
                    : `Proactive expiry management for pharmaceuticals in ${
                        activeWarehouse?.code === "ALL" ? "All Warehouses" : activeWarehouse?.name
                      }`}
                </p>
              </div>
              <span className="text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-200 px-3 py-1 rounded-full">
                {nearExpiry.length} {t("alerts.colsExpiry.batchesFlagged", "Batches Flagged")}
              </span>
            </div>

            {/* Mobile & Portrait Tablet Near Expiry Cards (< 1024px) */}
            <div className="lg:hidden p-3 grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {nearExpiry.length === 0 ? (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  {isPt
                    ? `Nenhum lote a expirar nos próximos ${expiryMonths} meses.`
                    : `Zero batches expiring within the next ${expiryMonths} months.`}
                </div>
              ) : (
                nearExpiry.map((item, idx) => {
                  const tier = item.expiry_tier || (item.days_remaining <= 92 ? "RED_3M" : item.days_remaining <= 183 ? "ORANGE_6M" : "YELLOW_8M");
                  const badgeCls =
                    tier === "RED_3M"
                      ? "bg-rose-50 text-rose-700 border-rose-300"
                      : tier === "ORANGE_6M"
                      ? "bg-orange-50 text-orange-700 border-orange-300"
                      : "bg-yellow-50 text-yellow-800 border-yellow-300";
                  const borderLeft =
                    tier === "RED_3M" ? "border-l-rose-500" : tier === "ORANGE_6M" ? "border-l-orange-500" : "border-l-amber-400";
                  const unitCount = item.units ?? item.remaining_units ?? item.quantity ?? 0;
                  return (
                    <div
                      key={`mob-exp-${item.warehouse_id || 0}-${item.id || idx}`}
                      className={`rounded-2xl border border-slate-200 border-l-4 ${borderLeft} bg-white p-3.5 space-y-2`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {isConsolidated && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                                {(item.warehouse_name || "").split(" ")[0]}
                              </span>
                            )}
                            <span className="text-sm font-black text-slate-900 break-words">{item.product_name}</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                            {item.sku} • Bat: <strong className="text-indigo-700">{item.batch_number}</strong>
                          </div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border shrink-0 ${badgeCls}`}>
                          {item.days_remaining} {t("alerts.colsExpiry.daysLeft", "days left")}
                        </span>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs font-mono">
                        <span className="text-slate-600">
                          Exp: <strong>{formatExpiryMonthYear(item.expiry_date)}</strong>
                        </span>
                        <span className="font-black text-slate-900">
                          {unitCount.toLocaleString()} {t("common.units", "units")}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden lg:block overflow-auto max-h-[58vh]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    {isConsolidated && <th className="py-3 px-4">{t("warehouse", "Warehouse")}</th>}
                    <th className="py-3 px-4">{t("alerts.colsDifferences.sku", "SKU")}</th>
                    <th className="py-3 px-4">{t("alerts.colsExpiry.medicineFormulation", "Medicine & Formulation")}</th>
                    <th className="py-3 px-4">{t("alerts.colsExpiry.batchNo", "Batch #")}</th>
                    <th className="py-3 px-4">{t("alerts.colsExpiry.expiryDate", "Expiry Date")}</th>
                    <th className="py-3 px-4 text-center">{t("alerts.colsExpiry.remainingDays", "Remaining Days")}</th>
                    <th className="py-3 px-4 text-right">{t("alerts.colsExpiry.physicalUnits", "Physical Units in Stock")}</th>
                    <th className="py-3 px-4 text-center">{t("alerts.colsExpiry.recommendedAction", "Recommended Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {nearExpiry.length === 0 ? (
                    <tr>
                      <td colSpan={isConsolidated ? 8 : 7} className="p-8 text-center text-slate-400">
                        {isPt
                          ? `Nenhum lote a expirar nos próximos ${expiryMonths} meses.`
                          : `Zero batches expiring within the next ${expiryMonths} months.`}
                      </td>
                    </tr>
                  ) : (
                    nearExpiry.map((item, idx) => {
                      const tier = item.expiry_tier || (item.days_remaining <= 92 ? "RED_3M" : item.days_remaining <= 183 ? "ORANGE_6M" : "YELLOW_8M");
                      const badgeCls =
                        tier === "RED_3M"
                          ? "bg-rose-50 text-rose-700 border-rose-300"
                          : tier === "ORANGE_6M"
                          ? "bg-orange-50 text-orange-700 border-orange-300"
                          : "bg-yellow-50 text-yellow-800 border-yellow-300";
                      const actionCls =
                        tier === "RED_3M"
                          ? "bg-rose-100 text-rose-800 border-rose-300"
                          : tier === "ORANGE_6M"
                          ? "bg-orange-100 text-orange-800 border-orange-300"
                          : "bg-yellow-100 text-yellow-900 border-yellow-300";
                      const actionLabel =
                        tier === "RED_3M"
                          ? isPt
                            ? "Crítico (≤ 3m) • Despacho Urgente"
                            : "Critical (≤ 3m) • Urgent Dispatch"
                          : tier === "ORANGE_6M"
                          ? isPt
                            ? "Alto (3–6m) • Priorizar FEFO"
                            : "High (3–6m) • Prioritize FEFO"
                          : isPt
                          ? "Monitorar (6–8m) • Lista de Observação"
                          : "Monitor (6–8m) • Watchlist";
                      const unitCount = item.units ?? item.remaining_units ?? item.quantity ?? 0;
                      return (
                        <tr key={`${item.warehouse_id || 0}-${item.id || idx}`} className="hover:bg-slate-50/70 transition-colors">
                          {isConsolidated && (
                            <td className="py-3 px-4 font-bold text-indigo-700 whitespace-nowrap">
                              {(item.warehouse_name || "").split(" ")[0]}
                            </td>
                          )}
                          <td className="py-3 px-4 font-mono font-bold text-slate-900">{item.sku}</td>
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{item.product_name}</div>
                            <div className="text-[10px] text-slate-400">{item.category}</div>
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-indigo-700">{item.batch_number}</td>
                          <td className="py-3 px-4 font-mono font-semibold text-slate-600">{formatExpiryMonthYear(item.expiry_date)}</td>
                          <td className="py-3 px-4 text-center">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badgeCls}`}>
                              {item.days_remaining} {t("alerts.colsExpiry.daysLeft", "days left")}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                            {unitCount.toLocaleString()} {t("common.units", "units")}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border ${actionCls}`}>
                              {actionLabel}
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
        </div>
      )}
      </div>

      {/* Difference Details Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedDiff)}
        onClose={() => setSelectedDiff(null)}
        title={selectedDiff?.product_name || ""}
        subtitle={
          selectedDiff
            ? `${selectedDiff.sku} • ${selectedDiff.warehouse_name || selectedDiff.category || ""}`
            : ""
        }
      >
        {selectedDiff && (
          <>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500">{t("alerts.colsDifferences.requiredStock", "Required")}</div>
                <div className="font-mono font-black text-sm mt-0.5">{selectedDiff.required_stock?.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[10px] font-bold text-indigo-700">{t("alerts.colsDifferences.physicalCount", "Physical")}</div>
                <div className="font-mono font-black text-sm mt-0.5">{selectedDiff.physical_stock?.toLocaleString()}</div>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                <div className="text-[10px] font-bold text-rose-700">{t("alerts.colsDifferences.varianceQty", "Variance")}</div>
                <div className="font-mono font-black text-sm mt-0.5">
                  {selectedDiff.difference > 0 ? `+${selectedDiff.difference}` : selectedDiff.difference}
                </div>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <div><strong>{t("alerts.colsDifferences.financialImpact", "Estimated Financial Impact")}:</strong> {(selectedDiff.financial_impact_usd || 0) < 0 ? "-" : "+"} {formatCurrency(Math.abs(selectedDiff.financial_impact_usd || 0))}</div>
              <div><strong>{t("common.remarks", "Remarks")}:</strong> {selectedDiff.remarks || t("alerts.colsDifferences.noRemarks", "No remark logged")}</div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-600">{t("common.expiryFefo", "Expiry (FEFO)")}</div>
              <FefoExpiryBadges lots={selectedDiff.expiry_lots} isPt={isPt} showCartons={false} />
            </div>
          </>
        )}
      </ResponsiveDetailSheet>
    </div>
  );
}
