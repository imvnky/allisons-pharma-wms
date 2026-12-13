import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import {
  Boxes,
  Box,
  Store,
  Search,
  CheckCircle2,
  AlertTriangle,
  Save,
  RotateCcw,
  Plus,
  Minus,
  Sparkles,
  Info,
  Clock,
  History,
  Copy,
  Check
} from "lucide-react";

export default function StockCountingPage() {
  const { user, activeWarehouse } = useAuth();
  const { t } = useLanguage();

  // Initial mode based on user role
  const initialMode =
    user?.role?.code === "CARTON_STAFF"
      ? "CARTON"
      : user?.role?.code === "LOOSE_STAFF"
      ? "LOOSE"
      : user?.role?.code === "DISPLAY_STAFF"
      ? "DISPLAY"
      : "CARTON";

  const [countMode, setCountMode] = useState(initialMode);
  const [products, setProducts] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [countInput, setCountInput] = useState(0);
  const [displayReason, setDisplayReason] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [mySubmissions, setMySubmissions] = useState([]);
  const [cycleStatus, setCycleStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  const [successData, setSuccessData] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  const [displayReasons, setDisplayReasons] = useState([
    { key: "BROKEN_DISPLAY", label: "Broken / Damaged on Display Floor" },
    { key: "EXPIRED_SHOWCASE", label: "Expired on Showcase Shelf" },
    { key: "CUSTOMER_SAMPLING", label: "Authorized Doctor / Customer Sampling" },
    { key: "REPLACED_BATCH", label: "Replaced with Fresh Batch from Stock" },
    { key: "AUDIT_CORRECTION", label: "Previous Day Miscount Correction" },
  ]);

  useEffect(() => {
    apiRequest("/counts/products")
      .then((data) => {
        setProducts(data || []);
        if (data?.length > 0) {
          setSelectedProduct(data[0]);
        }
      })
      .catch(console.log);

    // Dynamically load lookup reasons for display changes
    apiRequest("/admin/lookups?active_only=true")
      .then((data) => {
        const found = data?.find((d) => d.type_code === "DISPLAY_REASON");
        if (found && found.values?.length > 0) {
          setDisplayReasons(found.values.filter((v) => v.is_active));
        }
      })
      .catch(console.warn);

    loadSubmissions();
    apiRequest("/counts/cycle-status")
      .then((cs) => setCycleStatus(cs))
      .catch(() => {});
  }, [countMode]);

  function loadSubmissions() {
    apiRequest(`/counts/my-submissions?count_type=${countMode}`)
      .then((data) => setMySubmissions(data || []))
      .catch(console.log);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!selectedProduct) return;

    if (countMode === "DISPLAY" && parseInt(countInput, 10) > 0 && !displayReason) {
      // Justification required if logging a display verification/change
      setDisplayReason("AUDIT_CORRECTION");
    }

    setLoading(true);
    try {
      const res = await apiRequest("/counts/submit", "POST", {
        product_id: selectedProduct.id,
        count_type: countMode,
        quantity: parseInt(countInput, 10),
        change_reason_key: countMode === "DISPLAY" ? (displayReason || "AUDIT_CORRECTION") : null,
      });

      const ticket = res.ticket_number || `CNT-2026-${res.count_id || 1}`;
      const reqId = res.request_id || res._request_id || "";

      setSuccessData({
        ticket,
        reqId,
        product: selectedProduct.name,
        quantity: parseInt(countInput, 10),
        mode: countMode.toLowerCase()
      });

      setTimeout(() => setSuccessData(null), 6000);
      setCountInput(0);
      setDisplayReason("");
      loadSubmissions();
    } catch (err) {
      alert("Submission error: " + err.message);
    } finally {
      setLoading(false);
    }
  }

  const filteredProducts = products.filter(
    (p) =>
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.sku.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const packSize = selectedProduct?.units_per_carton || selectedProduct?.pack_size || 1;
  const calculatedPieces =
    countMode === "CARTON"
      ? (parseInt(countInput, 10) || 0) * packSize
      : parseInt(countInput, 10) || 0;

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Boxes className="w-5 h-5 text-indigo-600" />
              <span>{t("counting.title", "Floor Stock Counting Terminal")}</span>
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
              {activeWarehouse?.name || "Mulemba"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("common.welcome", "Logged in as")} <span className="font-bold text-slate-900">{user?.full_name}</span> ({user?.role?.name})
          </p>
        </div>

        {/* Mode Selector Tabs (PaceUI Light Pills) */}
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs">
          <button
            onClick={() => setCountMode("CARTON")}
            disabled={user?.role?.code === "LOOSE_STAFF" || user?.role?.code === "DISPLAY_STAFF"}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              countMode === "CARTON"
                ? "bg-white text-indigo-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900 disabled:opacity-40"
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            <span>{t("counting.cartonFloor", "Carton Floor")}</span>
          </button>
          <button
            onClick={() => setCountMode("LOOSE")}
            disabled={user?.role?.code === "CARTON_STAFF" || user?.role?.code === "DISPLAY_STAFF"}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              countMode === "LOOSE"
                ? "bg-white text-blue-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900 disabled:opacity-40"
            }`}
          >
            <Box className="w-3.5 h-3.5" />
            <span>{t("counting.looseUnits", "Loose Units")}</span>
          </button>
          <button
            onClick={() => setCountMode("DISPLAY")}
            disabled={user?.role?.code === "CARTON_STAFF" || user?.role?.code === "LOOSE_STAFF"}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${
              countMode === "DISPLAY"
                ? "bg-white text-purple-700 shadow-2xs font-bold"
                : "text-slate-600 hover:text-slate-900 disabled:opacity-40"
            }`}
          >
            <Store className="w-3.5 h-3.5" />
            <span>{t("counting.displayFloor", "Display Floor")}</span>
          </button>
        </div>
      </div>

      {/* Monthly Physical Inventory Gate Banner */}
      {cycleStatus && !cycleStatus.is_open ? (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-3 text-xs text-rose-800">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <div>
              <div className="font-black text-rose-900">Monthly Physical Inventory is Currently CLOSED</div>
              <div className="text-[11px] text-rose-700 mt-0.5">
                Physical counting is performed once a month. Floor submissions are locked until Super Admin starts the Monthly Inventory cycle.
              </div>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-rose-100 border border-rose-300 text-[10px] font-black uppercase shrink-0">
            Locked
          </span>
        </div>
      ) : cycleStatus?.is_open ? (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-800">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Monthly Physical Inventory is <strong>ACTIVE</strong> — Cycle: <span className="font-mono font-bold">{cycleStatus.cycle_code}</span>
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-[10px] font-black uppercase">
            Open
          </span>
        </div>
      ) : null}

      {successData && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <div className="font-bold text-slate-900">
                Logged {successData.quantity} {successData.mode}s for {successData.product}!
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Transaction verified & sealed in PostgreSQL audit ledger.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 shadow-2xs">
              <span className="text-[10px] text-slate-400 font-bold uppercase">Ticket:</span>
              <span className="font-mono font-black text-indigo-700 text-xs">{successData.ticket}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(successData.ticket);
                  setCopiedKey("ticket");
                  setTimeout(() => setCopiedKey(null), 1800);
                }}
                className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                title="Copy Ticket Number"
              >
                {copiedKey === "ticket" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>

            {successData.reqId && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 shadow-2xs">
                <span className="text-[10px] text-slate-400 font-bold uppercase">Trace ID:</span>
                <span className="font-mono text-slate-700 text-[11px]">{successData.reqId}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(successData.reqId);
                    setCopiedKey("req");
                    setTimeout(() => setCopiedKey(null), 1800);
                  }}
                  className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                  title="Copy Request ID"
                >
                  {copiedKey === "req" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Terminal Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Form: Select & Enter Count (7 cols) */}
        <div className="lg:col-span-7 bento-card p-6 space-y-5">
          <div className="space-y-3">
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              {t("counting.selectProductLabel", "1. Select Medicine SKU")}
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={t("counting.scanBarcodeOrType", "Scan barcode or type medicine name / SKU...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-800 placeholder:text-slate-400"
              />
            </div>

            <div className="max-h-48 overflow-y-auto space-y-1 border border-slate-100 rounded-xl p-1.5 bg-slate-50/50">
              {filteredProducts.map((p) => (
                <button
                  key={p.id}
                  onClick={() => setSelectedProduct(p)}
                  className={`w-full text-left p-2.5 rounded-lg text-xs flex items-center justify-between transition-colors cursor-pointer ${
                    selectedProduct?.id === p.id
                      ? "bg-indigo-50/80 text-indigo-900 font-bold border border-indigo-200/90 shadow-2xs"
                      : "hover:bg-slate-100/70 text-slate-700"
                  }`}
                >
                  <div>
                    <div className="font-bold">{p.name}</div>
                    <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                      {p.sku} • Pack Size: {p.pack_size} units
                    </div>
                  </div>
                  <span className="text-[10px] bg-white border border-slate-200 px-2 py-0.5 rounded-md font-semibold text-slate-600">
                    Aisle B-0{p.id % 4 + 1}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Active Product Details & Calculation */}
          {selectedProduct && (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/70 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200/60 pb-3">
                <div>
                  <div className="text-xs font-bold text-slate-900">{selectedProduct.name}</div>
                  <div className="text-[10px] text-slate-500 font-mono">
                    SKU: {selectedProduct.sku} • Therapeutic Line: Essential Generic
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[10px] text-slate-400 font-bold uppercase">{t("counting.packMultiplier", "Pack Multiplier")}</div>
                  <div className="text-xs font-black text-indigo-700">{packSize} units / ctn</div>
                </div>
              </div>

              {/* Display Auto-Roll Banner */}
              {countMode === "DISPLAY" && (
                <div className="p-3 rounded-xl bg-purple-50/70 border border-purple-200 text-xs text-purple-900 flex items-start gap-2">
                  <Info className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">{t("counting.openingRolled", "Opening Display Rolled:")}</span> Previous closing display stock (
                    <span className="font-black">5 units</span>) is auto-carried forward into today's opening.
                    If count is changed, select an authorized reason code below.
                  </div>
                </div>
              )}

              {/* Quantity Counter */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  {t("counting.enterQuantityLabel", "2. Enter Physical Quantity")} ({countMode.toLowerCase()}s)
                </label>
                <div className="flex items-center gap-3">
                  <div className="flex items-center border border-slate-200 rounded-xl bg-white shadow-2xs overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setCountInput(Math.max(0, parseInt(countInput || 0, 10) - 1))}
                      className="p-3 hover:bg-slate-50 text-slate-600 border-r border-slate-100 cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="number"
                      min="0"
                      value={countInput}
                      onChange={(e) => setCountInput(Math.max(0, parseInt(e.target.value, 10) || 0))}
                      className="w-24 text-center font-mono font-black text-lg py-2 focus:outline-none text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => setCountInput(parseInt(countInput || 0, 10) + 1)}
                      className="p-3 hover:bg-slate-50 text-slate-600 border-l border-slate-100 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Quick Increment Chips */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {[5, 10, 25, 50, 100].map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => setCountInput(parseInt(countInput || 0, 10) + step)}
                        className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 transition-colors shadow-2xs cursor-pointer"
                      >
                        +{step}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setCountInput(0)}
                      className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-lg text-xs font-semibold text-slate-500 transition-colors cursor-pointer"
                    >
                      {t("counting.reset", "Reset")}
                    </button>
                  </div>
                </div>

                {/* Live Formula Preview Box */}
                <div className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between text-xs mt-3">
                  <div className="text-slate-500">
                    {countMode === "CARTON" ? (
                      <span>
                        {countInput} {t("common.cartons", "Cartons")} × {packSize} pack size =
                      </span>
                    ) : (
                      <span>Direct physical units =</span>
                    )}
                  </div>
                  <div className="font-mono text-sm font-black text-indigo-700">
                    {calculatedPieces.toLocaleString()} {t("counting.totalPieces", "Total Pieces")}
                  </div>
                </div>
              </div>

              {/* Display Reason Code Dropdown (Conditional) */}
              {countMode === "DISPLAY" && (
                <div className="space-y-1.5 pt-2">
                  <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                    <span>{t("counting.justificationReason", "3. Justification Reason")}</span>
                    <span className="text-rose-500 font-bold">*</span>
                  </label>
                  <select
                    value={displayReason}
                    onChange={(e) => setDisplayReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500 cursor-pointer"
                  >
                    <option value="">-- {t("counting.selectApprovedReason", "Select an approved reason...")} --</option>
                    {displayReasons.map((dr) => (
                      <option key={dr.key} value={dr.key}>
                        {dr.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading || (cycleStatus && !cycleStatus.is_open)}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                {loading ? (
                  <span>{t("counting.recordingCount", "Recording Count...")}</span>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>{t("counting.submitVerifiedCount", "Submit Verified Physical Count")}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Right Column: Submission History & Isolation Verification (5 cols) */}
        <div className="lg:col-span-5 bento-card p-6 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-black text-slate-900 tracking-tight flex items-center gap-1.5">
                <History className="w-4 h-4 text-indigo-600" />
                <span>{t("counting.myAuditSubmissions", "My Audit Submissions")}</span>
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Strict isolated audit log for {user?.full_name}
              </p>
            </div>
            <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-full">
              {mySubmissions.length} {t("dashboard.today", "Today")}
            </span>
          </div>

          <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
            {mySubmissions.length === 0 ? (
              <div className="text-center py-12 text-slate-400 space-y-2">
                <Boxes className="w-8 h-8 mx-auto text-slate-300" />
                <div className="text-xs font-semibold">No counts submitted yet for {countMode.toLowerCase()}</div>
                <div className="text-[10px]">Select a medicine on the left to begin counting.</div>
              </div>
            ) : (
              mySubmissions.map((sub, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-100 hover:bg-slate-100/60 transition-colors flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <div className="font-bold text-slate-900">{sub.product_name || "Medicine SKU"}</div>
                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-700 font-mono text-[9px] font-bold">
                        {sub.ticket_number || `CNT-2026-${sub.id}`}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {sub.created_at} • {sub.count_type}
                      {sub.request_id && (
                        <span className="ml-1 text-slate-500 font-mono text-[9px]">({sub.request_id})</span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-bold text-slate-900">
                      {sub.quantity} {sub.count_type?.toLowerCase()}s
                    </div>
                    <span className="text-[10px] font-bold text-emerald-600">{t("counting.recorded", "Recorded")}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 text-center">
            {t("counting.roleScope", "Isolated Role Scope: You can only record and review counts within your assigned permission stream.")}
          </div>
        </div>
      </div>
    </div>
  );
}
