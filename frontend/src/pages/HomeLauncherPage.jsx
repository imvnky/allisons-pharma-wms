import React, { useState, useMemo } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { getVisibleNavSections } from "../config/navigationConfig";
import { Search, ArrowRight, LayoutGrid, MapPin, ShieldCheck, X, SearchX } from "lucide-react";

const TONE_CLASSES = {
  indigo: {
    iconBg: "bg-[#F3F2FE] text-[#0037B0] border-[#C4C5D7]/60 group-hover:bg-[#0037B0] group-hover:text-white group-hover:border-[#0037B0]",
    accent: "bg-[#0037B0]",
  },
  amber: {
    iconBg: "bg-[#FEF3C7] text-[#78350F] border-[#FDE68A] group-hover:bg-[#0037B0] group-hover:text-white group-hover:border-[#0037B0]",
    accent: "bg-[#4D5B94]",
  },
  slate: {
    iconBg: "bg-[#F3F2FE] text-[#0037B0] border-[#C4C5D7]/60 group-hover:bg-[#0037B0] group-hover:text-white group-hover:border-[#0037B0]",
    accent: "bg-[#747686]",
  },
};

function getToneForItem(item, secId) {
  if (item.id === "alerts") return TONE_CLASSES.amber;
  if (secId === "system") return TONE_CLASSES.slate;
  return TONE_CLASSES.indigo;
}

function getSectionGridClass(count) {
  if (count === 5) return "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5";
  if (count === 4) return "grid-cols-1 md:grid-cols-2 xl:grid-cols-4";
  if (count === 3) return "grid-cols-1 md:grid-cols-3";
  if (count === 2) return "grid-cols-1 md:grid-cols-2";
  if (count === 1) return "grid-cols-1 md:grid-cols-2 lg:grid-cols-3";
  return "grid-cols-1 md:grid-cols-2 lg:grid-cols-3";
}

