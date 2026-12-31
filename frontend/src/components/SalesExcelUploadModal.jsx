import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { apiRequest, API_BASE_URL } from "../services/api";
import { useLanguage } from "../context/LanguageContext";
import { useDialog } from "../context/DialogContext";
import PortalSelect from "./PortalSelect";
import {
  FileSpreadsheet,
  Upload,
  X,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Check,
  Link2
} from "lucide-react";

export default function SalesExcelUploadModal({
  isOpen,
  onClose,
  mode = "DAILY", // "DAILY" or "MONTHLY"
  warehouseId,
  warehouseName,
  targetDate,
  cycleId,
  cycleCode,
  isAlreadyUploaded = false,
  onSuccess
}) {
  const { t } = useLanguage();
  const { toast } = useDialog();
  const [file, setFile] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [rows, setRows] = useState([]);
  const [catalogProducts, setCatalogProducts] = useState([]);
  const [saveAliases, setSaveAliases] = useState(true);

  useEffect(() => {
    if (isOpen) {
      setFile(null);
      setError("");
      setPreview(null);
      setRows([]);
      apiRequest("/products")
        .then((data) => setCatalogProducts(data || []))
        .catch(() => {});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleFileChange(e) {
    const selected = e.target.files?.[0];
    if (!selected) return;

    const ext = selected.name.toLowerCase().split(".").pop();
    if (ext !== "xls" && ext !== "xlsx") {
      setError(t("salesUpload.onlyExcelError", "Only Excel files (.xls or .xlsx) are allowed."));
      setFile(null);
      setPreview(null);
      return;
    }

    setFile(selected);
    setError("");
    setParsing(true);

    try {
      const formData = new FormData();
      formData.append("file", selected);
      if (warehouseId) {
        formData.append("warehouse_id", String(warehouseId));
      }
      const token = localStorage.getItem("allisons_token");
      const res = await fetch(`${API_BASE_URL}/inventory-cycles/preview-sales-excel`, {
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      const rawText = await res.text();
      let data = {};
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          throw new Error(res.ok ? t("salesUpload.invalidServerResponse", "Invalid server response.") : `Server error (${res.status})`);
        }
      }
      if (!res.ok) {
        throw new Error(data.detail || t("salesUpload.parseFailed", "Failed to parse Excel file."));
      }
      setPreview(data);
      setRows(data.rows || []);
    } catch (err) {
      setError(err.message || t("salesUpload.readError", "Error reading Excel file."));
      setPreview(null);
    } finally {
      setParsing(false);
    }
  }

  function handleMapProduct(rowIdx, productIdStr) {
    const pid = productIdStr ? parseInt(productIdStr, 10) : null;
    const prod = catalogProducts.find((p) => p.id === pid);
    setRows((prev) =>
      prev.map((r, idx) =>
        idx === rowIdx
          ? {
              ...r,
              matched_product_id: pid,
              matched_sku: prod ? prod.sku : null,
              matched_name: prod ? prod.name : null,
              match_type: pid ? "MANUAL_MAP" : "UNMATCHED",
            }
          : r
      )
    );
  }

  async function handleCommit() {
    if (!preview || rows.length === 0) return;
    setCommitting(true);
    setError("");
    try {
      const payload = {
        filename: preview.filename,
        rows: rows.map((r) => ({
          external_code: r.external_code || "",
          external_name: r.external_name || "",
          product_id: r.matched_product_id || null,
          quantity: r.quantity || 0,
          sales_amount: r.sales_amount || 0,
          save_alias: saveAliases,
        })),
      };

      const url =
        mode === "MONTHLY"
          ? `/inventory-cycles/${cycleId}/commit-sales-excel`
          : `/reconciliation/commit-daily-sales-excel?target_date=${targetDate}&warehouse_id=${warehouseId}`;

      const res = await apiRequest(url, "POST", payload);
      toast.success(res.message || t("salesUpload.uploadSuccess", "Sales Excel uploaded successfully!"));
      if (onSuccess) onSuccess(res);
      onClose();
    } catch (err) {
      setError(err.message || t("salesUpload.applyFailed", "Failed to apply sales Excel."));
    } finally {
      setCommitting(false);
    }
  }

  const matchedCount = rows.filter((r) => r.matched_product_id).length;
  const unmatchedCount = rows.length - matchedCount;

  return createPortal(
    <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 z-[10002] overflow-y-auto">
      <div className="bento-card max-w-4xl w-full rounded-t-3xl rounded-b-none sm:rounded-2xl p-4 sm:p-6 space-y-4 sm:my-8 max-h-[92dvh] sm:max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 shrink-0">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              <span>
                {mode === "MONTHLY"
                  ? t("salesUpload.monthlyTitle", "Upload Monthly Sales Excel (.xls / .xlsx)")
                  : t("salesUpload.dailyTitle", "Upload Daily Sales Excel (.xls / .xlsx)")}
              </span>
            </h3>
            <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 font-semibold">
              <span className="text-[10px] font-black uppercase tracking-wider text-indigo-600">
                {t("salesUpload.applyingTo", "Applying to:")}
              </span>
              <strong>{warehouseName || `#${warehouseId}`}</strong>
              <span className="text-indigo-400">•</span>
              <span className="font-mono font-bold">
                {mode === "MONTHLY" ? `${cycleCode}` : `${targetDate}`}
              </span>
              {isAlreadyUploaded && (
                <span className="ml-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
                  {t("salesUpload.replaceNoticeTag", "Full Replace Active")}
                </span>
              )}
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {isAlreadyUploaded && (
          <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {t(
                "salesUpload.fullReplaceBanner",
                "Replacing an existing upload overwrites all product sales for this scope (any SKU omitted from this file resets to 0) and archives the previous log as SUPERSEDED."
              )}
            </span>
          </div>
        )}

        {/* File Picker */}
        <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-col sm:flex-row items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600">
            <div className="font-bold text-slate-800">{t("salesUpload.pickerTitle", "Select Excel Sales Report (.xls or .xlsx only)")}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {t("salesUpload.pickerDesc", "Supports English & Portuguese POS/ERP exports (Item Code / Cód. Artigo, Description / Descrição, Quantity / Quantidade, Sales / Vendas).")}
            </div>
          </div>
          <label className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>{file ? t("salesUpload.changeFileBtn", "Change Excel File") : t("salesUpload.chooseFileBtn", "Choose Excel File")}</span>
            <input
              type="file"
              accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {parsing && (
          <div className="py-10 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
            <RefreshCw className="w-6 h-6 animate-spin text-indigo-600" />
            <span>{t("salesUpload.parsingText", "Parsing Excel sales rows and matching catalog products...")}</span>
          </div>
        )}

        {preview && !parsing && (
          <>
            {/* Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500 uppercase">{t("salesUpload.kpiRows", "Excel Rows")}</div>
                <div className="text-lg font-black text-slate-900">{rows.length}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] font-bold text-emerald-700 uppercase">{t("salesUpload.kpiMatched", "Matched Products")}</div>
                <div className="text-lg font-black text-emerald-800">{matchedCount}</div>
              </div>
              <div className={`p-3 rounded-xl border ${unmatchedCount > 0 ? "bg-amber-50 border-amber-200" : "bg-slate-50 border-slate-200"}`}>
                <div className="text-[10px] font-bold text-amber-700 uppercase">{t("salesUpload.kpiUnmatched", "Needs Mapping")}</div>
                <div className="text-lg font-black text-amber-800">{unmatchedCount}</div>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[10px] font-bold text-indigo-700 uppercase">{t("salesUpload.kpiTotalSold", "Total Units Sold")}</div>
                <div className="text-lg font-black text-indigo-800">{preview.total_units_sold?.toLocaleString()}</div>
              </div>
            </div>

            {/* Alias Save Option */}
            <div className="flex items-center justify-between text-xs px-1 shrink-0">
              <label className="flex items-center gap-2 text-slate-700 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveAliases}
                  onChange={(e) => setSaveAliases(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <Link2 className="w-3.5 h-3.5 text-indigo-600" />
                <span>{t("salesUpload.rememberAliases", "Remember POS Item Code mappings for future Excel uploads")}</span>
              </label>
              <span className="text-[11px] text-slate-400 font-mono">{preview.filename}</span>
            </div>

            {/* Mobile Sales Mapping Cards (< 768px) */}
            <div className="md:hidden flex-1 overflow-y-auto space-y-2.5">
              {rows.map((r, idx) => (
                <div
                  key={`mob-su-${idx}`}
                  className={`p-3 rounded-xl border space-y-2 text-xs ${
                    !r.matched_product_id ? "border-amber-300 bg-amber-50/40" : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 break-words">{r.external_name}</div>
                      <div className="text-[10px] font-mono text-slate-500">POS: {r.external_code || "—"}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono font-black text-indigo-700">{r.quantity.toLocaleString()}</div>
                      {r.matched_product_id ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[9px] font-bold">
                          {r.match_type === "MANUAL_MAP" ? t("salesUpload.statusMapped", "Mapped") : t("salesUpload.statusMatched", "Matched")}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[9px] font-bold">
                          {t("salesUpload.statusUnmatched", "Unmatched")}
                        </span>
                      )}
                    </div>
                  </div>
                  <PortalSelect
                    value={r.matched_product_id || ""}
                    onChange={(val) => handleMapProduct(idx, val)}
                    searchable={true}
                    menuMinWidth={260}
                    options={[
                      { value: "", label: t("salesUpload.skipUnmapped", "-- Skip / Unmapped --") },
                      ...catalogProducts.map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })),
                    ]}
                    className={`w-full px-2.5 py-2 rounded-lg border text-xs font-medium ${
                      r.matched_product_id
                        ? "border-slate-200 bg-white text-slate-800"
                        : "border-amber-300 bg-amber-50 text-amber-900 font-bold"
                    }`}
                  />
                </div>
              ))}
            </div>

            {/* Preview Table (>= 768px) */}
            <div className="hidden md:block flex-1 overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">{t("salesUpload.colPosCode", "POS Code")}</th>
                    <th className="py-2.5 px-3">{t("salesUpload.colExcelDesc", "Excel Description")}</th>
                    <th className="py-2.5 px-3 text-right">{t("salesUpload.colQtySold", "Qty Sold")}</th>
                    <th className="py-2.5 px-3">{t("salesUpload.colMatchedProduct", "Matched Catalog Product")}</th>
                    <th className="py-2.5 px-3 text-center">{t("salesUpload.colMatch", "Match")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r, idx) => (
                    <tr key={idx} className={!r.matched_product_id ? "bg-amber-50/40" : "hover:bg-slate-50/70"}>
                      <td className="py-2 px-3 font-mono font-bold text-slate-700">{r.external_code || "—"}</td>
                      <td className="py-2 px-3 text-slate-800 font-medium">{r.external_name}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-indigo-700">
                        {r.quantity.toLocaleString()}
                      </td>
                      <td className="py-2 px-3">
                        <PortalSelect
                          value={r.matched_product_id || ""}
                          onChange={(val) => handleMapProduct(idx, val)}
                          searchable={true}
                          menuMinWidth={280}
                          options={[
                            { value: "", label: t("salesUpload.skipUnmapped", "-- Skip / Unmapped --") },
                            ...catalogProducts.map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })),
                          ]}
                          className={`w-full px-2 py-1 rounded-lg border text-[11px] font-medium ${
                            r.matched_product_id
                              ? "border-slate-200 bg-white text-slate-800"
                              : "border-amber-300 bg-amber-50 text-amber-900 font-bold"
                          }`}
                        />
                      </td>
                      <td className="py-2 px-3 text-center">
                        {r.matched_product_id ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {r.match_type === "MANUAL_MAP"
                              ? t("salesUpload.statusMapped", "Mapped")
                              : t("salesUpload.statusMatched", "Matched")}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            {t("salesUpload.statusUnmatched", "Unmatched")}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Footer */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-100 shrink-0">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-700 font-semibold w-fit">
            <span>{t("salesUpload.applyingTo", "Applying to:")}</span>
            <strong className="text-slate-900">{warehouseName || `#${warehouseId}`}</strong>
            <span>•</span>
            <span className="font-mono font-bold text-indigo-700">
              {mode === "MONTHLY" ? `${cycleCode}` : `${targetDate}`}
            </span>
          </div>
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              {t("common.cancel", "Cancel")}
            </button>
            <button
              type="button"
              disabled={!preview || matchedCount === 0 || committing}
              onClick={handleCommit}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
            >
              {committing ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>
                {committing
                  ? t("salesUpload.applyingBtn", "Applying Sales...")
                  : t("salesUpload.applyBtn", `Apply Sales (${matchedCount} Products)`, { count: matchedCount })}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
