import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import ChangePasswordModal from "./ChangePasswordModal";
import { getVisibleNavSections, findNavItemById } from "../config/navigationConfig";
import {
  MapPin,
  Shield,
  Bell,
  Search,
  ChevronDown,
  Check,
  LogOut,
  KeyRound,
  Sparkles,
  Command,
  Activity,
  Layers,
  X,
  Copy,
  ExternalLink,
  ArrowRight,
  ArrowLeft,
  FileSpreadsheet,
  Truck,
  Ship,
  Boxes,
  Terminal,
  Package,
  LayoutGrid,
  User as UserIcon
} from "lucide-react";

export default function Navbar({ currentView, setCurrentView }) {
  const { user, activeWarehouse, setActiveWarehouse, logout } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [showWhMenu, setShowWhMenu] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showAppSwitcher, setShowAppSwitcher] = useState(false);

  // Universal Activity & Audit Tracker Modal State
  const [showTrackerModal, setShowTrackerModal] = useState(false);
  const [trackerQuery, setTrackerQuery] = useState("");
  const [trackerResults, setTrackerResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  const [warehouses, setWarehouses] = useState([
    { id: 1, code: "MULEMBA", name: "Mulemba (Luanda North)" },
    { id: 2, code: "PALANCA", name: "Palanca (Luanda South)" },
    { id: 3, code: "LOBITO", name: "Lobito (Benguela)" },
  ]);
  const [notifications, setNotifications] = useState([]);

  const isAdminUser = user?.role?.code === "SUPER_ADMIN" || user?.role?.code === "HQ_ADMIN";
  const isCountingStaffOnly = ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(user?.role?.code);
  const canSeeAlerts = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(user?.role?.code);
  const allWarehousesLabel = t("allWarehousesConsolidated", "All Warehouses (Consolidated)");
  const allWarehousesOption = {
    id: "ALL",
    code: "ALL",
    name: allWarehousesLabel,
  };
  const dropdownWarehouses = isAdminUser ? [allWarehousesOption, ...warehouses] : warehouses;

  useEffect(() => {
    apiRequest("/admin/warehouses")
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setWarehouses(list);
        }
      })
      .catch(() => { });
  }, [user?.id]);

  useEffect(() => {
    const roleCode = user?.role?.code || "";
    const canAlerts = ["SUPER_ADMIN", "HQ_ADMIN", "SUPERVISOR"].includes(roleCode);
    if (!canAlerts) {
      setNotifications([]);
      return;
    }
    const whId = activeWarehouse?.id || user?.warehouse?.id || (isAdminUser ? "ALL" : 1);
    Promise.all([
      apiRequest(`/alerts/differences?warehouse_id=${whId}`).catch(() => null),
      apiRequest(`/alerts/near-expiry?warehouse_id=${whId}&months=8`).catch(() => null),
    ]).then(([diffRes, expRes]) => {
      const items = [];
      const nearItems = expRes?.items || [];
      const diffItems = diffRes?.items || [];
      const isPt = language === "pt";
      for (const b of nearItems.slice(0, 3)) {
        const whPrefix = b.warehouse_name ? `${b.warehouse_name.split(" ")[0]} • ` : "";
        items.push({
          id: `exp-${b.warehouse_id || ""}-${b.id}`,
          title: isPt ? `Validade Próxima (${b.days_remaining}d)` : `Near Expiry (${b.days_remaining}d)`,
          desc: `${whPrefix}${b.product_name} • ${b.units ?? b.remaining_units ?? 0} ${t("common.units", "units")}`,
          time: b.expiry_date || "",
          type: b.expiry_tier === "RED_3M" ? "urgent" : "warning",
        });
      }
      for (const d of diffItems.slice(0, 3)) {
        const whPrefix = d.warehouse_name ? `${d.warehouse_name.split(" ")[0]} • ` : "";
        items.push({
          id: `diff-${d.warehouse_id || ""}-${d.record_id}`,
          title: isPt ? "Discrepância de Estoque" : "Stock Discrepancy",
          desc: `${whPrefix}${d.product_name} (${d.difference > 0 ? `+${d.difference}` : d.difference} ${t("common.units", "units")})`,
          time: d.warehouse_name || diffRes?.warehouse_name || "",
          type: "urgent",
        });
      }
      setNotifications(items);
    });
  }, [user?.id, activeWarehouse?.id, language]);

  // Global Keyboard Shortcut (Cmd+K / Ctrl+K)
  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowTrackerModal((prev) => !prev);
      } else if (e.key === "Escape" && showTrackerModal) {
        setShowTrackerModal(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showTrackerModal]);

  // Live query debounced lookup
  useEffect(() => {
    if (!trackerQuery || trackerQuery.trim().length < 2) {
      setTrackerResults([]);
      return;
    }

    const timer = setTimeout(() => {
      setSearching(true);
      apiRequest(`/tracking/inspect?q=${encodeURIComponent(trackerQuery.trim())}`)
        .then((res) => {
          setTrackerResults(res.results || []);
        })
        .catch((err) => {
          console.warn("Tracker query failed:", err);
          setTrackerResults([]);
        })
        .finally(() => setSearching(false));
    }, 280);

    return () => clearTimeout(timer);
  }, [trackerQuery]);

  function copyToClipboard(text, idKey) {
    navigator.clipboard.writeText(text);
    setCopiedId(idKey);
    setTimeout(() => setCopiedId(null), 2000);
  }

  function handleNavigate(targetView) {
    const isCountingOnly = ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(user?.role?.code);
    if (targetView && setCurrentView) {
      setCurrentView(isCountingOnly && targetView === "dashboard" ? "counting" : targetView);
    }
    setShowTrackerModal(false);
    setTrackerQuery("");
  }

  function getCategoryIcon(type) {
    switch (type) {
      case "TRANSFER_NOTE":
        return <Truck className="w-4 h-4 text-amber-600" />;
      case "INWARD_SHIPMENT":
        return <Ship className="w-4 h-4 text-blue-600" />;
      case "COUNT_TICKET":
        return <Boxes className="w-4 h-4 text-indigo-600" />;
      case "SYSTEM_REQUEST":
        return <Terminal className="w-4 h-4 text-purple-600" />;
      case "PRODUCT_SKU":
        return <Package className="w-4 h-4 text-emerald-600" />;
      default:
        return <Activity className="w-4 h-4 text-slate-500" />;
    }
  }

  const navSections = !isCountingStaffOnly ? getVisibleNavSections(user, t) : [];
  const activeModule = currentView && currentView !== "home" ? findNavItemById(user, t, currentView) : null;

  return (
    <header className="h-14 shrink-0 bg-white border-b border-[#C4C5D7] px-3 sm:px-6 flex items-center justify-between gap-2 z-30">
      {/* Left: Brand + Home/App Switcher (non-counting roles) + Universal Searchbar */}
      <div className="flex items-center gap-1.5 sm:gap-3 lg:gap-4 shrink-0 lg:flex-1 lg:min-w-0">
        <div
          onClick={() => {
            if (!setCurrentView) return;
            const isCountingOnly = ["CARTON_STAFF", "LOOSE_STAFF", "DISPLAY_STAFF"].includes(user?.role?.code);
            setCurrentView(isCountingOnly ? "counting" : "home");
            setShowAppSwitcher(false);
          }}
          className="flex items-center gap-2 sm:gap-2.5 cursor-pointer group shrink-0"
          title="Amaldina Comércio Geral • Alisons IMS"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl overflow-hidden shadow-xs flex items-center justify-center shrink-0 group-hover:scale-105 group-hover:shadow-md transition-all">
            <img
              src="/app-logo.png"
              alt="Amaldina Logo"
              className="w-full h-full object-contain"
            />
          </div>
          <div className={isCountingStaffOnly ? "" : "hidden md:block"}>
            <div className="text-sm font-black text-slate-900 tracking-tight leading-none">
              Amaldina
            </div>
            <div className="text-[10px] font-semibold text-slate-500 tracking-wider uppercase mt-0.5">
              Alisons IMS
            </div>
          </div>
        </div>

        {/* Home & Quick App Switcher (Non-counting roles) */}
        {!isCountingStaffOnly && (
          <div className="flex items-center gap-1.5 relative shrink-0">
            {currentView !== "home" && (
              <button
                type="button"
                onClick={() => {
                  setCurrentView("home");
                  setShowAppSwitcher(false);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#F3F2FE] hover:bg-[#EDEDF9] text-[#1A1B23] hover:text-[#0037B0] border border-[#C4C5D7] hover:border-[#0037B0] text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                title={language === "pt" ? "Voltar ao Início" : "Back to Home Tiles"}
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#0037B0]" />
                <span className="hidden sm:inline">{language === "pt" ? "Início" : "Home"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowAppSwitcher((p) => !p);
                setShowWhMenu(false);
                setShowNotifications(false);
                setShowUserMenu(false);
              }}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${showAppSwitcher
                ? "bg-[#0037B0] text-white border-[#0037B0]"
                : "bg-[#F3F2FE] hover:bg-[#EDEDF9] text-[#1A1B23] border-[#C4C5D7] hover:border-[#0037B0]"
                }`}
              title={language === "pt" ? "Mudar de Módulo" : "Switch App / Module"}
            >
              <LayoutGrid className={`w-3.5 h-3.5 ${showAppSwitcher ? "text-white" : "text-[#0037B0]"}`} />
              <span className="hidden sm:inline">
                {activeModule ? activeModule.label : language === "pt" ? "Módulos" : "Apps"}
              </span>
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showAppSwitcher ? "rotate-180" : ""}`} />
            </button>

            {showAppSwitcher && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setShowAppSwitcher(false)}
                />
                <div className="absolute left-0 top-full mt-2 w-[320px] sm:w-[440px] max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-2xl p-4 z-50 space-y-4">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                    <div className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <LayoutGrid className="w-4 h-4 text-indigo-600" />
                      <span>{language === "pt" ? "Mudar de Módulo" : "Quick App Switcher"}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentView("home");
                        setShowAppSwitcher(false);
                      }}
                      className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                    >
                      {language === "pt" ? "Ver Todos os Blocos →" : "All Tiles →"}
                    </button>
                  </div>

                  {navSections.map((sec) => (
                    <div key={sec.id} className="space-y-1.5">
                      <div className="text-[10px] font-black text-slate-400 uppercase tracking-wider px-1">
                        {sec.title}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {sec.items.map((item) => {
                          const Icon = item.icon;
                          const isCurrent = currentView === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setCurrentView(item.id);
                                setShowAppSwitcher(false);
                              }}
                              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs font-bold transition-colors cursor-pointer ${isCurrent
                                ? "bg-indigo-600 text-white shadow-xs"
                                : "bg-slate-50/70 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700"
                                }`}
                            >
                              <Icon className={`w-4 h-4 shrink-0 ${isCurrent ? "text-white" : "text-indigo-600"}`} />
                              <span className="truncate">{item.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Universal Activity & Audit Tracking Search Pill */}
        <div className="hidden lg:flex items-center flex-1 max-w-md">
          <div
            onClick={() => setShowTrackerModal(true)}
            className="relative w-full cursor-pointer group"
          >
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#434655] group-hover:text-[#0037B0] transition-colors" />
            <div className="w-full pl-9 pr-14 py-1.5 bg-[#F3F2FE] hover:bg-white text-xs border border-[#C4C5D7] group-hover:border-[#0037B0] rounded-lg text-[#434655] flex items-center transition-colors select-none">
              <span>{t("nav.searchTrackPlaceholder", "Track Request ID, TRN, GRN, Ticket, or SKU...")}</span>
            </div>
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 px-1.5 py-0.5 bg-white border border-[#C4C5D7] rounded font-mono text-[10px] font-medium text-[#434655]">
              <Command className="w-2.5 h-2.5" />
              <span>K</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right Controls */}
      <div className="flex items-center gap-1 sm:gap-3 shrink-0">
        {/* Mobile Search Button */}
        <button
          onClick={() => setShowTrackerModal(true)}
          className="lg:hidden p-1.5 sm:p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 cursor-pointer"
          title={language === "pt" ? "Rastrear ID de Atividade" : "Track Activity ID"}
        >
          <Search className="w-4 h-4" />
        </button>

        {/* Warehouse Scope Selector Dropdown (hidden on < sm for locked counting staff since page header displays branch) */}
        <div className={`relative ${isAdminUser ? "" : "hidden sm:block"}`}>
          <button
            onClick={() => setShowWhMenu(!showWhMenu)}
            disabled={user?.role?.code !== "SUPER_ADMIN" && user?.role?.code !== "HQ_ADMIN"}
            className="flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white hover:bg-[#F3F2FE] border border-[#C4C5D7] hover:border-[#0037B0] text-[#1A1B23] text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5 text-[#0037B0] shrink-0" />
            <span className="truncate max-w-[66px] sm:max-w-[190px]">
              {activeWarehouse?.id === "ALL"
                ? allWarehousesLabel
                : activeWarehouse?.name || warehouses[0]?.name || "Mulemba"}
            </span>
            {(user?.role?.code === "SUPER_ADMIN" || user?.role?.code === "HQ_ADMIN") && (
              <ChevronDown className="w-3.5 h-3.5 text-[#434655] ml-0.5" />
            )}
          </button>

          {showWhMenu && (
            <div className="absolute top-full mt-1.5 right-0 w-64 bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 z-40 animate-slideDown">
              <div className="px-3.5 py-1.5 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                {t("warehouseScope", "Select Warehouse Scope")}
              </div>
              {dropdownWarehouses.map((wh) => (
                <button
                  key={wh.id}
                  onClick={() => {
                    setActiveWarehouse(wh);
                    setShowWhMenu(false);
                  }}
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-indigo-50/70 flex items-center justify-between font-medium text-slate-700 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <MapPin className={`w-3.5 h-3.5 ${wh.id === "ALL" ? "text-indigo-600" : "text-slate-400"}`} />
                    <span className={wh.id === "ALL" ? "font-bold text-indigo-900" : ""}>{wh.name}</span>
                  </div>
                  {activeWarehouse?.id === wh.id && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Live System Indicator */}
        <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#14532D] text-[11px] font-bold">
          <span className="w-2 h-2 rounded-full bg-[#15803D]"></span>
          <span>{t("online", "Online")}</span>
        </div>

        {/* Country & Language Switcher — always reachable on Mobile, Tablet & Desktop */}
        <button
          onClick={() => setLanguage(language === "pt" ? "en" : "pt")}
          className="flex items-center gap-1 px-2 sm:px-2.5 py-1.5 rounded-lg bg-white hover:bg-[#F3F2FE] border border-[#C4C5D7] font-mono text-[11px] font-semibold text-[#1A1B23] transition-colors cursor-pointer"
          title={`Active Language: ${language === "pt" ? "Português (AO)" : "English"}. Click to switch.`}
        >
          <span className="hidden sm:inline">{language === "pt" ? "🇦🇴" : "🇬🇧"}</span>
          <span>{language === "pt" ? "PT" : "EN"}</span>
        </button>

        {/* Notifications Popover Toggle (Alert-permitted roles only) */}
        {canSeeAlerts && (
          <div className="relative">
            <button
              onClick={() => setShowNotifications(!showNotifications)}
              className="relative w-9 h-9 rounded-lg flex items-center justify-center bg-white hover:bg-[#F3F2FE] text-[#434655] hover:text-[#1A1B23] border border-[#C4C5D7] transition-colors cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {notifications.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#BA1A1A]"></span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute top-full mt-1.5 right-0 w-72 sm:w-80 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-40 animate-slideDown">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
                  <span className="text-xs font-bold text-slate-900">{t("notifications", "Notifications")}</span>
                  <span className="text-[10px] bg-slate-100 text-slate-700 font-bold px-1.5 py-0.5 rounded-full">
                    {notifications.length}
                  </span>
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {notifications.length === 0 ? (
                    <div className="py-6 text-center text-[11px] text-slate-400">
                      {language === "pt"
                        ? "Sem alertas ativos de discrepâncias ou validades."
                        : "No active discrepancy or near-expiry alerts."}
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        className="p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100/80 transition-colors border border-slate-100"
                      >
                        <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                          <span>{n.title}</span>
                          <span className="text-[10px] font-normal text-slate-400">{n.time}</span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{n.desc}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Vertical divider */}
        <div className="hidden sm:block w-px h-6 bg-slate-200"></div>

        {/* User Profile Menu (Icon-only trigger; details appear on click) */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowUserMenu((prev) => !prev);
              setShowAppSwitcher(false);
              setShowWhMenu(false);
              setShowNotifications(false);
            }}
            aria-label={user?.full_name || "User Profile"}
            title={user?.full_name ? `${user.full_name} (${user?.role?.name || "User"})` : "User Profile"}
            className={`w-9 h-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer ${showUserMenu
              ? "bg-[#1D4ED8] text-white border-[#1D4ED8]"
              : "bg-[#0037B0] hover:bg-[#1D4ED8] text-white border-[#0037B0]"
              }`}
          >
            <UserIcon className="w-4 h-4" />
          </button>

          {showUserMenu && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setShowUserMenu(false)} />
              <div className="absolute top-full mt-1.5 right-0 w-64 bg-white rounded-2xl shadow-xl border border-slate-200 py-2 z-40 animate-slideDown">
                <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/60 rounded-t-2xl">
                  <div className="text-xs font-bold text-slate-900">{user?.full_name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{user?.email || user?.username}</div>
                  <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                    <Shield className="w-2.5 h-2.5 text-indigo-600" />
                    <span>{user?.role?.name}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1.5">
                    {t("scope", "Scope")}: <span className="font-semibold text-slate-700">{user?.warehouse?.name || t("nationalScope", "All Angola (HQ)")}</span>
                  </div>
                </div>

                <div className="p-2 space-y-1">
                  <button
                    onClick={() => {
                      setShowUserMenu(false);
                      setShowChangePasswordModal(true);
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-slate-700 hover:bg-slate-100 rounded-xl font-bold flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-indigo-600" />
                    <span>{t("login.changePasswordTitle", "Change Password")}</span>
                  </button>
                  <button
                    onClick={() => {
                      logout();
                      setShowUserMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 text-xs text-rose-600 hover:bg-rose-50 rounded-xl font-bold flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-rose-600" />
                    <span>{t("signOut", "Sign Out")}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Universal Activity & Audit Tracking Modal */}
      {showTrackerModal && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-6 sm:pt-20 p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs animate-fadeIn">
          <div className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[80vh]">
            {/* Modal Search Input Header */}
            <div className="p-4 border-b border-slate-100 flex items-center gap-3 bg-slate-50/50">
              <div className="w-6 h-6 rounded-md overflow-hidden shrink-0 flex items-center justify-center">
                <img src="/app-logo.png" alt="Amaldina" className="w-full h-full object-contain" />
              </div>
              <input
                autoFocus
                type="text"
                value={trackerQuery}
                onChange={(e) => setTrackerQuery(e.target.value)}
                placeholder={t("tracking.placeholder", "Enter Request ID (REQ-), Transfer (TR-), Container/BL, Count (CNT-), or SKU...")}
                className="w-full bg-transparent text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              {trackerQuery && (
                <button
                  onClick={() => setTrackerQuery("")}
                  className="p-1 hover:bg-slate-200 rounded-lg text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                onClick={() => setShowTrackerModal(false)}
                className="px-2 py-1 bg-slate-200/80 hover:bg-slate-300 rounded-lg text-[11px] font-bold text-slate-600"
              >
                ESC
              </button>
            </div>

            {/* Quick Sample Queries Pill Bar */}
            <div className="px-4 py-2 border-b border-slate-100 bg-white flex items-center gap-2 overflow-x-auto text-[11px]">
              <span className="text-slate-400 font-bold uppercase shrink-0">{t("tracking.try", "Try:")}</span>
              {["01/26", "CNT-2026-", "REQ-", "ALIS-ALAIZE", "ALIS-ALBENTEL"].map((sample) => (
                <button
                  key={sample}
                  onClick={() => setTrackerQuery(sample)}
                  className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200/80 font-mono text-[10px] text-slate-600 shrink-0 transition-colors"
                >
                  {sample}
                </button>
              ))}
            </div>

            {/* Results Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {searching ? (
                <div className="py-12 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                  <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
                  <span>{t("tracking.searching", "Searching across all activities, logs, and logistics records...")}</span>
                </div>
              ) : trackerResults.length > 0 ? (
                trackerResults.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-4 rounded-xl bg-slate-50 hover:bg-indigo-50/30 border border-slate-200/80 transition-all space-y-2 group"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="p-1.5 rounded-lg bg-white border border-slate-200/90 shadow-2xs">
                          {getCategoryIcon(item.match_type)}
                        </div>
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                          {item.category}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${item.status_color}`}>
                          {item.status}
                        </span>
                        <button
                          onClick={() => copyToClipboard(item.reference_id, `${idx}-ref`)}
                          title={language === "pt" ? "Copiar Identificador" : "Copy Identifier"}
                          className="px-2 py-0.5 rounded-md bg-white hover:bg-slate-100 border border-slate-200 text-slate-600 font-mono text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span>{item.reference_id}</span>
                          {copiedId === `${idx}-ref` ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-400" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-sm font-bold text-slate-900">{item.title}</h4>
                      <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{item.summary}</p>
                    </div>

                    <div className="pt-2 border-t border-slate-200/60 flex items-center justify-between text-[11px] text-slate-500">
                      <div>
                        <span className="font-semibold text-slate-700">{item.actor}</span> • {item.location} • {item.timestamp}
                      </div>
                      <button
                        onClick={() => handleNavigate(item.target_view)}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[10px] flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                      >
                        <span>{t("tracking.openDetails", "Open Details")}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))
              ) : trackerQuery.trim().length >= 2 ? (
                <div className="py-12 text-center text-xs text-slate-400 space-y-1">
                  <p className="font-bold text-slate-700">
                    {t("tracking.noResults", `No matching activities found for "${trackerQuery}"`, { query: trackerQuery })}
                  </p>
                  <p>{t("tracking.noResultsSub", "Try searching by Transfer Note / Arrival (01/26), Request ID (REQ-), or Medicine SKU.")}</p>
                </div>
              ) : (
                <div className="py-12 text-center text-xs text-slate-400 space-y-2">
                  <Activity className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="font-bold text-slate-700">{t("tracking.modalTitle", "Unified Activity & Audit Identification Tracker")}</p>
                  <p className="max-w-md mx-auto text-slate-500">
                    {t("tracking.modalDesc", "Type any reference number, request correlation ID, transfer waybill, sea container BL, or pharmaceutical SKU to inspect its full lifecycle trail.")}
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-3 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
              <span>{t("tracking.modalFooter", "PostgreSQL Audit Trail Grounded")}</span>
              <div className="flex items-center gap-3">
                <span>{language === "pt" ? "Pressione" : "Press"} <kbd className="font-mono bg-white px-1.5 py-0.5 border border-slate-200 rounded text-[10px]">ESC</kbd> {language === "pt" ? "para sair" : "to exit"}</span>
              </div>
            </div>
          </div>
        </div>
      )}
      <ChangePasswordModal
        isOpen={showChangePasswordModal}
        forced={false}
        onClose={() => setShowChangePasswordModal(false)}
      />
    </header>
  );
}
