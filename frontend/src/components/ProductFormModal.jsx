import React, { useState, useEffect } from "react";
import { apiRequest } from "../services/api";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import PortalSelect from "./PortalSelect";
import { Package, Tag, X, Check, Plus, Trash2, Link2 } from "lucide-react";

export const MAIN_PRODUCT_CATEGORIES = ["Medicines", "Promotional Articles"];

/**
 * Shared Add / Edit Product Modal used identically by both ProductsPage
 * and ShipmentsTransfersPage ("+ Register New SKU").
 */
export default function ProductFormModal({
  isOpen,
  onClose,
  editingProduct = null,
  onSuccess,
}) {
  const { t } = useLanguage();
  const { toast } = useDialog();
  const [therapeuticClasses, setTherapeuticClasses] = useState([]);
  const [unitOfMeasures, setUnitOfMeasures] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [saving, setSaving] = useState(false);

  // Form Fields
  const [formProductType, setFormProductType] = useState("Medicines");
  const [formSku, setFormSku] = useState("");
  const [formName, setFormName] = useState("");
  const [formPackaging, setFormPackaging] = useState("");
  const [formTherapeuticClass, setFormTherapeuticClass] = useState("");
  const [formUom, setFormUom] = useState("");
  const [formUnitsPerCarton, setFormUnitsPerCarton] = useState(50);
  const [formUnitPrice, setFormUnitPrice] = useState(0);
  const [formAliases, setFormAliases] = useState([]);

  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    Promise.all([
      apiRequest("/admin/lookups?active_only=true"),
      apiRequest("/admin/warehouses").catch(() => []),
    ])
      .then(([lookups, whList]) => {
        if (!mounted) return;
        setWarehouses(whList || []);
        const tc = lookups?.find((l) => l.type_code === "THERAPEUTIC_CLASS")?.values || [];
        const uom = lookups?.find((l) => l.type_code === "UNIT_OF_MEASURE")?.values || [];

        const tcLabels = tc.map((v) => v.label);
        const uomLabels = uom.map((v) => v.label);

        setTherapeuticClasses(tcLabels);
        setUnitOfMeasures(uomLabels);

        if (!editingProduct) {
          if (tcLabels.length > 0) {
            setFormTherapeuticClass((prev) => (prev && tcLabels.includes(prev) ? prev : tcLabels[0]));
          }
          if (uomLabels.length > 0) {
            setFormUom((prev) => (prev && uomLabels.includes(prev) ? prev : uomLabels[0]));
          }
        }
      })
      .catch((err) => console.error("Failed to load product lookups:", err));

    return () => {
      mounted = false;
    };
  }, [isOpen, editingProduct]);

  useEffect(() => {
    if (!isOpen) return;

    if (editingProduct) {
      const pType = editingProduct.product_type || "Medicines";
      setFormProductType(pType);
      setFormSku(editingProduct.sku || "");
      setFormName(editingProduct.name || "");
      setFormPackaging(editingProduct.product_packaging || "");
      setFormTherapeuticClass(editingProduct.category || therapeuticClasses[0] || "General Medicine");
      setFormUom(editingProduct.unit_of_measure || unitOfMeasures[0] || "Box (Carton Internal)");
      setFormUnitsPerCarton(editingProduct.units_per_carton || 1);
      setFormUnitPrice(editingProduct.unit_price || 0);
      setFormAliases(
        (editingProduct.aliases || []).map((a) => ({
          warehouse_id: a.warehouse_id ? String(a.warehouse_id) : "",
          external_name: a.external_name || "",
          external_code: a.external_code || "",
        }))
      );
    } else {
      setFormProductType("Medicines");
      setFormSku("");
      setFormName("");
      setFormPackaging("");
      setFormTherapeuticClass(therapeuticClasses[0] || "General Medicine");
      setFormUom(unitOfMeasures[0] || "Box (Carton Internal)");
      setFormUnitsPerCarton(50);
      setFormUnitPrice(0);
      setFormAliases([]);
    }
  }, [isOpen, editingProduct]);

  if (!isOpen) return null;

  async function handleSaveProduct(e) {
    e.preventDefault();
    const isPromo = formProductType === "Promotional Articles";

    const cleanedAliases = formAliases
      .filter((a) => (a.external_name || "").trim() || (a.external_code || "").trim())
      .map((a) => ({
        warehouse_id: a.warehouse_id ? parseInt(a.warehouse_id, 10) : null,
        external_name: (a.external_name || "").trim(),
        external_code: (a.external_code || "").trim().toUpperCase() || null,
      }));

    const payload = isPromo
      ? {
          product_type: "Promotional Articles",
          name: formName.trim(),
          units_per_carton: parseInt(formUnitsPerCarton, 10) || 1,
          category: "Promotional Articles",
          unit_of_measure: "Piece / Unit",
          unit_price: 0,
          aliases: cleanedAliases,
        }
      : {
          product_type: "Medicines",
          sku: formSku.trim().toUpperCase(),
          name: formName.trim(),
          product_packaging: formPackaging.trim(),
          category: formTherapeuticClass || "General Medicine",
          unit_of_measure: formUom || "Box (Carton Internal)",
          units_per_carton: parseInt(formUnitsPerCarton, 10) || 1,
          unit_price: parseFloat(formUnitPrice) || 0,
          aliases: cleanedAliases,
        };

    setSaving(true);
    try {
      let result;
      if (editingProduct) {
        result = await apiRequest(`/products/${editingProduct.id}`, "PUT", payload);
        toast.success(
          t("products.modalAdd.updatedSuccess", `Product '${formName}' updated successfully!`, {
            name: formName,
          })
        );
      } else {
        result = await apiRequest("/products", "POST", payload);
        toast.success(
          t("products.modalAdd.createdSuccess", `Product '${formName}' added to catalog!`, {
            name: formName,
          })
        );
      }

      const normalizedProduct = editingProduct
        ? { ...editingProduct, ...payload, id: editingProduct.id }
        : {
            id: result.id,
            sku: result.sku || payload.sku,
            name: result.name || payload.name,
            product_type: result.product_type || payload.product_type,
            product_packaging: result.product_packaging ?? payload.product_packaging ?? "",
            category: result.category || payload.category,
            unit_of_measure: result.unit_of_measure || payload.unit_of_measure,
            units_per_carton: result.units_per_carton || payload.units_per_carton,
            unit_price: result.unit_price ?? payload.unit_price ?? 0,
            is_active: result.is_active !== undefined ? result.is_active : true,
          };

      onSuccess && (await onSuccess(normalizedProduct));
      onClose();
    } catch (err) {
      toast.error(`${t("products.saveError", "Error saving product:")} ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
      <div className="bento-card max-w-lg w-full p-6 space-y-4 my-8">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Package className="w-5 h-5 text-indigo-600" />
              <span>
                {editingProduct
                  ? t("products.modalAdd.editTitle", "Edit Product Details")
                  : t("products.modalAdd.addTitle", "Add New Product")}
              </span>
            </h3>
            <p className="text-xs text-slate-500">
              {t(
                "products.modalAdd.selectCategorySubtitle",
                "Select a category first to configure the required product details."
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSaveProduct} className="space-y-4 text-xs">
          {/* Step 1: Category Selection Always Asked First */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <label className="block text-slate-700 font-bold mb-1.5 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-indigo-600" />
              <span>1. {t("products.modalAdd.stepCategory", "Category")}</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {MAIN_PRODUCT_CATEGORIES.map((cat) => {
                const selected = formProductType === cat;
                const label =
                  cat === "Promotional Articles"
                    ? t("products.promoArticlesFull", "Promotional Articles")
                    : t("products.medicinesFull", "Medicines");
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setFormProductType(cat)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                      selected
                        ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {formProductType === "Promotional Articles" ? (
            /* Promotional Articles Form */
            <div className="space-y-3.5">
              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("products.modalAdd.promoNameLabel", "Promotional Article Name")}
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Amaldina Branded Pen / Lab Coat"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">
                  {t("products.modalAdd.promoRatioLabel", "Packaging Ratio - Units/Carton")}
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  placeholder="e.g. 100"
                  value={formUnitsPerCarton}
                  onChange={(e) => setFormUnitsPerCarton(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono font-bold text-xs"
                />
              </div>
            </div>
          ) : (
            /* Medicines Form */
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.skuLabel", "Product Code")}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. ALIS-AMX-500"
                    value={formSku}
                    onChange={(e) => setFormSku(e.target.value.toUpperCase())}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono font-bold text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.nameLabel", "Product Name")}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Amoxicillin 500mg Capsules"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.productPackagingLabel", "Product Packaging")}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 10x10 Blister / 100ml Bottle"
                    value={formPackaging}
                    onChange={(e) => setFormPackaging(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.categoryLabel", "Therapeutic Class / Category")}
                  </label>
                  <PortalSelect
                    required
                    value={formTherapeuticClass}
                    onChange={(val) => setFormTherapeuticClass(val)}
                    title={t("products.modalAdd.categoryLabel", "Therapeutic Class / Category")}
                    options={therapeuticClasses.map((c) => ({ value: c, label: c }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.uomLabel", "Unit of Measure")}
                  </label>
                  <PortalSelect
                    required
                    value={formUom}
                    onChange={(val) => setFormUom(val)}
                    title={t("products.modalAdd.uomLabel", "Unit of Measure")}
                    options={unitOfMeasures.map((u) => ({ value: u, label: u }))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.unitsCartonLabel", "Units/Carton")}
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="e.g. 50"
                    value={formUnitsPerCarton}
                    onChange={(e) => setFormUnitsPerCarton(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono font-bold text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("products.modalAdd.priceLabel", "Standard Price (USD)")}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    placeholder="e.g. 25.00"
                    value={formUnitPrice}
                    onChange={(e) => setFormUnitPrice(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Warehouse Aliases Section (Available on both Add & Edit) */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-slate-700 font-bold flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{t("products.aliasesSectionTitle", "Warehouse Aliases (Local POS Names / Codes)")}</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  {t("products.aliasesSectionSub", "Optional: Map warehouse-specific Excel/POS names to this standard product.")}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setFormAliases((prev) => [
                    ...prev,
                    { warehouse_id: "", external_name: "", external_code: "" },
                  ])
                }
                className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>{t("products.addAliasBtn", "Add Alias")}</span>
              </button>
            </div>

            {formAliases.length > 0 && (
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {formAliases.map((al, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                    <PortalSelect
                      value={al.warehouse_id}
                      onChange={(val) =>
                        setFormAliases((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, warehouse_id: val } : row))
                        )
                      }
                      title={t("roles.colScope", "Warehouse Scope")}
                      options={[
                        { value: "", label: t("allWarehousesConsolidated", "All Warehouses") },
                        ...warehouses.map((w) => ({ value: String(w.id), label: w.name })),
                      ]}
                      className="col-span-4 px-2 py-1.5 border border-slate-200 rounded-lg bg-slate-50 text-[11px] font-medium text-slate-800"
                    />
                    <input
                      type="text"
                      placeholder={t("products.aliasWhNamePlaceholder", "Warehouse Product Name")}
                      value={al.external_name}
                      onChange={(e) =>
                        setFormAliases((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, external_name: e.target.value } : row))
                        )
                      }
                      className="col-span-5 px-2 py-1.5 border border-slate-200 rounded-lg text-[11px]"
                    />
                    <input
                      type="text"
                      placeholder={t("products.aliasCodePlaceholder", "Code (opt.)")}
                      value={al.external_code}
                      onChange={(e) =>
                        setFormAliases((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, external_code: e.target.value.toUpperCase() } : row
                          )
                        )
                      }
                      className="col-span-2 px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => setFormAliases((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg flex justify-center cursor-pointer"
                      title={t("products.removeAliasTooltip", "Remove Alias")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              {t("common.cancel", "Cancel")}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {editingProduct
                  ? t("products.modalAdd.updateBtn", "Update Product")
                  : t("products.modalAdd.saveBtn", "Save Product")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
