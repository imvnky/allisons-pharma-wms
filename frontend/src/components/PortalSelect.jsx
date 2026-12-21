import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Check, Search, X } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

/**
 * PortalSelect replaces native browser <select> with an in-app React Portal menu.
 * - >= 640px (Tablet/Desktop): Viewport-clamped fixed portal popover (auto flips up/down).
 * - < 640px (Mobile): Touch-friendly in-app portal sheet with 44px rows and optional search.
 */
export default function PortalSelect({
  value,
  onChange,
  options = [],
  placeholder = "",
  disabled = false,
  required = false,
  searchable = "auto",
  title = "",
  className = "",
  chevronClassName = "w-3.5 h-3.5 text-slate-400 shrink-0",
  menuMinWidth = 180,
  align = "left",
  ariaLabel,
}) {
  const { t } = useLanguage();
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [isMobile, setIsMobile] = useState(false);
  const [coords, setCoords] = useState({
    top: 0,
    bottom: null,
    left: 0,
    width: 220,
    openUpwards: false,
  });

  const normalizedOptions = useMemo(
    () =>
      (options || []).map((opt) =>
        typeof opt === "object" && opt !== null
          ? opt
          : { value: opt, label: String(opt ?? "") }
      ),
    [options]
  );

  const selectedOption = useMemo(
    () => normalizedOptions.find((o) => String(o.value ?? "") === String(value ?? "")) || null,
    [normalizedOptions, value]
  );

  const showSearch =
    searchable === true || (searchable === "auto" && normalizedOptions.length > 7);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter(
      (o) =>
        (o.label || "").toLowerCase().includes(q) ||
        (o.sublabel || "").toLowerCase().includes(q)
    );
  }, [normalizedOptions, query]);

  function computePlacement() {
    const mobile = typeof window !== "undefined" && window.innerWidth < 640;
    setIsMobile(mobile);
    if (mobile || !triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estHeight = Math.min(280, Math.max(88, filteredOptions.length * 38 + (showSearch ? 52 : 12)));
    const openUpwards = spaceBelow < estHeight && rect.top > estHeight;
    const desiredWidth = Math.min(
      window.innerWidth - 24,
      Math.max(rect.width, menuMinWidth)
    );
    const rawLeft = align === "right" ? rect.right - desiredWidth : rect.left;
    const clampedLeft = Math.max(12, Math.min(rawLeft, window.innerWidth - desiredWidth - 12));

    setCoords({
      top: openUpwards ? null : rect.bottom + 4,
      bottom: openUpwards ? window.innerHeight - rect.top + 4 : null,
      left: clampedLeft,
      width: desiredWidth,
      openUpwards,
    });
  }

  useEffect(() => {
    if (!isOpen) {
      setQuery("");
      return;
    }
    const selIdx = normalizedOptions.findIndex(
      (o) => String(o.value ?? "") === String(value ?? "")
    );
    setHighlightIdx(selIdx >= 0 ? selIdx : 0);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    computePlacement();

    const onScrollOrResize = (e) => {
      if (menuRef.current && e?.target && menuRef.current.contains(e.target)) return;
      computePlacement();
    };
    const onMouseDown = (e) => {
      if (
        triggerRef.current &&
        !triggerRef.current.contains(e.target) &&
        menuRef.current &&
        !menuRef.current.contains(e.target)
      ) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
      }
    };

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [isOpen, filteredOptions.length, showSearch]);

  function handleSelect(opt) {
    if (opt?.disabled) return;
    setIsOpen(false);
    onChange?.(opt.value);
  }

  function handleTriggerKeyDown(e) {
    if (disabled) return;
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setIsOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.min(prev + 1, Math.max(0, filteredOptions.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredOptions[highlightIdx]) {
        handleSelect(filteredOptions[highlightIdx]);
      }
    } else if (e.key === "Tab") {
      setIsOpen(false);
    }
  }

  const displayLabel = selectedOption
    ? selectedOption.label
    : placeholder || t("common.selectOption", "Select an option");

  const missingRequired = required && (value === "" || value === null || value === undefined);

  const listMarkup = (
    <div className={isMobile ? "max-h-[55dvh] overflow-y-auto divide-y divide-slate-100 p-1.5" : "max-h-60 overflow-y-auto divide-y divide-slate-100 p-1"}>
      {filteredOptions.length === 0 ? (
        <div className="px-3 py-5 text-center text-xs text-slate-400">
          {t("common.noResults", "No matching options")}
        </div>
      ) : (
        filteredOptions.map((opt, idx) => {
          const isSelected = String(opt.value ?? "") === String(value ?? "");
          const isHighlighted = !isMobile && idx === highlightIdx;
          return (
            <button
              key={`${String(opt.value)}-${idx}`}
              type="button"
              disabled={opt.disabled}
              onMouseEnter={() => !isMobile && setHighlightIdx(idx)}
              onClick={(e) => {
                e.stopPropagation();
                handleSelect(opt);
              }}
              className={`w-full text-left px-3 py-2.5 sm:py-2 rounded-xl flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isSelected
                  ? "bg-indigo-50 text-indigo-800 font-bold"
                  : isHighlighted
                  ? "bg-slate-100 text-slate-900 font-semibold"
                  : "text-slate-700 hover:bg-slate-50 font-medium"
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate">{opt.label}</div>
                {opt.sublabel && (
                  <div className="text-[10px] text-slate-400 truncate mt-0.5">{opt.sublabel}</div>
                )}
              </div>
              {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
            </button>
          );
        })
      )}
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-label={ariaLabel || title || displayLabel}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setIsOpen((prev) => !prev);
        }}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex items-center justify-between gap-1.5 min-w-0 overflow-hidden text-left transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer ${
          missingRequired ? "border-amber-300" : ""
        } ${className}`}
      >
        <span className={`min-w-0 truncate ${selectedOption ? "" : "text-slate-400"}`}>
          {displayLabel}
        </span>
        <ChevronDown
          className={`${chevronClassName} transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      {isOpen &&
        !disabled &&
        typeof document !== "undefined" &&
        createPortal(
          isMobile ? (
            <div
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
              }}
              className="fixed inset-0 z-[10005] bg-slate-900/45 backdrop-blur-xs flex items-end justify-center p-3 animate-fadeIn"
            >
              <div
                ref={menuRef}
                onClick={(e) => e.stopPropagation()}
                role="listbox"
                className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden animate-slideDown"
              >
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/80">
                  <span className="text-xs font-black text-slate-900 truncate">
                    {title || ariaLabel || t("common.selectOption", "Select an option")}
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 cursor-pointer"
                    aria-label={t("common.close", "Close")}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {showSearch && (
                  <div className="p-2.5 border-b border-slate-100 bg-white">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t("common.search", "Search")}
                        className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                )}
                {listMarkup}
              </div>
            </div>
          ) : (
            <div
              ref={menuRef}
              role="listbox"
              onClick={(e) => e.stopPropagation()}
              style={{
                position: "fixed",
                ...(coords.openUpwards
                  ? { bottom: `${coords.bottom}px` }
                  : { top: `${coords.top}px` }),
                left: `${coords.left}px`,
                width: `${coords.width}px`,
                zIndex: 10005,
              }}
              className="bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden animate-fadeIn"
            >
              {showSearch && (
                <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      autoFocus
                      value={query}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setHighlightIdx(0);
                      }}
                      placeholder={t("common.search", "Search")}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
              )}
              {listMarkup}
            </div>
          ),
          document.body
        )}
    </>
  );
}
