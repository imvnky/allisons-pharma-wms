import React, { useState, useEffect } from "react";
import { apiRequest } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import ProductFormModal, { MAIN_PRODUCT_CATEGORIES } from "../components/ProductFormModal";
import BulkAliasUploadModal from "../components/BulkAliasUploadModal";
import PortalSelect from "../components/PortalSelect";
import ResponsiveDetailSheet from "../components/ResponsiveDetailSheet";
import { exportToXlsx, XLSX_STYLE } from "../utils/exportUtils";
import {
  Boxes,
  Plus,
  Search,
  Edit2,
  Ban,
  RotateCcw,
  Filter,
  RefreshCw,
  Link2,
  ChevronRight,
  X,
  FileSpreadsheet,
  Upload
} from "lucide-react";

export default function ProductsPage() {
  const { user } = useAuth();
  const canManageProducts = ["SUPER_ADMIN", "HQ_ADMIN"].includes(user?.role?.code);
  const { language, t, formatCurrency } = useLanguage();
  const { toast, showConfirm } = useDialog();
  const isPt = language === "pt";
  const [products, setProducts] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);

  // Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [viewAliasesProduct, setViewAliasesProduct] = useState(null);
  const [showBulkAliasModal, setShowBulkAliasModal] = useState(false);
  const [selectedProdDetail, setSelectedProdDetail] = useState(null);

  useEffect(() => {
    loadProducts();
  }, []);

  async function loadProducts() {
    setLoading(true);
    try {
      const data = await apiRequest("/products?include_inactive=true");
      setProducts(data || []);
    } catch (err) {
      console.error("Failed to load products:", err);
    } finally {
      setLoading(false);
    }
  }

  function openAddModal() {
    setEditingProduct(null);
    setShowAddModal(true);
  }

  function openEditModal(prod) {
    setEditingProduct(prod);
    setShowAddModal(true);
  }

  function formatAliasesForCell(aliases, matcher) {
    return (aliases || [])
      .filter(matcher)
      .map((a) => (a.external_code ? `${a.external_code} | ${a.external_name}` : a.external_name))
      .filter(Boolean)
      .join("; ");
  }

  function handleDownloadAliasTemplate() {
    if (!products || products.length === 0) return;
    const S = XLSX_STYLE;
    const headers = isPt
      ? ["SKU", "Nome do Produto", "Todos os Armazéns", "Lobito", "Mulemba", "Palanca"]
      : ["SKU", "Product Name", "All warehouses", "Lobito", "Mulemba", "Palanca"];
    const sorted = [...products].sort((a, b) =>
      (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" })
    );

    const richRows = [
      {
        height: 22,
        cells: [
          { v: isPt ? "Modelo de Aliases" : "Product Aliases Template", s: S.BANNER_CENTER_BOLD },
          {
            v: isPt
              ? "Separe múltiplos aliases com ';' ou quebra de linha • Não altere o SKU • Deixe em branco para manter existentes"
              : "Separate multiple aliases with ';' or newline • Do not change SKU • Leave blank to keep existing",
            s: S.BANNER_INFO
          },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO },
          { v: "", s: S.BANNER_INFO },
        ]
      },
      {
        height: 24,
        cells: headers.map((h) => ({ v: h, s: S.SLATE_HEADER }))
      },
      ...sorted.map((p) => {
        const als = p.aliases || [];
        return {
          height: 20,
          cells: [
            { v: p.sku || "", s: S.CELL_CENTER },
            { v: p.name || "", s: S.CELL_LEFT },
            { v: formatAliasesForCell(als, (a) => !a.warehouse_id), s: S.CELL_LEFT },
            { v: formatAliasesForCell(als, (a) => (a.warehouse_name || "").toUpperCase().includes("LOBITO")), s: S.CELL_LEFT },
            { v: formatAliasesForCell(als, (a) => (a.warehouse_name || "").toUpperCase().includes("MULEMBA")), s: S.CELL_LEFT },
            { v: formatAliasesForCell(als, (a) => (a.warehouse_name || "").toUpperCase().includes("PALANCA")), s: S.CELL_LEFT },
          ]
        };
      })
    ];

    const filename = isPt ? "Modelo_Aliases_Produtos.xlsx" : "Product_Aliases_Template.xlsx";
    exportToXlsx(filename, [
      {
        name: "Product Aliases",
        colWidths: [20, 36, 30, 30, 30, 30],
        richRows
      }
    ]);
  }

  async function handleToggleStatus(prod) {
    const confirmKey = prod.is_active
      ? t(
          "products.confirmDiscontinue",
          `Are you sure you want to discontinue '${prod.name}'?\n\nDiscontinued products are not deleted, but will be disabled for selection across all warehouse operations.`,
          { name: prod.name }
        )
      : t(
          "products.confirmEnable",
          `Are you sure you want to enable '${prod.name}'?\n\nEnabling this product will make it selectable again across all warehouse operations.`,
          { name: prod.name }
        );
    const ok = await showConfirm({
      title: prod.is_active
        ? t("products.discontinueTitle", "Discontinue Product")
        : t("products.enableTitle", "Re-enable Product"),
      message: confirmKey,
      tone: prod.is_active ? "danger" : "success",
      confirmLabel: prod.is_active
        ? t("products.discontinueBtn", "Discontinue")
        : t("products.enableBtn", "Enable"),
    });
    if (!ok) return;

    try {
      await apiRequest(`/products/${prod.id}/status?is_active=${!prod.is_active}`, "PATCH");
      toast.success(
        prod.is_active
          ? t("products.discontinuedSuccess", `'{name}' discontinued.`, { name: prod.name })
          : t("products.enabledSuccess", `'{name}' re-enabled.`, { name: prod.name })
      );
      loadProducts();
    } catch (err) {
      toast.error(`${t("products.statusChangeError", "Error changing status:")} ${err.message}`);
    }
  }

  // Filter products by Main Category (All, Medicines, Promotional Articles) and search term
  const filteredProducts = products.filter((p) => {
    const pType = p.product_type || "Medicines";
    const matchesCat = selectedCategory === "All" || pType === selectedCategory;
    const term = searchTerm.toLowerCase();
    const aliasMatches = (p.aliases || []).some(
      (a) =>
        (a.external_name || "").toLowerCase().includes(term) ||
        (a.external_code || "").toLowerCase().includes(term)
    );
    const matchesSearch =
      !term ||
      (p.name || "").toLowerCase().includes(term) ||
      (p.sku || "").toLowerCase().includes(term) ||
      (p.category || "").toLowerCase().includes(term) ||
      (p.product_packaging || "").toLowerCase().includes(term) ||
      pType.toLowerCase().includes(term) ||
      aliasMatches;
    return matchesCat && matchesSearch;
  });

  return (
    <div className="p-6 lg:p-8 flex flex-col gap-5 max-w-[1600px] mx-auto w-full lg:h-full lg:min-h-0 lg:overflow-hidden font-sans">
      {/* Top Header */}
      <div className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Boxes className="w-5 h-5 text-indigo-600" />
              <span>{t("products.masterCatalogTitle", "Product Master Catalog")}</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
              {t("products.masterCatalogBadge", "Medicines & Promotional Articles")}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(
              "products.masterCatalogSubtitle",
              "Central repository of Medicines and Promotional Articles, packaging ratios, and availability status."
            )}
          </p>
        </div>

        {canManageProducts && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadAliasTemplate}
              disabled={loading || products.length === 0}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>{t("products.downloadAliasExcelBtn", "Download Alias Excel")}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowBulkAliasModal(true)}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{t("products.uploadAliasExcelBtn", "Upload Alias Excel")}</span>
            </button>
            <button
              onClick={openAddModal}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{t("products.addProductBtn", "Add Product")}</span>
            </button>
          </div>
        )}
      </div>

      {/* Filter and Search Bar */}
      <div className="shrink-0 bento-card p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder={t(
              "products.searchMasterPlaceholder",
              "Search by product code, name, packaging, or therapeutic class..."
            )}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50/70 focus:bg-white text-xs font-medium"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-xs font-bold text-slate-500 flex items-center gap-1 shrink-0">
            <Filter className="w-3.5 h-3.5" />
            <span>{t("products.categoryLabel", "Category:")}</span>
          </span>
          <PortalSelect
            value={selectedCategory}
            onChange={(val) => setSelectedCategory(val)}
            searchable={false}
            menuMinWidth={210}
            align="right"
            title={t("products.categoryLabel", "Category")}
            options={[
              { value: "All", label: `${t("products.allCategories", "All Categories")} (${products.length})` },
              ...MAIN_PRODUCT_CATEGORIES.map((c) => {
                const label =
                  c === "Promotional Articles"
                    ? t("products.promoArticlesFull", "Promotional Articles")
                    : t("products.medicinesFull", "Medicines");
                return {
                  value: c,
                  label: `${label} (${products.filter((p) => (p.product_type || "Medicines") === c).length})`,
                };
              }),
            ]}
            className="flex-1 sm:flex-none px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold text-slate-800"
          />
        </div>
      </div>

      {/* Mobile & Portrait Tablet Catalog Cards (< 1024px) */}
      <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {loading ? (
          <div className="col-span-full bento-card p-6 text-center text-xs text-slate-400">
            {t("common.loading", "Loading product catalog...")}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="col-span-full bento-card p-6 text-center text-xs text-slate-400">
            {t("products.noMedicines", "No products found matching your criteria.")}
          </div>
        ) : (
          filteredProducts.map((p) => {
            const pType = p.product_type || "Medicines";
            const isPromo = pType === "Promotional Articles";
            return (
              <div
                key={`mob-prod-${p.id}`}
                onClick={() => setSelectedProdDetail(p)}
                className={`bento-card p-3.5 space-y-2.5 cursor-pointer hover:border-indigo-300 ${
                  p.is_active ? "" : "opacity-75 bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-black text-slate-900 leading-snug break-words">{p.name}</div>
                    <div className="text-[11px] font-mono text-indigo-700 font-bold truncate mt-0.5">{p.sku}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
                      p.is_active
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : "bg-rose-50 text-rose-700 border-rose-200"
                    }`}
                  >
                    {p.is_active ? t("common.active", "Active") : t("products.discontinued", "Discontinued")}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span
                    className={`px-2 py-0.5 rounded-full font-bold border ${
                      isPromo ? "bg-amber-50 text-amber-700 border-amber-200" : "bg-indigo-50 text-indigo-700 border-indigo-200"
                    }`}
                  >
                    {isPromo ? t("products.promoArticlesFull", "Promotional Articles") : p.category}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-mono font-bold">
                    {p.units_per_carton}/ctn
                  </span>
                  {!isPromo && (
                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-900 font-mono font-bold">
                      {formatCurrency(p.unit_price || 0)}
                    </span>
                  )}
                  {p.alias_count > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-semibold">
                      {p.alias_count} {p.alias_count === 1 ? t("products.aliasSingular", "Alias") : t("products.aliasPlural", "Aliases")}
                    </span>
                  )}
                </div>

                {canManageProducts && (
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:bg-indigo-50 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>{t("common.edit", "Edit")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(p)}
                        className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                          p.is_active
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : "border-emerald-200 bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {p.is_active ? <Ban className="w-3 h-3" /> : <RotateCcw className="w-3 h-3" />}
                        <span>{p.is_active ? t("products.discontinueBtn", "Discontinue") : t("products.enableBtn", "Enable")}</span>
                      </button>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Main Products Table (>= 1024px) */}
      <div className="hidden lg:flex bento-card overflow-hidden lg:flex-1 lg:min-h-0 flex-col">
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 shadow-2xs">
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4">{t("products.cols.typeCategory", "Category")}</th>
                <th className="py-3 px-4">{t("products.cols.productCode", "Product Code")}</th>
                <th className="py-3 px-4">{t("products.cols.productName", "Product Name")}</th>
                <th className="py-3 px-4">{t("products.cols.productPackaging", "Product Packaging")}</th>
                <th className="py-3 px-4">{t("products.cols.therapeuticClass", "Therapeutic Class")}</th>
                <th className="py-3 px-4">{t("products.cols.uom", "Unit of Measure")}</th>
                <th className="py-3 px-4 text-center">{t("products.cols.unitsCarton", "Units/Carton")}</th>
                <th className="py-3 px-4 text-right">{t("products.cols.price", "Standard Price (USD)")}</th>
                <th className="py-3 px-4 text-center">{t("products.cols.status", "Status")}</th>
                {canManageProducts && (
                  <th className="py-3 px-4 text-right">{t("products.cols.actions", "Actions")}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan={canManageProducts ? 10 : 9} className="py-8 text-center text-slate-400">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                      <span>{t("common.loading", "Loading product catalog...")}</span>
                    </div>
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={canManageProducts ? 10 : 9} className="py-8 text-center text-slate-400">
                    {t("products.noMedicines", "No products found matching your criteria.")}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const pType = p.product_type || "Medicines";
                  const isPromo = pType === "Promotional Articles";
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        p.is_active ? "hover:bg-slate-50/60" : "bg-slate-50/70 opacity-75"
                      }`}
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            isPromo
                              ? "bg-amber-50 text-amber-700 border-amber-200"
                              : "bg-indigo-50 text-indigo-700 border-indigo-200"
                          }`}
                        >
                          {isPromo
                            ? t("products.promoArticlesFull", "Promotional Articles")
                            : t("products.medicinesFull", "Medicines")}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">
                        {p.sku}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900">
                        <div>{p.name}</div>
                        {p.alias_count > 0 && (
                          <button
                            type="button"
                            onClick={() => setViewAliasesProduct(p)}
                            className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200 text-[10px] font-semibold cursor-pointer transition-colors"
                            title={t("products.viewAliasesTooltip", "View warehouse aliases for this product")}
                          >
                            <Link2 className="w-2.5 h-2.5" />
                            <span>
                              {p.alias_count}{" "}
                              {p.alias_count === 1
                                ? t("products.aliasSingular", "Alias")
                                : t("products.aliasPlural", "Aliases")}
                            </span>
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {p.product_packaging ? p.product_packaging : <span className="text-slate-300">—</span>}
                      </td>
                      <td className="py-3 px-4">
                        {isPromo ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200">
                            {p.category}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {isPromo ? <span className="text-slate-300">—</span> : p.unit_of_measure}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-bold text-slate-800 whitespace-nowrap">
                        {p.units_per_carton}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                        {isPromo ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          formatCurrency(p.unit_price || 0)
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                            p.is_active
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {p.is_active
                            ? t("common.active", "Active")
                            : t("products.discontinued", "Discontinued")}
                        </span>
                      </td>
                      {canManageProducts && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => openEditModal(p)}
                              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 cursor-pointer"
                              title={t("products.editTooltip", "Edit Product Details")}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            {p.is_active ? (
                              <button
                                onClick={() => handleToggleStatus(p)}
                                className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                                title={t("products.discontinueTooltip", "Discontinue Product (Disable for selection)")}
                              >
                                <Ban className="w-3 h-3" />
                                <span>{t("products.discontinueBtn", "Discontinue")}</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleToggleStatus(p)}
                                className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                                title={t("products.enableTooltip", "Enable Product (Restore for selection)")}
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{t("products.enableBtn", "Enable")}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shared Add / Edit Product Modal */}
      <ProductFormModal
        isOpen={showAddModal}
        onClose={() => setShowAddModal(false)}
        editingProduct={editingProduct}
        onSuccess={() => loadProducts()}
      />

      {/* Bulk Alias Excel Upload Modal */}
      <BulkAliasUploadModal
        isOpen={showBulkAliasModal}
        onClose={() => setShowBulkAliasModal(false)}
        products={products}
        onSuccess={() => loadProducts()}
      />

      {/* Mobile/Tablet Product Details Sheet */}
      <ResponsiveDetailSheet
        isOpen={Boolean(selectedProdDetail)}
        onClose={() => setSelectedProdDetail(null)}
        title={selectedProdDetail?.name || ""}
        subtitle={selectedProdDetail?.sku || ""}
        footer={
          selectedProdDetail && canManageProducts ? (
            <div className="flex items-center gap-2 w-full">
              <button
                type="button"
                onClick={() => {
                  const target = selectedProdDetail;
                  setSelectedProdDetail(null);
                  openEditModal(target);
                }}
                className="flex-1 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>{t("common.edit", "Edit")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = selectedProdDetail;
                  setSelectedProdDetail(null);
                  handleToggleStatus(target);
                }}
                className={`flex-1 py-2.5 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                  selectedProdDetail.is_active ? "bg-rose-600" : "bg-emerald-600"
                }`}
              >
                {selectedProdDetail.is_active ? <Ban className="w-3.5 h-3.5" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span>{selectedProdDetail.is_active ? t("products.discontinueBtn", "Discontinue") : t("products.enableBtn", "Enable")}</span>
              </button>
            </div>
          ) : null
        }
      >
        {selectedProdDetail && (
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{t("products.cols.typeCategory", "Category")}</div>
              <div className="font-bold text-slate-900 mt-0.5">{selectedProdDetail.product_type || "Medicines"}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{t("products.cols.therapeuticClass", "Therapeutic Class")}</div>
              <div className="font-bold text-slate-900 mt-0.5">{selectedProdDetail.category || "—"}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{t("products.cols.productPackaging", "Product Packaging")}</div>
              <div className="font-bold text-slate-900 mt-0.5">{selectedProdDetail.product_packaging || "—"}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{t("products.cols.uom", "Unit of Measure")}</div>
              <div className="font-bold text-slate-900 mt-0.5">{selectedProdDetail.unit_of_measure || "—"}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[11px] font-bold text-slate-500">{t("products.cols.unitsCarton", "Units/Carton")}</div>
              <div className="font-mono font-black text-slate-900 mt-0.5">{selectedProdDetail.units_per_carton}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200">
              <div className="text-[11px] font-bold text-indigo-700">{t("products.cols.price", "Standard Price (USD)")}</div>
              <div className="font-mono font-black text-indigo-900 mt-0.5">{formatCurrency(selectedProdDetail.unit_price || 0)}</div>
            </div>
          </div>
        )}
      </ResponsiveDetailSheet>

      {/* View Aliases Modal */}
      {viewAliasesProduct && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bento-card max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-indigo-600" />
                  <span>
                    {t("products.viewAliasesTitle", `Warehouse Aliases — ${viewAliasesProduct.name}`, {
                      name: viewAliasesProduct.name,
                    })}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                  {t("products.standardCodeLabel", "Standard Code:")} {viewAliasesProduct.sku}
                </p>
              </div>
              <button
                onClick={() => setViewAliasesProduct(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {(viewAliasesProduct.aliases || []).map((al) => (
                <div
                  key={al.id}
                  className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <div className="font-bold text-slate-900">{al.external_name || "—"}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      {t("products.warehouseLabel", "Warehouse:")}{" "}
                      <strong className="text-indigo-700">{al.warehouse_name}</strong>
                    </div>
                  </div>
                  {al.external_code && (
                    <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] font-bold text-slate-700">
                      {al.external_code}
                    </span>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              {canManageProducts && (
                <button
                  type="button"
                  onClick={() => {
                    const p = viewAliasesProduct;
                    setViewAliasesProduct(null);
                    openEditModal(p);
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  {t("products.editAliasesBtn", "Edit Aliases")}
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewAliasesProduct(null)}
                className="px-3.5 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("products.closeBtn", "Close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
