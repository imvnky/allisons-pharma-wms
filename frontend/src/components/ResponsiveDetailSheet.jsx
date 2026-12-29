import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

/**
 * 60fps progressive-disclosure sheet:
 * - Mobile (< 768px): slide-up bottom sheet anchored in thumb zone with drag indicator & pb-safe footer
 * - Tablet / Desktop (>= 768px): centered clean modal dialog
 */
export default function ResponsiveDetailSheet({
  isOpen,
  onClose,
  title,
  subtitle = "",
  badge = null,
  onPrev = null,
  onNext = null,
  positionLabel = "",
  footer = null,
  maxWidthClass = "md:max-w-lg",
  zIndexClass = "z-[10002]",
  children,
}) {
  const { t } = useLanguage();

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={() => onClose?.()}
      role="dialog"
      aria-modal="true"
      className={`fixed inset-0 ${zIndexClass} bg-slate-900/50 flex items-end md:items-center justify-center md:p-4 animate-fadeIn`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full ${maxWidthClass} bg-white rounded-t-3xl md:rounded-2xl border-t md:border border-slate-200 shadow-2xl flex flex-col max-h-[90dvh] md:max-h-[88vh] overflow-hidden animate-sheetSlideUp md:animate-modalScaleIn`}
      >
        {/* Mobile grab indicator */}
        <div className="pt-2.5 pb-1 flex justify-center md:hidden shrink-0">
          <div className="w-10 h-1 rounded-full bg-slate-300" />
        </div>

        {/* Sticky Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-100 flex items-start justify-between gap-2 bg-white shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-black text-slate-900 leading-snug break-words">
                {title}
              </h3>
              {badge}
            </div>
            {subtitle && (
              <p className="text-xs text-slate-500 font-mono truncate mt-0.5">{subtitle}</p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {(onPrev || onNext) && (
              <div className="flex items-center gap-0.5 mr-1 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={onPrev || undefined}
                  disabled={!onPrev}
                  aria-label={t("common.previous", "Previous")}
                  className="p-1.5 rounded-md text-slate-600 hover:bg-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                {positionLabel && (
                  <span className="text-[11px] font-mono font-bold text-slate-600 px-1">
                    {positionLabel}
                  </span>
                )}
                <button
                  type="button"
                  onClick={onNext || undefined}
                  disabled={!onNext}
                  aria-label={t("common.next", "Next")}
                  className="p-1.5 rounded-md text-slate-600 hover:bg-white disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => onClose?.()}
              aria-label={t("common.close", "Close")}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="p-4 sm:p-5 overflow-y-auto overscroll-contain space-y-3.5 flex-1 min-h-0">
          {children}
        </div>

        {/* Sticky Footer */}
        <div className="px-4 sm:px-5 pt-3 pb-safe md:pb-3 border-t border-slate-100 bg-slate-50/90 shrink-0">
          {footer || (
            <button
              type="button"
              onClick={() => onClose?.()}
              className="w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              {t("common.close", "Close")}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
