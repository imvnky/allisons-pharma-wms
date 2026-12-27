import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import { apiRequest } from "../services/api";
import FefoExpiryBadges, { formatExpiryMonthYear, MonthYearInput } from "../components/FefoExpiryBadges";
import PortalSelect from "../components/PortalSelect";
import {
  Boxes,
  Box,
  Store,
  CheckCircle2,
  AlertTriangle,
  Search,
  Save,
  Clock,
  Copy,
  Check,
  Filter,
  ListChecks,
  Plus,
  Trash2,
  Lock
} from "lucide-react";

export default function StockCountingPage() {
  const { user, activeWarehouse } = useAuth();
  const { language, t } = useLanguage();
  const { toast } = useDialog();
  const isPt = language === "pt";
  const effectiveCountingWhId =
    activeWarehouse?.id && activeWarehouse.id !== "ALL"
      ? activeWarehouse.id
      : user?.warehouse?.id || 1;

  const initialMode =
    user?.role?.code === "CARTON_STAFF"
      ? "CARTON"
      : user?.role?.code === "LOOSE_STAFF"
      ? "LOOSE"
      : user?.role?.code === "DISPLAY_STAFF"
      ? "DISPLAY"
      : "CARTON";

  const [countMode, setCountMode] = useState(initialMode);
  const [activeTab, setActiveTab] = useState("terminal"); // "terminal" or "submissions"
  const [products, setProducts] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [rowInputs, setRowInputs] = useState({});
  const [rowCountEntries, setRowCountEntries] = useState({});
  const [rowReasons, setRowReasons] = useState({});
  const [submittingId, setSubmittingId] = useState(null);
  const [submittingAll, setSubmittingAll] = useState(false);
  const [updatingRule, setUpdatingRule] = useState(false);
  const isSuperAdmin = user?.role?.code === "SUPER_ADMIN";
  const [mySubmissions, setMySubmissions] = useState([]);
  const [cycleStatus, setCycleStatus] = useState(null);
  const [successData, setSuccessData] = useState(null);
  const [copiedKey, setCopiedKey] = useState(null);

  const [displayReasons, setDisplayReasons] = useState([
    { key: "BROKEN_DISPLAY", label: isPt ? "Danificado / Quebrado na Montra" : "Broken / Damaged on Display Floor" },
    { key: "EXPIRED_SHOWCASE", label: isPt ? "Expirado na Prateleira de Exposição" : "Expired on Showcase Shelf" },
    { key: "CUSTOMER_SAMPLING", label: isPt ? "Amostra Autorizada a Médico / Cliente" : "Authorized Doctor / Customer Sampling" },
    { key: "REPLACED_BATCH", label: isPt ? "Substituído por Lote Novo em Estoque" : "Replaced with Fresh Batch from Stock" },
    { key: "AUDIT_CORRECTION", label: isPt ? "Correção de Contagem do Dia Anterior" : "Previous Day Miscount Correction" },
  ]);

  function buildDefaultEntriesForProduct(product) {
    const prefills = product?.prefill_expiries || [];
    if (prefills.length > 0) {
      return prefills.map((pf) => ({
        expiry_date: pf.expiry_date || "",
        quantity: "",
        locked: true,
        remaining_cartons: pf.remaining_cartons || 0,
        remaining_units: pf.remaining_units || 0,
      }));
    }
    return [{ expiry_date: "", quantity: "", locked: false }];
  }

  function loadProducts(preserveOthers = false, submittedProductId = null) {
    const whQs = effectiveCountingWhId ? `&warehouse_id=${effectiveCountingWhId}` : "";
    apiRequest(`/counts/products?count_type=${countMode}${whQs}`)
      .then((data) => {
        const list = data || [];
        setProducts(list);
        setRowCountEntries((prev) => {
          const next = preserveOthers ? { ...prev } : {};
          for (const p of list) {
            if (!preserveOthers || p.id === submittedProductId || !next[p.id]) {
              next[p.id] = buildDefaultEntriesForProduct(p);
            }
          }
          return next;
        });
      })
      .catch(console.log);
  }

  useEffect(() => {
    loadProducts();

    apiRequest("/admin/lookups?active_only=true")
      .then((data) => {
        const found = data?.find((d) => d.type_code === "DISPLAY_REASON");
        if (found && found.values?.length > 0) {
          setDisplayReasons(found.values.filter((v) => v.is_active));
        }
      })
      .catch(console.warn);

    loadSubmissions();
    const whQs = effectiveCountingWhId ? `?warehouse_id=${effectiveCountingWhId}` : "";
    apiRequest(`/counts/cycle-status${whQs}`)
      .then((cs) => setCycleStatus(cs))
      .catch(() => {});
  }, [countMode, effectiveCountingWhId]);

  function loadSubmissions() {
    const whQs = effectiveCountingWhId ? `&warehouse_id=${effectiveCountingWhId}` : "";
    apiRequest(`/counts/my-submissions?count_type=${countMode}${whQs}`)
      .then((data) => setMySubmissions(data || []))
      .catch(console.log);
  }

  function getCountEntries(product) {
    const productId = typeof product === "object" ? product.id : product;
    if (rowCountEntries[productId]) return rowCountEntries[productId];
    return typeof product === "object"
      ? buildDefaultEntriesForProduct(product)
      : [{ expiry_date: "", quantity: "", locked: false }];
  }

  function addCountEntryBox(product) {
    const productId = typeof product === "object" ? product.id : product;
    setRowCountEntries((prev) => {
      const cur = prev[productId] || buildDefaultEntriesForProduct(typeof product === "object" ? product : null);
      return {
        ...prev,
        [productId]: [...cur, { expiry_date: "", quantity: "", locked: false }],
      };
    });
  }

  function updateCountEntryBox(product, idx, fieldOrPatch, value) {
    const productId = typeof product === "object" ? product.id : product;
    const patch = typeof fieldOrPatch === "object" ? fieldOrPatch : { [fieldOrPatch]: value };
    setRowCountEntries((prev) => {
      const cur = prev[productId] || buildDefaultEntriesForProduct(typeof product === "object" ? product : null);
      const next = cur.map((en, i) => (i === idx ? { ...en, ...patch } : en));
      return { ...prev, [productId]: next };
    });
  }

  function removeCountEntryBox(product, idx) {
    const productId = typeof product === "object" ? product.id : product;
    setRowCountEntries((prev) => {
      const cur = prev[productId] || [{ expiry_date: "", quantity: "", locked: false }];
      if (cur.length <= 1 || cur[idx]?.locked) return prev;
      return { ...prev, [productId]: cur.filter((_, i) => i !== idx) };
    });
  }

  async function handleSubmitRow(product) {
    if (countMode === "DISPLAY") {
      const qty = parseInt(rowInputs[product.id], 10);
      if (isNaN(qty) || qty < 0) {
        toast.error(isPt ? "Introduza uma quantidade válida (0 ou superior)." : "Please enter a valid quantity (0 or greater).");
        return;
      }

      const reasonKey = rowReasons[product.id] || (qty > 0 ? "AUDIT_CORRECTION" : null);
      setSubmittingId(product.id);
      try {
        const res = await apiRequest("/counts/submit", "POST", {
          product_id: product.id,
          count_type: countMode,
          warehouse_id: effectiveCountingWhId,
          quantity: qty,
          change_reason_key: reasonKey,
        });

        const ticket = res.ticket_number || `CNT-2026-${res.count_id || 1}`;
        const reqId = res.request_id || res._request_id || "";

        setSuccessData({
          ticket,
          reqId,
          product: product.name,
          quantity: qty,
          mode: countMode.toLowerCase(),
        });

        setTimeout(() => setSuccessData(null), 6000);
        setRowInputs((prev) => ({ ...prev, [product.id]: "" }));
        loadSubmissions();
      } catch (err) {
        toast.error(`${t("counting.submissionErrPrefix", "Submission error")}: ${err.message}`);
      } finally {
        setSubmittingId(null);
      }
      return;
    }

    // CARTON or LOOSE multi-location entries with Expiry-first gate
    const entries = getCountEntries(product);
    const isMedicine = (product.product_type || "Medicines") !== "Promotional Articles";
    const requireExp =
      countMode === "CARTON"
        ? (cycleStatus?.mandatory_expiry_carton ?? true)
        : countMode === "LOOSE"
        ? (cycleStatus?.mandatory_expiry_loose ?? true)
        : false;
    const needsMandatoryExpiry = isMedicine && requireExp;
    const validEntries = entries.filter((en) => en.quantity !== "" && !isNaN(parseInt(en.quantity, 10)));
    if (validEntries.length === 0) {
      toast.error(isPt ? "Introduza pelo menos uma quantidade válida." : "Please enter at least one valid quantity.");
      return;
    }
    for (let i = 0; i < validEntries.length; i++) {
      const qty = parseInt(validEntries[i].quantity, 10);
      if (isNaN(qty) || qty < 0) {
        toast.error(isPt ? `Linha ${i + 1}: Quantidade inválida.` : `Box #${i + 1}: Please enter a valid quantity (0 or greater).`);
        return;
      }
      if (needsMandatoryExpiry && !validEntries[i].expiry_date) {
        toast.error(isPt ? `Linha ${i + 1}: Introduza primeiro a data de validade.` : `Box #${i + 1}: Expiry date is mandatory before counting.`);
        return;
      }
    }

    setSubmittingId(product.id);
    try {
      const res = await apiRequest("/counts/submit", "POST", {
        product_id: product.id,
        count_type: countMode,
        warehouse_id: effectiveCountingWhId,
        entries: validEntries.map((en) => ({
          quantity: parseInt(en.quantity, 10) || 0,
          expiry_date: en.expiry_date || null,
        })),
      });

      const ticket = res.ticket_number || `CNT-2026-${res.count_id || 1}`;
      const reqId = res.request_id || res._request_id || "";
      const totalLogged = validEntries.reduce((s, en) => s + (parseInt(en.quantity, 10) || 0), 0);

      setSuccessData({
        ticket,
        reqId,
        product: product.name,
        quantity: totalLogged,
        mode: countMode.toLowerCase(),
      });

      setTimeout(() => setSuccessData(null), 6000);
      loadProducts(true, product.id);
      loadSubmissions();
    } catch (err) {
      toast.error(`${t("counting.submissionErrPrefix", "Submission error")}: ${err.message}`);
    } finally {
      setSubmittingId(null);
    }
  }

  function getReadyBulkItems() {
    const items = [];
    for (const p of products) {
      const isMedicine = (p.product_type || "Medicines") !== "Promotional Articles";
      if (countMode === "DISPLAY") {
        const raw = rowInputs[p.id];
        if (raw === undefined || raw === "") continue;
        const qty = parseInt(raw, 10);
        if (isNaN(qty) || qty < 0) {
          return { error: `${p.name}: ${isPt ? "Quantidade inválida." : "Please enter a valid quantity (0 or greater)."}` };
        }
        items.push({
          product_id: p.id,
          quantity: qty,
          change_reason_key: rowReasons[p.id] || (qty > 0 ? "AUDIT_CORRECTION" : null),
        });
      } else {
        const entries = getCountEntries(p);
        const nonEmpty = entries.filter((en) => en.quantity !== "" && en.quantity !== null && en.quantity !== undefined);
        if (nonEmpty.length === 0) continue;
        for (let i = 0; i < nonEmpty.length; i++) {
          const qty = parseInt(nonEmpty[i].quantity, 10);
          if (isNaN(qty) || qty < 0) {
            return {
              error: `${p.name} (#${i + 1}): ${isPt ? "Quantidade inválida." : "Please enter a valid quantity (0 or greater)."}`,
            };
          }
          if (isMedicine && requireExpiryForMode && !nonEmpty[i].expiry_date) {
            return {
              error: `${p.name} (#${i + 1}): ${isPt ? "Introduza primeiro o mês e ano de validade." : "Expiry month & year is mandatory before counting."}`,
            };
          }
        }
        items.push({
          product_id: p.id,
          entries: nonEmpty.map((en) => ({
            quantity: parseInt(en.quantity, 10) || 0,
            expiry_date: en.expiry_date || null,
          })),
        });
      }
    }
    return { items };
  }

  async function handleSubmitAll() {
    if (isLocked || submittingAll) return;
    const { items, error } = getReadyBulkItems();
    if (error) {
      toast.error(error);
      return;
    }
    if (!items || items.length === 0) {
      toast.error(isPt ? "Introduza pelo menos uma contagem antes de submeter." : "Please enter at least one product count before submitting.");
      return;
    }

    setSubmittingAll(true);
    try {
      const res = await apiRequest("/counts/submit-bulk", "POST", {
        count_type: countMode,
        warehouse_id: effectiveCountingWhId,
        items,
      });
      const ticketLabel =
        res.first_ticket && res.last_ticket && res.first_ticket !== res.last_ticket
          ? `${res.first_ticket} → ${res.last_ticket}`
          : res.first_ticket || `CNT-2026`;
      setSuccessData({
        ticket: ticketLabel,
        reqId: res.request_id || res._request_id || "",
        product: `${res.products_submitted} ${isPt ? "produtos" : "products"}`,
        quantity: res.total_quantity || 0,
        mode: countMode.toLowerCase(),
      });
      setTimeout(() => setSuccessData(null), 6000);
      setRowInputs({});
      loadProducts();
      loadSubmissions();
    } catch (err) {
      toast.error(`${t("counting.bulkErrPrefix", "Bulk submission error")}: ${err.message}`);
    } finally {
      setSubmittingAll(false);
    }
  }

  const categories = ["All", ...Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort()];

  const filteredProducts = products.filter((p) => {
    const matchesCat = selectedCategory === "All" || p.category === selectedCategory;
    const term = searchQuery.toLowerCase();
    const matchesSearch =
      !term ||
      (p.name || "").toLowerCase().includes(term) ||
      (p.sku || "").toLowerCase().includes(term) ||
      (p.category || "").toLowerCase().includes(term);
    return matchesCat && matchesSearch;
  });

  const isLocked = cycleStatus && !cycleStatus.is_open;
  const requireExpiryForMode =
    countMode === "CARTON"
      ? (cycleStatus?.mandatory_expiry_carton ?? true)
      : countMode === "LOOSE"
      ? (cycleStatus?.mandatory_expiry_loose ?? true)
      : false;

  async function handleToggleMandatoryExpiry(modeKey) {
    if (!isSuperAdmin || updatingRule) return;
    const nextVal =
      modeKey === "CARTON"
        ? !(cycleStatus?.mandatory_expiry_carton ?? true)
        : !(cycleStatus?.mandatory_expiry_loose ?? true);
    setUpdatingRule(true);
    try {
      const body =
        modeKey === "CARTON"
          ? { mandatory_expiry_carton: nextVal }
          : { mandatory_expiry_loose: nextVal };
      const res = await apiRequest("/admin/counting-expiry-rules", "PUT", body);
      setCycleStatus((prev) => ({
        ...(prev || {}),
        mandatory_expiry_carton: res.mandatory_expiry_carton,
        mandatory_expiry_loose: res.mandatory_expiry_loose,
      }));
      toast.success(isPt ? "Regra de validade atualizada." : "Mandatory expiry rule updated.");
    } catch (err) {
      toast.error(`${t("counting.ruleErrPrefix", "Error updating rule")}: ${err.message}`);
    } finally {
      setUpdatingRule(false);
    }
  }

  const { footerTotalQty, footerTotalPieces, readySubmitCount } = (() => {
    let fQty = 0;
    let fPieces = 0;
    let readyCount = 0;

    for (const p of filteredProducts) {
      const packSize = p.units_per_carton || 1;
      if (countMode === "DISPLAY") {
        const val = parseInt(rowInputs[p.id], 10);
        if (!isNaN(val) && val >= 0) {
          fQty += val;
          fPieces += val;
        }
      } else {
        const entries = getCountEntries(p);
        const sumQty = entries.reduce((acc, en) => {
          const q = parseInt(en.quantity, 10);
          return acc + (!isNaN(q) && q >= 0 ? q : 0);
        }, 0);
        fQty += sumQty;
        fPieces += countMode === "CARTON" ? sumQty * packSize : sumQty;
      }
    }

    for (const p of products) {
      const isMedicine = (p.product_type || "Medicines") !== "Promotional Articles";
      if (countMode === "DISPLAY") {
        if (rowInputs[p.id] !== undefined && rowInputs[p.id] !== "" && !isNaN(parseInt(rowInputs[p.id], 10))) {
          readyCount += 1;
        }
      } else {
        const entries = getCountEntries(p);
        if (entries.some((en) => en.quantity !== "" && !isNaN(parseInt(en.quantity, 10)) && (!isMedicine || !requireExpiryForMode || Boolean(en.expiry_date)))) {
          readyCount += 1;
        }
      }
    }

    return { footerTotalQty: fQty, footerTotalPieces: fPieces, readySubmitCount: readyCount };
  })();

  const submittedByProd = {};
  for (const sub of mySubmissions) {
    if (!sub?.product_id) continue;
    const prev = submittedByProd[sub.product_id] || { totalQty: 0, lotsCount: 0 };
    prev.totalQty += Number(sub.quantity || 0);
    prev.lotsCount += 1;
    submittedByProd[sub.product_id] = prev;
  }

  const rowModels = filteredProducts.map((p) => {
    const packSize = p.units_per_carton || 1;
    const isBusy = submittingId === p.id || submittingAll;
    const isMedicine = (p.product_type || "Medicines") !== "Promotional Articles";
    const rawVal = rowInputs[p.id] ?? "";
    const parsedVal = parseInt(rawVal, 10);
    const entries = getCountEntries(p);
    const sumQty = entries.reduce((acc, en) => {
      const q = parseInt(en.quantity, 10);
      return acc + (!isNaN(q) && q >= 0 ? q : 0);
    }, 0);
    const totalPieces =
      countMode === "DISPLAY"
        ? !isNaN(parsedVal)
          ? parsedVal
          : 0
        : countMode === "CARTON"
        ? sumQty * packSize
        : sumQty;
    const needsMandatoryExpiry = isMedicine && requireExpiryForMode;
    const canSubmitMulti = entries.some(
      (en) => en.quantity !== "" && !isNaN(parseInt(en.quantity, 10)) && (!needsMandatoryExpiry || Boolean(en.expiry_date))
    );
    return {
      p,
      packSize,
      isBusy,
      isMedicine,
      rawVal,
      entries,
      totalPieces,
      needsMandatoryExpiry,
      canSubmitMulti,
      submittedInfo: submittedByProd[p.id] || null,
    };
  });

  const localizedModeLabel =
    countMode === "CARTON"
      ? t("counting.cartonFloor", "Carton Floor")
      : countMode === "LOOSE"
      ? t("counting.looseUnits", "Loose Units")
      : t("counting.displayFloor", "Display Floor");

  return (
    <div className="p-3.5 sm:p-5 lg:p-8 pb-24 lg:pb-8 flex flex-col gap-3 sm:gap-4 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden">
      {/* Header */}
      <div className="shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4 border-b border-slate-200/90 pb-3 sm:pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Boxes className="w-5 h-5 text-indigo-600 shrink-0" />
              <span>{t("counting.title", "Floor Stock Counting Terminal")}</span>
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
              {activeWarehouse?.id === "ALL"
                ? isPt
                  ? "Armazém Mulemba (Padrão)"
                  : "Mulemba Warehouse (Default)"
                : activeWarehouse?.name || "Mulemba"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("common.welcome", "Logged in as")} <span className="font-bold text-slate-900">{user?.full_name}</span> ({user?.role?.name})
          </p>
        </div>

        {/* Mode Selector Pills — only show tabs accessible to current role */}
        {(() => {
          const roleCode = user?.role?.code;
          const canCarton = !["LOOSE_STAFF", "DISPLAY_STAFF"].includes(roleCode);
          const canLoose = !["CARTON_STAFF", "DISPLAY_STAFF"].includes(roleCode);
          const canDisplay = !["CARTON_STAFF", "LOOSE_STAFF"].includes(roleCode);
          return (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs overflow-x-auto max-w-full">
                {canCarton && (
                  <button
                    onClick={() => setCountMode("CARTON")}
                    className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                      countMode === "CARTON"
                        ? "bg-white text-indigo-700 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Boxes className="w-3.5 h-3.5" />
                    <span>{t("counting.cartonFloor", "Carton Floor")}</span>
                  </button>
                )}
                {canLoose && (
                  <button
                    onClick={() => setCountMode("LOOSE")}
                    className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                      countMode === "LOOSE"
                        ? "bg-white text-blue-700 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Box className="w-3.5 h-3.5" />
                    <span>{t("counting.looseUnits", "Loose Units")}</span>
                  </button>
                )}
                {canDisplay && (
                  <button
                    onClick={() => setCountMode("DISPLAY")}
                    className={`flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                      countMode === "DISPLAY"
                        ? "bg-white text-purple-700 shadow-2xs font-bold"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>{t("counting.displayFloor", "Display Floor")}</span>
                  </button>
                )}
              </div>
              {isSuperAdmin && (
                <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-50 border border-slate-200 text-[11px] font-bold">
                  <span className="text-slate-500 mr-1">{isPt ? "Validade Obrigatória:" : "Mandatory Expiry:"}</span>
                  <button
                    type="button"
                    disabled={updatingRule}
                    onClick={() => handleToggleMandatoryExpiry("CARTON")}
                    className={`px-2 py-0.5 rounded-lg border cursor-pointer transition-colors ${
                      (cycleStatus?.mandatory_expiry_carton ?? true)
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-amber-50 text-amber-800 border-amber-300"
                    }`}
                  >
                    {isPt ? "Cx" : "Carton"}: {(cycleStatus?.mandatory_expiry_carton ?? true) ? "ON" : "OFF"}
                  </button>
                  <button
                    type="button"
                    disabled={updatingRule}
                    onClick={() => handleToggleMandatoryExpiry("LOOSE")}
                    className={`px-2 py-0.5 rounded-lg border cursor-pointer transition-colors ${
                      (cycleStatus?.mandatory_expiry_loose ?? true)
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-amber-50 text-amber-800 border-amber-300"
                    }`}
                  >
                    {isPt ? "Solto" : "Loose"}: {(cycleStatus?.mandatory_expiry_loose ?? true) ? "ON" : "OFF"}
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Monthly Physical Inventory Gate Banner */}
      {isLocked ? (
        <div className="shrink-0 p-3.5 sm:p-4 rounded-2xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 text-xs text-rose-800">
          <div className="flex items-start sm:items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <div className="font-black text-rose-900">
                {t("counting.cycleClosedTitle", "Monthly Physical Inventory is Currently CLOSED")}
              </div>
              <div className="text-[11px] text-rose-700 mt-0.5">
                {t(
                  "counting.cycleClosedDesc",
                  "Physical counting is performed once a month. Floor submissions are locked until Super Admin starts the Monthly Inventory cycle."
                )}
              </div>
            </div>
          </div>
          <span className="self-start sm:self-center px-2.5 py-1 rounded-full bg-rose-100 border border-rose-300 text-[10px] font-black uppercase shrink-0">
            {t("counting.lockedBadge", "Locked")}
          </span>
        </div>
      ) : cycleStatus?.is_open ? (
        <div className="shrink-0 p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800">
          <div className="flex items-start sm:items-center gap-2 font-semibold min-w-0 flex-1">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            <span className="break-words leading-snug">
              <strong>{t("counting.cycleActivePrefix", "Monthly Physical Inventory is ACTIVE")}</strong> —{" "}
              {t("counting.cycleLabel", "Cycle")}:{" "}
              <span className="font-mono font-bold">{cycleStatus.cycle_code}</span>
            </span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-[10px] font-black uppercase shrink-0">
            {t("counting.openBadge", "Open")}
          </span>
        </div>
      ) : null}

      {cycleStatus?.is_open && countMode !== "DISPLAY" && !requireExpiryForMode && (
        <div className="shrink-0 p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-start sm:items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              {isPt
                ? `Validade obrigatória DESATIVADA para ${countMode === "CARTON" ? "Caixas" : "Soltos"} pelo Super Admin — pode registar quantidades agora e o Supervisor adicionará validades depois em Inventário Mensal → Retificar.`
                : `Optional Expiry Mode Active (${countMode === "CARTON" ? "Carton Floor" : "Loose Units"}): Super Admin unlocked quantity entry without expiry. Supervisors can assign missing expiries later via Monthly Inventory → Rectify.`}
            </span>
          </div>
          <span className="self-start sm:self-center px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[10px] font-black uppercase shrink-0">
            {isPt ? "Validade Opcional" : "Expiry Optional"}
          </span>
        </div>
      )}

      {/* Success Toast */}
      {successData && (
        <div className="shrink-0 p-3.5 sm:p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <div className="font-bold text-slate-900">
                {t("counting.loggedBannerTitle", `Logged ${successData.quantity} ${successData.mode}s for ${successData.product}!`, {
                  qty: successData.quantity,
                  mode: localizedModeLabel,
                  product: successData.product,
                })}
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                {t("counting.loggedBannerDesc", "Transaction verified & sealed in PostgreSQL audit ledger.")}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 shadow-2xs">
              <span className="text-[10px] text-slate-400 font-bold uppercase">{t("counting.ticketLabel", "Ticket")}:</span>
              <span className="font-mono font-black text-indigo-700 text-xs">{successData.ticket}</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(successData.ticket);
                  setCopiedKey("ticket");
                  setTimeout(() => setCopiedKey(null), 1800);
                }}
                className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                title={t("counting.copyTicket", "Copy Ticket Number")}
              >
                {copiedKey === "ticket" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>

            {successData.reqId && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-emerald-200 shadow-2xs">
                <span className="text-[10px] text-slate-400 font-bold uppercase">{t("counting.traceIdLabel", "Trace ID")}:</span>
                <span className="font-mono text-slate-700 text-[11px]">{successData.reqId}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(successData.reqId);
                    setCopiedKey("req");
                    setTimeout(() => setCopiedKey(null), 1800);
                  }}
                  className="p-1 hover:bg-slate-100 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                  title={t("counting.copyReq", "Copy Request ID")}
                >
                  {copiedKey === "req" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full-Page Toolbar: Tabs, Search & Category Filter */}
      <div className="shrink-0 bento-card p-3 sm:p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5 sm:gap-3">
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-[11px] sm:text-xs font-bold w-full lg:w-auto">
          <button
            onClick={() => setActiveTab("terminal")}
            className={`flex-1 lg:flex-none px-2 sm:px-4 py-1.5 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === "terminal" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Boxes className="w-3.5 h-3.5 shrink-0" />
            <span>{t("counting.countingSheet", "Counting Sheet")} ({filteredProducts.length})</span>
          </button>
          <button
            onClick={() => setActiveTab("submissions")}
            className={`flex-1 lg:flex-none px-2 sm:px-4 py-1.5 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
              activeTab === "submissions" ? "bg-white text-indigo-700 shadow-2xs" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ListChecks className="w-3.5 h-3.5 shrink-0" />
            <span>{t("counting.myTodaySubmissions", "My Submissions")} ({mySubmissions.length})</span>
          </button>
        </div>

        {activeTab === "terminal" && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
            <div className="relative w-full sm:flex-1 lg:w-80">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder={t("counting.scanBarcodeOrType", "Search product name, SKU, or category...")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm sm:text-xs focus:outline-none focus:bg-white text-slate-800"
              />
            </div>

            <div className="flex items-center gap-1.5 w-full sm:w-auto">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <PortalSelect
                value={selectedCategory}
                onChange={(val) => setSelectedCategory(val)}
                title={t("counting.categoryCol", "Category")}
                options={categories.map((c) => ({
                  value: c,
                  label: c === "All" ? `${t("counting.allCategories", "All Categories")} (${products.length})` : c,
                }))}
                className="flex-1 min-w-0 sm:w-52 px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-700"
              />
            </div>

            <button
              type="button"
              disabled={isLocked || submittingAll || readySubmitCount === 0}
              onClick={handleSubmitAll}
              className="hidden lg:inline-flex px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {submittingAll
                  ? t("common.saving", "Saving...")
                  : `${t("counting.submitAllBtn", isPt ? "Submeter Tudo" : "Submit All")} (${readySubmitCount})`}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Full-Page View Content */}
      {activeTab === "terminal" ? (
        <>
          {/* Mobile & Tablet Card Grid (< 1024px) */}
          <div className="lg:hidden">
            {rowModels.length === 0 ? (
              <div className="bento-card p-8 text-center text-xs text-slate-400">
                {t("counting.noProductsMatch", "No active products found matching your search.")}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {rowModels.map(({ p, packSize, isBusy, isMedicine, rawVal, entries, totalPieces, canSubmitMulti, submittedInfo }) => (
                  <div key={p.id} className="bento-card p-3.5 sm:p-4 space-y-3 flex flex-col justify-between">
                    <div className="space-y-2.5">
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 leading-snug">{p.name}</div>
                          <div className="text-xs font-mono font-semibold text-indigo-700 mt-0.5 truncate">{p.sku}</div>
                        </div>
                        <span className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono text-xs font-bold text-slate-700 shrink-0">
                          {packSize}/{isPt ? "cx" : "ctn"}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold border border-slate-200">
                          {p.category}
                        </span>
                        {submittedInfo && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span>
                              {t("counting.submittedBadge", "Submitted")} ({submittedInfo.totalQty}{" "}
                              {countMode === "CARTON" ? (isPt ? "cx" : "ctns") : isPt ? "un" : "pcs"}
                              {submittedInfo.lotsCount > 1 ? ` • ${submittedInfo.lotsCount} ${isPt ? "lotes" : "lots"}` : ""})
                            </span>
                          </span>
                        )}
                      </div>

                      {/* System Expiry (FEFO) when present (blind counting: hide expected quantities) */}
                      {p.expiry_lots && p.expiry_lots.length > 0 && (
                        <div className="pt-1 space-y-1">
                          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            {t("counting.systemExpiryFefo", "System Expiry (FEFO)")}
                          </div>
                          <FefoExpiryBadges lots={p.expiry_lots} isPt={isPt} hideQuantities={true} />
                        </div>
                      )}

                      {/* Mode Inputs */}
                      {countMode === "DISPLAY" ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                          <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">
                              {t("counting.displayQtyLabel", "Display Qty")}
                            </label>
                            <input
                              type="number"
                              min="0"
                              inputMode="numeric"
                              disabled={isLocked || isBusy}
                              placeholder={t("counting.enterQtyShort", "Enter qty")}
                              value={rawVal}
                              onChange={(e) =>
                                setRowInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !isLocked && rawVal !== "") {
                                  e.preventDefault();
                                  handleSubmitRow(p);
                                }
                              }}
                              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 disabled:bg-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1">
                              {t("counting.justificationCol", "Justification Reason")}
                            </label>
                            <PortalSelect
                              disabled={isLocked || isBusy}
                              value={rowReasons[p.id] || ""}
                              title={t("counting.justificationCol", "Justification Reason")}
                              placeholder={t("counting.selectReasonShort", "-- Select reason --")}
                              searchable={false}
                              menuMinWidth={240}
                              align="right"
                              onChange={(val) =>
                                setRowReasons((prev) => ({ ...prev, [p.id]: val }))
                              }
                              options={[
                                { value: "", label: t("counting.selectReasonShort", "-- Select reason --") },
                                ...displayReasons.map((dr) => ({ value: dr.key, label: dr.label })),
                              ]}
                              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2 pt-2 border-t border-slate-100">
                          {entries.map((en, idx) => {
                            const qtyUnlocked = !isMedicine || !requireExpiryForMode || Boolean(en.expiry_date);
                            return (
                              <div key={idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-600">
                                    {t("counting.expiryMandatoryCol", "Expiry")}{" "}
                                    {requireExpiryForMode ? (
                                      <span className="text-rose-500">*</span>
                                    ) : (
                                      <span className="font-normal text-slate-400">({isPt ? "Opcional" : "Optional"})</span>
                                    )}
                                  </span>
                                  {entries.length > 1 && !en.locked && !isLocked && (
                                    <button
                                      type="button"
                                      onClick={() => removeCountEntryBox(p, idx)}
                                      className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 hover:text-rose-700 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>{t("common.remove", "Remove")}</span>
                                    </button>
                                  )}
                                </div>

                                {en.locked && en.expiry_date ? (
                                  <div className="w-full px-3 py-2 rounded-xl border border-amber-200 bg-amber-50/80 text-xs font-mono font-bold text-amber-900 flex items-center justify-between gap-1.5">
                                    <span className="inline-flex items-center gap-1.5">
                                      <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                      <span>{formatExpiryMonthYear(en.expiry_date)}</span>
                                    </span>
                                  </div>
                                ) : (
                                  <MonthYearInput
                                    disabled={isLocked || isBusy}
                                    value={en.expiry_date}
                                    highlightRequired={isMedicine && requireExpiryForMode}
                                    className="w-full justify-between"
                                    onChange={(val) =>
                                      updateCountEntryBox(p, idx, { expiry_date: val, locked: false })
                                    }
                                  />
                                )}

                                <div className="flex items-center gap-2">
                                  <input
                                    type="number"
                                    min="0"
                                    inputMode="numeric"
                                    disabled={isLocked || isBusy || !qtyUnlocked}
                                    placeholder={
                                      qtyUnlocked
                                        ? countMode === "CARTON"
                                          ? t("counting.cartonsCountedCol", "Cartons Counted")
                                          : t("counting.looseCountedCol", "Loose Units Counted")
                                        : isPt
                                        ? "Validade 1º"
                                        : "Expiry first"
                                    }
                                    value={en.quantity}
                                    onChange={(e) => updateCountEntryBox(p, idx, "quantity", e.target.value)}
                                    className="flex-1 min-w-0 w-full px-3 py-2 rounded-xl border border-slate-200 bg-white font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
                                  />
                                  {!qtyUnlocked && <Lock className="w-4 h-4 text-slate-400 shrink-0" />}
                                </div>
                              </div>
                            );
                          })}

                          {!isLocked && (
                            <button
                              type="button"
                              onClick={() => addCountEntryBox(p)}
                              className="w-full py-2 rounded-xl border border-dashed border-indigo-300 bg-indigo-50/50 hover:bg-indigo-50 text-indigo-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>{t("counting.addLotMobileBtn", "+ Add Another Lot / Location")}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Card Footer: Total Pieces + Submit */}
                    <div className="flex items-center justify-between pt-2.5 border-t border-slate-100">
                      <div>
                        <span className="text-xs text-slate-500 font-semibold">{t("counting.totalPieces", "Total Pieces")}: </span>
                        <span className="text-sm font-black font-mono text-indigo-700">
                          {totalPieces.toLocaleString()} {isPt ? "unid." : "pcs"}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={
                          isLocked ||
                          isBusy ||
                          (countMode === "DISPLAY" ? rawVal === "" : !canSubmitMulti)
                        }
                        onClick={() => handleSubmitRow(p)}
                        className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{isBusy ? t("common.saving", "Saving...") : t("counting.submitBtn", "Submit")}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sticky Mobile & Tablet Bottom Submit Bar (< 1024px) */}
          {rowModels.length > 0 && (
            <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-xs border-t border-slate-200 px-3.5 sm:px-6 py-2.5 flex items-center justify-between gap-3 shadow-[0_-4px_14px_rgba(15,23,42,0.08)]">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                  {t("counting.totalCountedLabel", "Total Counted")}
                </div>
                <div className="text-xs sm:text-sm font-black font-mono text-indigo-700 truncate">
                  {footerTotalQty.toLocaleString()}{" "}
                  {countMode === "CARTON" ? (isPt ? "cxs" : "ctns") : (isPt ? "unid." : "pcs")} •{" "}
                  {footerTotalPieces.toLocaleString()} {isPt ? "unid." : "pcs"}
                </div>
              </div>
              <button
                type="button"
                disabled={isLocked || submittingAll || readySubmitCount === 0}
                onClick={handleSubmitAll}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {submittingAll
                    ? t("common.saving", "Saving...")
                    : `${t("counting.submitAllBtn", isPt ? "Submeter Tudo" : "Submit All")} (${readySubmitCount})`}
                </span>
              </button>
            </div>
          )}

          {/* Desktop Table (>= 1024px, preserved intact) */}
          <div className="hidden lg:flex bento-card overflow-hidden flex-1 min-h-0 flex-col">
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4">{t("counting.skuCol", "SKU Code")}</th>
                    <th className="py-3 px-4">{t("counting.productNameCol", "Product Name")}</th>
                    <th className="py-3 px-4">{t("counting.categoryCol", "Category")}</th>
                    <th className="py-3 px-4 min-w-[160px]">{t("counting.systemExpiryFefo", "System Expiry (FEFO)")}</th>
                    <th className="py-3 px-4 text-center">{t("counting.unitsCtnCol", "Units / Carton")}</th>
                    <th className="py-3 px-4 w-52">
                      {countMode === "CARTON"
                        ? t("counting.cartonsCountedCol", "Cartons Counted")
                        : countMode === "LOOSE"
                        ? t("counting.looseCountedCol", "Loose Units Counted")
                        : t("counting.displayCountedCol", "Display Units Counted")}
                    </th>
                    {countMode !== "DISPLAY" && (
                      <th className="py-3 px-4 min-w-[210px]">
                        {t("counting.expiryMandatoryCol", "Expiry")}{" "}
                        {requireExpiryForMode ? (
                          <span className="text-rose-500">*</span>
                        ) : (
                          <span className="text-[10px] font-normal text-slate-400">({isPt ? "Opcional" : "Optional"})</span>
                        )}
                      </th>
                    )}
                    <th className="py-3 px-4 text-right">{t("counting.totalPieces", "Total Pieces")}</th>
                    {countMode === "DISPLAY" && <th className="py-3 px-4 w-56">{t("counting.justificationCol", "Justification Reason")}</th>}
                    <th className="py-3 px-4 text-right w-32">{t("counting.actionCol", "Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rowModels.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-400">
                        {t("counting.noProductsMatch", "No active products found matching your search.")}
                      </td>
                    </tr>
                  ) : (
                    rowModels.map(({ p, packSize, isBusy, isMedicine, rawVal, entries, totalPieces, canSubmitMulti, submittedInfo }) => (
                        <tr key={p.id} className="hover:bg-slate-50/70 transition-colors align-top">
                          <td className="py-2.5 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">
                            {p.sku}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-bold text-slate-900">{p.name}</div>
                            {submittedInfo && (
                              <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold whitespace-nowrap">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                <span>
                                  {t("counting.submittedBadge", "Submitted")} ({submittedInfo.totalQty}{" "}
                                  {countMode === "CARTON" ? (isPt ? "cx" : "ctns") : isPt ? "un" : "pcs"}
                                  {submittedInfo.lotsCount > 1 ? ` • ${submittedInfo.lotsCount} ${isPt ? "lotes" : "lots"}` : ""})
                                </span>
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
                              {p.category}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <FefoExpiryBadges lots={p.expiry_lots} isPt={isPt} hideQuantities={true} />
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono font-bold text-slate-700">
                            {packSize}
                          </td>
                          {countMode === "DISPLAY" ? (
                            <td className="py-2.5 px-4">
                              <input
                                type="number"
                                min="0"
                                disabled={isLocked || isBusy}
                                placeholder={t("counting.enterQtyShort", "Enter qty")}
                                value={rawVal}
                                onChange={(e) =>
                                  setRowInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && !isLocked && rawVal !== "") {
                                    e.preventDefault();
                                    handleSubmitRow(p);
                                  }
                                }}
                                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono font-bold text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 disabled:bg-slate-100"
                              />
                            </td>
                          ) : (
                            <>
                              <td className="py-2.5 px-4">
                                <div className="space-y-1.5">
                                  {entries.map((en, idx) => {
                                    const qtyUnlocked = !isMedicine || !requireExpiryForMode || Boolean(en.expiry_date);
                                    return (
                                      <div key={idx} className="flex items-center gap-1.5">
                                        <input
                                          type="number"
                                          min="0"
                                          disabled={isLocked || isBusy || !qtyUnlocked}
                                          placeholder={
                                            qtyUnlocked
                                              ? isPt
                                                ? "Qtd"
                                                : "Qty"
                                              : isPt
                                              ? "Validade 1º"
                                              : "Expiry first"
                                          }
                                          title={
                                            !qtyUnlocked
                                              ? t("counting.unlockWithExpiryTip", "Enter Expiry Date first to unlock quantity box")
                                              : undefined
                                          }
                                          value={en.quantity}
                                          onChange={(e) => updateCountEntryBox(p, idx, "quantity", e.target.value)}
                                          className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono font-bold text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 disabled:bg-slate-100 disabled:cursor-not-allowed"
                                        />
                                        {!qtyUnlocked && (
                                          <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                                        )}
                                        {idx === entries.length - 1 && !isLocked && (
                                          <button
                                            type="button"
                                            onClick={() => addCountEntryBox(p)}
                                            title={t("counting.addLocationBox", "Add another location count + expiry box")}
                                            className="p-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 cursor-pointer shrink-0"
                                          >
                                            <Plus className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </td>
                              <td className="py-2.5 px-4">
                                <div className="space-y-1.5">
                                  {entries.map((en, idx) => (
                                    <div key={idx} className="flex items-center gap-1">
                                      {en.locked && en.expiry_date ? (
                                        <div
                                          title={t(
                                            "counting.lockedExpiryTip",
                                            "Locked from prior count"
                                          )}
                                          className="px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50/70 text-[11px] font-mono font-bold text-amber-900 inline-flex items-center gap-1.5 select-none whitespace-nowrap"
                                        >
                                          <Lock className="w-3 h-3 text-amber-600 shrink-0" />
                                          <span>{formatExpiryMonthYear(en.expiry_date)}</span>
                                        </div>
                                      ) : (
                                        <MonthYearInput
                                          disabled={isLocked || isBusy}
                                          value={en.expiry_date}
                                          highlightRequired={isMedicine && requireExpiryForMode}
                                          onChange={(val) =>
                                            updateCountEntryBox(p, idx, { expiry_date: val, locked: false })
                                          }
                                        />
                                      )}
                                      {entries.length > 1 && !en.locked && !isLocked && (
                                        <button
                                          type="button"
                                          onClick={() => removeCountEntryBox(p, idx)}
                                          className="p-1 text-rose-500 hover:bg-rose-50 rounded cursor-pointer"
                                          title={t("common.remove", "Remove")}
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </td>
                            </>
                          )}
                          <td className="py-2.5 px-4 text-right font-mono font-black text-indigo-700 whitespace-nowrap">
                            {totalPieces.toLocaleString()} {isPt ? "unid." : "pcs"}
                          </td>
                          {countMode === "DISPLAY" && (
                            <td className="py-2.5 px-4">
                              <PortalSelect
                                disabled={isLocked || isBusy}
                                value={rowReasons[p.id] || ""}
                                title={t("counting.justificationCol", "Justification Reason")}
                                placeholder={t("counting.selectReasonShort", "-- Select reason --")}
                                searchable={false}
                                menuMinWidth={240}
                                align="right"
                                onChange={(val) =>
                                  setRowReasons((prev) => ({ ...prev, [p.id]: val }))
                                }
                                options={[
                                  { value: "", label: t("counting.selectReasonShort", "-- Select reason --") },
                                  ...displayReasons.map((dr) => ({ value: dr.key, label: dr.label })),
                                ]}
                                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
                              />
                            </td>
                          )}
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              disabled={
                                isLocked ||
                                isBusy ||
                                (countMode === "DISPLAY" ? rawVal === "" : !canSubmitMulti)
                              }
                              onClick={() => handleSubmitRow(p)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                            >
                              <Save className="w-3 h-3" />
                              <span>{isBusy ? t("common.saving", "Saving...") : t("counting.submitBtn", "Submit")}</span>
                            </button>
                          </td>
                        </tr>
                    ))
                  )}
                </tbody>
                {rowModels.length > 0 && (
                  <tfoot className="sticky bottom-0 z-10 bg-slate-100 border-t-2 border-slate-300 shadow-[0_-2px_6px_rgba(0,0,0,0.06)]">
                    <tr className="text-xs font-black text-slate-900">
                      <td colSpan={5} className="py-3 px-4 uppercase tracking-wider text-slate-700">
                        {t("common.total", "Total")}
                      </td>
                      <td className="py-3 px-4 font-mono text-indigo-800 whitespace-nowrap">
                        {footerTotalQty.toLocaleString()}{" "}
                        {countMode === "CARTON" ? (isPt ? "cxs" : "ctns") : (isPt ? "unid." : "pcs")}
                      </td>
                      {countMode !== "DISPLAY" && <td className="py-3 px-4" />}
                      <td className="py-3 px-4 text-right font-mono text-indigo-800 whitespace-nowrap">
                        {footerTotalPieces.toLocaleString()} {isPt ? "unid." : "pcs"}
                      </td>
                      {countMode === "DISPLAY" && <td className="py-3 px-4" />}
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={isLocked || submittingAll || readySubmitCount === 0}
                          onClick={handleSubmitAll}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Save className="w-3 h-3" />
                          <span>
                            {submittingAll
                              ? t("common.saving", "Saving...")
                              : `${t("counting.submitAllBtn", isPt ? "Submeter Tudo" : "Submit All")} (${readySubmitCount})`}
                          </span>
                        </button>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </>
      ) : (
        <>
          {/* Mobile & Tablet Submissions Cards (< 1024px) */}
          <div className="lg:hidden">
            {mySubmissions.length === 0 ? (
              <div className="bento-card p-8 text-center text-xs text-slate-400">
                <Clock className="w-6 h-6 mx-auto mb-2 opacity-30" />
                {t("counting.noModeSubmissions", "No counts logged yet for this shift in {mode} mode.", {
                  mode: localizedModeLabel.toLowerCase(),
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {mySubmissions.map((s) => (
                  <div key={s.id} className="bento-card p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-indigo-700">
                        {s.ticket_number || `CNT-2026-${String(s.id).padStart(4, "0")}`}
                      </span>
                      <span className="font-mono text-slate-500 text-[11px]">
                        {s.submitted_at || s.created_at || "—"}
                      </span>
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900">{s.product_name}</div>
                      <div className="text-[11px] font-mono text-slate-400">{s.sku}</div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {s.expiry_date ? (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[11px] font-bold">
                            {formatExpiryMonthYear(s.expiry_date)}
                          </span>
                        ) : (
                          <FefoExpiryBadges lots={s.expiry_lots} isPt={isPt} showCartons={countMode === "CARTON"} />
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                          {localizedModeLabel}
                        </span>
                      </div>
                      <span className="font-mono font-black text-slate-900">
                        {s.quantity.toLocaleString()} {countMode === "CARTON" ? (isPt ? "cxs" : "ctns") : (isPt ? "unid." : "pcs")}
                      </span>
                    </div>
                    {s.change_reason_key && (
                      <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-50">
                        <span className="font-semibold text-slate-600">{t("counting.justificationShortCol", "Justification")}:</span>{" "}
                        {s.change_reason_key}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Desktop Submissions Table (>= 1024px) */}
          <div className="hidden lg:flex bento-card overflow-hidden flex-1 min-h-0 flex-col">
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                    <th className="py-3 px-4">{t("counting.ticketCol", "Ticket Number")}</th>
                    <th className="py-3 px-4">{t("counting.product", "Product")}</th>
                    <th className="py-3 px-4 min-w-[160px]">{t("common.expiryFefo", "Expiry (FEFO)")}</th>
                    <th className="py-3 px-4 text-center">{t("counting.modeCol", "Mode")}</th>
                    <th className="py-3 px-4 text-right">{t("counting.qty", "Quantity")}</th>
                    <th className="py-3 px-4">{t("counting.justificationShortCol", "Justification")}</th>
                    <th className="py-3 px-4 text-right">{t("counting.submittedAtCol", "Submitted At")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {mySubmissions.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="py-10 text-center text-slate-400">
                        <Clock className="w-6 h-6 mx-auto mb-2 opacity-30" />
                        {t("counting.noModeSubmissions", "No counts logged yet for this shift in {mode} mode.", {
                          mode: localizedModeLabel.toLowerCase(),
                        })}
                      </td>
                    </tr>
                  ) : (
                    mySubmissions.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-bold text-indigo-700">
                          {s.ticket_number || `CNT-2026-${String(s.id).padStart(4, "0")}`}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{s.product_name}</div>
                          <div className="text-[10px] font-mono text-slate-400">{s.sku}</div>
                        </td>
                        <td className="py-2.5 px-4">
                          {s.expiry_date ? (
                            <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-bold">
                              {formatExpiryMonthYear(s.expiry_date)}
                            </span>
                          ) : (
                            <FefoExpiryBadges lots={s.expiry_lots} isPt={isPt} showCartons={countMode === "CARTON"} />
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-center">
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold">
                            {localizedModeLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-black text-slate-900">
                          {s.quantity.toLocaleString()} {countMode === "CARTON" ? (isPt ? "cxs" : "ctns") : (isPt ? "unid." : "pcs")}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{s.change_reason_key || "—"}</td>
                        <td className="py-2.5 px-4 text-right font-mono text-slate-500">{s.submitted_at || s.created_at || "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
