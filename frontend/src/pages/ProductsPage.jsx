import React, { useState, useEffect } from "react";
import { apiRequest } from "../services/api";
import {
  Boxes,
  Plus,
  Search,
  Edit2,
  Ban,
  RotateCcw,
  X,
  Package,
  Filter,
  Check,
  RefreshCw,
  Tag
} from "lucide-react";

const MAIN_CATEGORIES = ["Medicines", "Promotional Articles"];

export default function ProductsPage() {
  const [products, setProducts] = useState([]);
  const [therapeuticClasses, setTherapeuticClasses] = useState([]);
  const [unitOfMeasures, setUnitOfMeasures] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);

  // Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);

  // Form Fields
  const [formProductType, setFormProductType] = useState("Medicines");
  const [formSku, setFormSku] = useState("");
  const [formName, setFormName] = useState("");
  const [formPackaging, setFormPackaging] = useState("");
  const [formTherapeuticClass, setFormTherapeuticClass] = useState("");
  const [formUom, setFormUom] = useState("");
  const [formUnitsPerCarton, setFormUnitsPerCarton] = useState(50);
  const [formUnitPrice, setFormUnitPrice] = useState(0);

  useEffect(() => {
    loadProducts();
    loadDropdowns();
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

  async function loadDropdowns() {
    try {
      const lookups = await apiRequest("/admin/lookups?active_only=true");
      const tc = lookups?.find((l) => l.type_code === "THERAPEUTIC_CLASS")?.values || [];
      const uom = lookups?.find((l) => l.type_code === "UNIT_OF_MEASURE")?.values || [];

      const tcLabels = tc.map((v) => v.label);
      const uomLabels = uom.map((v) => v.label);

      setTherapeuticClasses(tcLabels);
      setUnitOfMeasures(uomLabels);

      if (tcLabels.length > 0 && !formTherapeuticClass) {
        setFormTherapeuticClass(tcLabels[0]);
      }
      if (uomLabels.length > 0 && !formUom) {
        setFormUom(uomLabels[0]);
      }
    } catch (err) {
      console.error("Failed to load product lookups:", err);
    }
  }

  function openAddModal() {
    setEditingProduct(null);
    setFormProductType("Medicines");
    setFormSku("");
    setFormName("");
    setFormPackaging("");
    setFormTherapeuticClass(therapeuticClasses[0] || "General Medicine");
    setFormUom(unitOfMeasures[0] || "Box (Carton Internal)");
    setFormUnitsPerCarton(50);
    setFormUnitPrice(0);
    setShowAddModal(true);
  }

  function openEditModal(prod) {
    setEditingProduct(prod);
    const pType = prod.product_type || "Medicines";
    setFormProductType(pType);
    setFormSku(prod.sku || "");
    setFormName(prod.name || "");
    setFormPackaging(prod.product_packaging || "");
    setFormTherapeuticClass(prod.category || therapeuticClasses[0] || "General Medicine");
    setFormUom(prod.unit_of_measure || unitOfMeasures[0] || "Box (Carton Internal)");
    setFormUnitsPerCarton(prod.units_per_carton || 1);
    setFormUnitPrice(prod.unit_price || 0);
    setShowAddModal(true);
  }

  async function handleSaveProduct(e) {
    e.preventDefault();
    const isPromo = formProductType === "Promotional Articles";

    const payload = isPromo
      ? {
          product_type: "Promotional Articles",
          name: formName.trim(),
          units_per_carton: parseInt(formUnitsPerCarton, 10) || 1,
          category: "Promotional Articles",
          unit_of_measure: "Piece / Unit",
          unit_price: 0,
        }
      : {
          product_type: "Medicines",
          sku: formSku.trim().toUpperCase(),
          name: formName.trim(),
          product_packaging: formPackaging.trim(),
          category: formTherapeuticClass,
          unit_of_measure: formUom,
          units_per_carton: parseInt(formUnitsPerCarton, 10) || 1,
          unit_price: parseFloat(formUnitPrice) || 0,
        };

    try {
      if (editingProduct) {
        await apiRequest(`/products/${editingProduct.id}`, "PUT", payload);
        alert(`Product '${formName}' updated successfully!`);
      } else {
        await apiRequest("/products", "POST", payload);
        alert(`Product '${formName}' added to catalog!`);
      }
      setShowAddModal(false);
      loadProducts();
    } catch (err) {
      alert("Error saving product: " + err.message);
    }
  }

  async function handleToggleStatus(prod) {
    const actionLabel = prod.is_active ? "discontinue" : "enable";
    const extraNote = prod.is_active
      ? "\n\nDiscontinued products are not deleted, but will be disabled for selection across all warehouse operations."
      : "\n\nEnabling this product will make it selectable again across all warehouse operations.";
    if (!confirm(`Are you sure you want to ${actionLabel} '${prod.name}'?${extraNote}`)) return;

    try {
      await apiRequest(`/products/${prod.id}/status?is_active=${!prod.is_active}`, "PATCH");
      loadProducts();
    } catch (err) {
      alert("Error changing status: " + err.message);
    }
  }

  // Filter products by Main Category (All, Medicines, Promotional Articles) and search term
  const filteredProducts = products.filter((p) => {
    const pType = p.product_type || "Medicines";
    const matchesCat = selectedCategory === "All" || pType === selectedCategory;
    const term = searchTerm.toLowerCase();
    const matchesSearch =
      !term ||
      (p.name || "").toLowerCase().includes(term) ||
      (p.sku || "").toLowerCase().includes(term) ||
      (p.category || "").toLowerCase().includes(term) ||
      (p.product_packaging || "").toLowerCase().includes(term) ||
      pType.toLowerCase().includes(term);
    return matchesCat && matchesSearch;
  });

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto font-sans">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Boxes className="w-5 h-5 text-indigo-600" />
              <span>Product Master Catalog</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
              Medicines & Promotional Articles
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Central repository of Medicines and Promotional Articles, packaging ratios, and availability status.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={openAddModal}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Product</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bento-card p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by product code, name, packaging, or therapeutic class..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50/70 focus:bg-white text-xs font-medium"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-xs font-bold text-slate-500 flex items-center gap-1 shrink-0">
            <Filter className="w-3.5 h-3.5" />
            <span>Category:</span>
          </span>
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
          >
            <option value="All">All Categories ({products.length})</option>
            {MAIN_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c} ({products.filter((p) => (p.product_type || "Medicines") === c).length})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Products Table */}
      <div className="bento-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4">Product Code</th>
                <th className="py-3 px-4">Product Name</th>
                <th className="py-3 px-4">Product Packaging</th>
                <th className="py-3 px-4">Therapeutic Class</th>
                <th className="py-3 px-4">Unit of Measure</th>
                <th className="py-3 px-4 text-center">Units/Carton</th>
                <th className="py-3 px-4 text-right">Standard Price (AOA)</th>
                <th className="py-3 px-4 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {loading ? (
                <tr>
                  <td colSpan="10" className="py-8 text-center text-slate-400">
                    <div className="flex items-center justify-center gap-2">
                      <RefreshCw className="w-4 h-4 animate-spin text-indigo-600" />
                      <span>Loading product catalog...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan="10" className="py-8 text-center text-slate-400">
                    No products found matching your criteria.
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
                          {pType}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-indigo-700 whitespace-nowrap">
                        {p.sku}
                      </td>
                      <td className="py-3 px-4 font-bold text-slate-900">{p.name}</td>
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
                          `${p.unit_price ? p.unit_price.toLocaleString() : "0.00"} AOA`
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
                          {p.is_active ? "Active" : "Discontinued"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => openEditModal(p)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 cursor-pointer"
                            title="Edit Product Details"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {p.is_active ? (
                            <button
                              onClick={() => handleToggleStatus(p)}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50/60 text-rose-700 hover:bg-rose-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                              title="Discontinue Product (Disable for selection)"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Discontinue</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => handleToggleStatus(p)}
                              className="px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50/60 text-emerald-700 hover:bg-emerald-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                              title="Enable Product (Restore for selection)"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Enable</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ================= MODAL: ADD / EDIT PRODUCT ================= */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bento-card max-w-lg w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Package className="w-5 h-5 text-indigo-600" />
                  <span>{editingProduct ? "Edit Product Details" : "Add New Product"}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Select a category first to configure the required product details.
                </p>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="space-y-4 text-xs">
              {/* Step 1: Category Selection Always Asked First */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <label className="block text-slate-700 font-bold mb-1.5 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-indigo-600" />
                  <span>1. Category</span>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {MAIN_CATEGORIES.map((cat) => {
                    const selected = formProductType === cat;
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
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              {formProductType === "Promotional Articles" ? (
                /* Promotional Articles Form */
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-slate-700 font-bold mb-1">Promotional Article Name</label>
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
                    <label className="block text-slate-700 font-bold mb-1">Packaging Ratio - Units/Carton</label>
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
                      <label className="block text-slate-700 font-bold mb-1">Product Code</label>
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
                      <label className="block text-slate-700 font-bold mb-1">Product Name</label>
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
                      <label className="block text-slate-700 font-bold mb-1">Product Packaging</label>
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
                      <label className="block text-slate-700 font-bold mb-1">Therapeutic Class / Category</label>
                      <select
                        required
                        value={formTherapeuticClass}
                        onChange={(e) => setFormTherapeuticClass(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium"
                      >
                        {therapeuticClasses.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-slate-700 font-bold mb-1">Unit of Measure</label>
                      <select
                        required
                        value={formUom}
                        onChange={(e) => setFormUom(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-medium"
                      >
                        {unitOfMeasures.map((u) => (
                          <option key={u} value={u}>
                            {u}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-700 font-bold mb-1">Units/Carton</label>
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
                      <label className="block text-slate-700 font-bold mb-1">Standard Price (AOA)</label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        required
                        placeholder="e.g. 1500"
                        value={formUnitPrice}
                        onChange={(e) => setFormUnitPrice(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{editingProduct ? "Update Product" : "Save Product"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
