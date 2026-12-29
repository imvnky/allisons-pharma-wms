import React, { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import ResponsiveDetailSheet from "./ResponsiveDetailSheet";
import { useLanguage } from "../context/LanguageContext";

/**
 * Compact mobile Filters trigger button + slide-up filter bottom sheet.
 * Keeps secondary filters out of bloated multi-row mobile toolbars while preserving
 * full desktop inline controls cleanly via `hidden md:flex`.
 */
export default function MobileFilterSheet({
  activeCount = 0,
  title = "",
  onReset = null,
  children,
  triggerClassName = "",
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer shrink-0 ${triggerClassName}`}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
        <span>{t("common.filters", "Filters")}</span>
        {activeCount > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-indigo-600 text-white text-[10px] font-black leading-tight">
            {activeCount}
          </span>
        )}
      </button>

      <ResponsiveDetailSheet
        isOpen={open}
        onClose={() => setOpen(false)}
        title={title || t("common.filters", "Filters")}
        footer={
          <div className="flex items-center gap-2 w-full">
            {onReset && (
              <button
                type="button"
                onClick={() => {
                  onReset();
                  setOpen(false);
                }}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {t("common.resetFilters", "Reset")}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              {t("common.applyFilters", "Apply")}
            </button>
          </div>
        }
      >
        {children}
      </ResponsiveDetailSheet>
    </>
  );
}