export default function HomeLauncherPage({ setCurrentView }) {
  const { user, activeWarehouse } = useAuth();
  const { t, language } = useLanguage();
  const [moduleQuery, setModuleQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("all");
  const isPt = language === "pt";

  const allSections = useMemo(() => getVisibleNavSections(user, t), [user, t]);
  const totalAllModules = useMemo(
    () => allSections.reduce((sum, sec) => sum + sec.items.length, 0),
    [allSections]
  );

  const sections = useMemo(() => {
    const q = moduleQuery.trim().toLowerCase();
    return allSections
      .filter((sec) => activeCategory === "all" || sec.id === activeCategory)
      .map((sec) => ({
        ...sec,
        items: q
          ? sec.items.filter(
              (it) =>
                it.label.toLowerCase().includes(q) ||
                (it.description || "").toLowerCase().includes(q)
            )
          : sec.items,
      }))
      .filter((sec) => sec.items.length > 0);
  }, [allSections, activeCategory, moduleQuery]);

  const totalVisibleModules = sections.reduce((sum, s) => sum + s.items.length, 0);

  const whLabel =
    activeWarehouse?.id === "ALL" || activeWarehouse?.code === "ALL"
      ? t("allWarehousesConsolidated", "All Warehouses (Consolidated)")
      : activeWarehouse?.name || user?.warehouse?.name || "All Warehouses";

  return (
    <div className="flex-1 min-h-0 overflow-y-auto w-full bg-[#FAF8FF]">
      {/* Executive Dark Command Banner */}
      <section className="bg-[#0F172A] text-[#F8FAFC] border-b border-[#334155]">
        <div className="w-full px-4 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col gap-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            {/* Left Identity & Scope */}
            <div className="flex items-start gap-3.5 sm:gap-4">
              <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-lg bg-[#1E293B] border border-[#334155] flex items-center justify-center text-[#B7C4FF] shrink-0">
                <LayoutGrid className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
                    {isPt
                      ? `Bem-vindo, ${user?.full_name || "Utilizador"}`
                      : `Welcome back, ${user?.full_name || "User"}`}
                  </h1>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#1E293B] border border-[#334155] text-[11px] font-bold text-[#B7C4FF] uppercase tracking-wide">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{user?.role?.name || user?.role?.code}</span>
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-[13px] text-[#C4C5D7]">
                  <span>
                    Amaldina • Alisons IMS —{" "}
                    <span className="font-bold text-white tabular-nums">{totalAllModules}</span>{" "}
                    {isPt ? "módulos disponíveis no seu espaço de trabalho." : "modules available in your workspace."}
                  </span>
                  <span className="hidden sm:inline text-[#475569]">•</span>
                  <span className="inline-flex items-center gap-1 text-[#C4C5D7]">
                    <MapPin className="w-3.5 h-3.5 text-[#B7C4FF]" />
                    <span>{whLabel}</span>
                  </span>
                </div>
              </div>
            </div>

            {/* Right Module Filter */}
            <div className="relative w-full lg:w-96 shrink-0">
              <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={moduleQuery}
                onChange={(e) => setModuleQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && sections.length === 1 && sections[0].items.length === 1) {
                    setCurrentView(sections[0].items[0].id);
                  }
                }}
                placeholder={
                  isPt
                    ? "Filtrar módulos (ex: Relatórios, Stock, Email)..."
                    : "Filter modules (e.g. Reports, Stock, Email)..."
                }
                className="w-full pl-9 pr-9 py-2 rounded-lg bg-[#1E293B] border border-[#334155] text-white text-xs sm:text-[13px] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#B7C4FF] focus:ring-1 focus:ring-[#B7C4FF] transition-colors"
              />
              {moduleQuery && (
                <button
                  type="button"
                  onClick={() => setModuleQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[#94A3B8] hover:text-white cursor-pointer"
                  aria-label="Clear filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Category Quick-Filter Bar */}
          <nav
            aria-label="Module categories"
            className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#334155]/70"
          >
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveCategory("all")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeCategory === "all"
                    ? "bg-[#0037B0] text-white"
                    : "bg-[#1E293B] border border-[#334155] text-[#C4C5D7] hover:text-white"
                }`}
              >
                <span>{isPt ? "Todos os Módulos" : "All Modules"}</span>
                <span className="ml-1.5 font-mono text-[11px] opacity-90 tabular-nums">{totalAllModules}</span>
              </button>

              {allSections.map((sec) => {
                const isSelected = activeCategory === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => setActiveCategory(sec.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#0037B0] text-white"
                        : "bg-[#1E293B] border border-[#334155] text-[#C4C5D7] hover:text-white"
                    }`}
                  >
                    <span>{sec.title}</span>
                    <span className="ml-1.5 font-mono text-[11px] opacity-80 tabular-nums">{sec.items.length}</span>
                  </button>
                );
              })}
            </div>

            <div className="font-mono text-xs text-[#C4C5D7] tabular-nums">
              {isPt
                ? `A mostrar ${totalVisibleModules} de ${totalAllModules} módulos`
                : `Showing ${totalVisibleModules} of ${totalAllModules} modules`}
            </div>
          </nav>
        </div>
      </section>

      {/* Main Module Directory (Full-Width, Zero Boxed Margins) */}
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-7 space-y-8">
        {sections.length === 0 ? (
          <div className="p-12 rounded-lg bg-white border border-[#C4C5D7] flex flex-col items-center justify-center text-center gap-3">
            <SearchX className="w-8 h-8 text-[#747686]" />
            <div>
              <h2 className="text-base font-bold text-[#1A1B23]">
                {isPt ? "Nenhum módulo encontrado" : "No matching modules"}
              </h2>
              <p className="text-xs text-[#434655] mt-0.5">
                {isPt
                  ? "Nenhum módulo corresponde ao filtro atual."
                  : "No workspace modules match your current filter criteria."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setModuleQuery("");
                setActiveCategory("all");
              }}
              className="px-4 py-2 rounded-lg bg-[#0037B0] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              {isPt ? "Limpar Filtros" : "Reset Filters"}
            </button>
          </div>
        ) : (
          sections.map((section) => {
            const secAccent =
              section.id === "operations"
                ? "bg-[#0037B0]"
                : section.id === "reports"
                ? "bg-[#4D5B94]"
                : "bg-[#747686]";
            const gridClass = getSectionGridClass(section.items.length);

            return (
              <section key={section.id} className="space-y-4">
                <div className="flex items-center justify-between gap-3 pb-2 border-b border-[#C4C5D7]">
                  <div className="flex items-center gap-2.5">
                    <span className={`w-1 h-4 rounded-full ${secAccent}`} />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-[#1A1B23]">
                      {section.title}
                    </h2>
                  </div>
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded bg-[#EDEDF9] text-[#434655] font-mono text-[11px] font-medium tabular-nums">
                    {section.items.length} {section.items.length === 1 ? "module" : "modules"}
                  </span>
                </div>

                <div className={`grid ${gridClass} gap-4 items-stretch`}>
                  {section.items.map((item) => {
                    const Icon = item.icon;
                    const tone = getToneForItem(item, section.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setCurrentView(item.id)}
                        className="group h-full p-4 sm:p-5 rounded-lg bg-white border border-[#C4C5D7] hover:border-[#0037B0] hover:bg-[#F3F2FE]/45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0037B0] transition-colors duration-150 text-left flex flex-col justify-between gap-5 cursor-pointer shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div
                            className={`w-10 h-10 rounded-lg border flex items-center justify-center transition-colors duration-150 shrink-0 ${tone.iconBg}`}
                          >
                            <Icon className="w-5 h-5" />
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#434655] group-hover:text-[#0037B0] transition-colors">
                            <span>{isPt ? "Abrir" : "Open"}</span>
                            <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                          </span>
                        </div>

                        <div className="space-y-1">
                          <h3 className="text-[15px] font-bold text-[#1A1B23] group-hover:text-[#0037B0] transition-colors leading-snug">
                            {item.label}
                          </h3>
                          <p className="text-[13px] text-[#434655] leading-relaxed">
                            {item.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}
