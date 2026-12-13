import React, { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { Search, X, ChevronDown, Check } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

/**
 * Searchable Product Combobox with Portal Dropdown.
 * Users can type to filter active products by Name, SKU, Category, Type, or Packaging.
 * Renders via document.body portal so dropdowns are never clipped by table scroll containers.
 */
export default function ProductSearchSelect({
  products = [],
  value,
  onChange,
  placeholder,
  disabled = false,
  fallbackLabel = "",
}) {
  const { t } = useLanguage();
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const dropdownRef = useRef(null);

  const selectedProduct = useMemo(
    () => products.find((p) => String(p.id) === String(value)) || null,
    [products, value]
  );

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [coords, setCoords] = useState({ top: 0, bottom: null, left: 0, width: 320, openUpwards: false });

  // Sync display query when external value changes and dropdown is closed
  useEffect(() => {
    if (!isOpen) {
      setQuery(selectedProduct ? `${selectedProduct.name} (${selectedProduct.sku})` : (value ? fallbackLabel : ""));
    }
  }, [selectedProduct, isOpen, value, fallbackLabel]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // If query exactly matches currently selected display text, show all options so user can switch easily
    const selectedDisplay = selectedProduct ? `${selectedProduct.name} (${selectedProduct.sku})`.toLowerCase() : "";
    if (!q || q === selectedDisplay) {
      return products;
    }
    return products.filter((p) => {
      const name = (p.name || "").toLowerCase();
      const sku = (p.sku || "").toLowerCase();
      const cat = (p.category || "").toLowerCase();
      const pType = (p.product_type || "").toLowerCase();
      const pkg = (p.product_packaging || "").toLowerCase();
      return (
        name.includes(q) ||
        sku.includes(q) ||
        cat.includes(q) ||
        pType.includes(q) ||
        pkg.includes(q)
      );
    });
  }, [products, query, selectedProduct]);

  function updatePosition() {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const estHeight = Math.min(288, filtered.length === 0 ? 64 : filtered.length * 56 + 12);
    const openUpwards = spaceBelow < estHeight && rect.top > estHeight;
    const desiredWidth = Math.min(
      window.innerWidth - 24,
      Math.max(rect.width, 440)
    );
    const clampedLeft = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - desiredWidth - 12)
    );

    setCoords({
      top: openUpwards ? null : rect.bottom + 4,
      bottom: openUpwards ? window.innerHeight - rect.top + 4 : null,
      left: clampedLeft,
      width: desiredWidth,
      openUpwards,
    });
  }

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();

    const handleScrollOrResize = (e) => {
      if (dropdownRef.current && dropdownRef.current.contains(e.target)) return;
      updatePosition();
    };
    const handleClickOutside = (e) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target) &&
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target)
      ) {
        setIsOpen(false);
      }
    };

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen, filtered.length]);

  function handleSelect(prod) {
    setIsOpen(false);
    setQuery(`${prod.name} (${prod.sku})`);
    onChange && onChange(prod);
  }

  function handleClear(e) {
    e.stopPropagation();
    setQuery("");
    onChange && onChange(null);
    setIsOpen(true);
    setHighlightIdx(0);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function handleKeyDown(e) {
    if (!isOpen) {
      if (e.key === "ArrowDown" || e.key === "Enter") {
        e.preventDefault();
        setIsOpen(true);
        setHighlightIdx(0);
      }
      return;
    }

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.min(prev + 1, Math.max(0, filtered.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[highlightIdx]) {
        handleSelect(filtered[highlightIdx]);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  }

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          disabled={disabled}
          value={query}
          title={selectedProduct ? selectedProduct.name : query}
          placeholder={
            placeholder ||
            t("shipments.searchProductPlaceholder", "Type product name or SKU...")
          }
          onFocus={() => {
            if (disabled) return;
            setIsOpen(true);
            setHighlightIdx(0);
            if (selectedProduct && query === `${selectedProduct.name} (${selectedProduct.sku})`) {
              // Keep text visible or select all for fast replacement
              inputRef.current?.select();
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsOpen(true);
            setHighlightIdx(0);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full pl-8 pr-11 py-2 border rounded-lg text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 ${
            disabled
              ? "bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed"
              : "bg-white text-slate-900 border-slate-200 hover:border-slate-300"
          }`}
        />
        <div className="absolute right-2 flex items-center gap-1">
          {selectedProduct && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              title={t("common.clear", "Clear selection")}
              className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              if (disabled) return;
              setIsOpen((prev) => !prev);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
            className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} />
          </button>
        </div>
      </div>
      {selectedProduct && !isOpen && selectedProduct.name.length > 38 && (
        <p className="text-[10px] font-semibold text-indigo-700 leading-tight mt-1 break-words px-0.5">
          {selectedProduct.name}
        </p>
      )}

      {isOpen &&
        !disabled &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: "fixed",
              ...(coords.openUpwards ? { bottom: `${coords.bottom}px` } : { top: `${coords.top}px` }),
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              zIndex: 9999,
            }}
            className="bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden animate-fadeIn"
          >
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 p-1">
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  {t("products.noMedicines", "No matching products found.")}
                </div>
              ) : (
                filtered.map((p, idx) => {
                  const isSelected = selectedProduct?.id === p.id;
                  const isHighlighted = idx === highlightIdx;
                  const isPromo = (p.product_type || "Medicines") === "Promotional Articles";

                  return (
                    <button
                      key={p.id}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => handleSelect(p)}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? "bg-indigo-50 text-indigo-900"
                          : isHighlighted
                          ? "bg-slate-100 text-slate-900"
                          : "hover:bg-slate-50 text-slate-700"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="font-bold text-slate-900 break-words leading-snug">{p.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-bold border shrink-0 mt-0.5 ${
                              isPromo
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : "bg-indigo-50 text-indigo-700 border-indigo-200"
                            }`}
                          >
                            {isPromo
                              ? t("products.promoArticles", "Promo")
                              : t("products.medicines", "Medicine")}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5 break-words">
                          {p.sku}
                          {p.product_packaging ? ` • ${p.product_packaging}` : ""}
                          {` • ${p.units_per_carton || 1} ${t("common.units", "units")}/ctn`}
                        </div>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600 shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
