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
  AlertTriangle,
  RefreshCw,
  Check,
  Link2
} from "lucide-react";

export default function BulkAliasUploadModal({ isOpen, onClose, products = [], onSuccess }) {
  const { language, t } = useLanguage();
  const { toast, showConfirm } = useDialog();
  const isPt = language === "pt";

  const [file, setFile] = useState(null);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [rows, setRows] = useState([]);
  const [importMode, setImportMode] = useState("MERGE"); // "MERGE" | "OVERWRITE"

  useEffect(() => {
    if (isOpen) {
      setFile(null);
      setError("");
      setPreview(null);
      setRows([]);
      setImportMode("MERGE");
    }
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleFileChange(e) {
    const selected = e.target.files?.[0];
    e.target.value = "";
    if (!selected) return;

    const ext = selected.name.toLowerCase().split(".").pop();
    if (ext !== "xls" && ext !== "xlsx") {
      setError(isPt ? "Apenas ficheiros Excel (.xls ou .xlsx) são permitidos." : "Only Excel files (.xls or .xlsx) are allowed.");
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
      const token = localStorage.getItem("allisons_token");
      const res = await fetch(`${API_BASE_URL}/products/aliases/preview-excel`, {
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
          throw new Error(res.ok ? "Invalid server response." : `Server error (${res.status})`);
        }
      }
      if (!res.ok) {
        throw new Error(data.detail || "Failed to parse Alias Excel file.");
      }
      setPreview(data);
      setRows(data.rows || []);
    } catch (err) {
      setError(err.message || "Error reading Excel file.");
      setPreview(null);
    } finally {
      setParsing(false);
    }
  }

  function handleMapProduct(rowIdx, productIdStr) {
    const pid = productIdStr ? parseInt(productIdStr, 10) : null;
    const prod = products.find((p) => p.id === pid);
    setRows((prev) =>
      prev.map((r, idx) =>
        idx === rowIdx
          ? {
              ...r,
              matched_product_id: pid,
              matched_sku: prod ? prod.sku : null,
              matched_name: prod ? prod.name : null,
              match_type: pid ? "MANUAL_MAP" : "UNMATCHED",
              existing_alias_count: prod ? (prod.aliases || []).length : 0,
            }
          : r
      )
    );
  }

  async function handleCommit() {
    if (!preview || rows.length === 0) return;
    const matchedRows = rows.filter((r) => r.matched_product_id);
    if (matchedRows.length === 0) {
      setError(isPt ? "Nenhum produto correspondido para atualizar." : "No matched products to update.");
      return;
    }

    if (importMode === "OVERWRITE") {
      const msg = isPt
        ? `Substituir (OVERWRITE) os aliases existentes para ${matchedRows.length} produtos correspondidos? Aliases atuais destes produtos serão removidos e substituídos pelo Excel.`
        : `OVERWRITE existing aliases for ${matchedRows.length} matched products? Current aliases on those products will be replaced with the Excel sheet contents.`;
      const ok = await showConfirm({
        title: isPt ? "Confirmar Substituição de Aliases" : "Confirm Overwrite Aliases",
        message: msg,
        tone: "warning",
        confirmLabel: isPt ? "Substituir" : "Overwrite",
      });
      if (!ok) return;
    }

    setCommitting(true);
    setError("");
    try {
      const payload = {
        mode: importMode,
        rows: matchedRows.map((r) => ({
          product_id: r.matched_product_id,
          aliases: (r.aliases || []).map((al) => ({
            warehouse_id: al.warehouse_id ?? null,
            external_code: al.external_code || null,
            external_name: al.external_name || "",
          })),
        })),
      };
      const res = await apiRequest("/products/aliases/commit-excel", "POST", payload);
      toast.success(res.message || "Bulk aliases imported!");
      if (onSuccess) onSuccess(res);
      onClose();
    } catch (err) {
      setError(err.message || "Failed to apply bulk aliases.");
    } finally {
      setCommitting(false);
    }
  }

  const matchedCount = rows.filter((r) => r.matched_product_id).length;
  const unmatchedCount = rows.length - matchedCount;
  const totalAliases = rows.reduce((s, r) => s + (r.aliases?.length || 0), 0);

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bento-card max-w-5xl w-full p-6 space-y-4 my-auto max-h-[92vh] flex flex-col bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 pb-3 shrink-0 gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-indigo-600 shrink-0" />
              <span>
                {t(
                  "products.bulkAliasModalTitle",
                  isPt ? "Carregar Aliases em Massa (Excel)" : "Bulk Upload Product Aliases (.xls / .xlsx)"
                )}
              </span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isPt
                ? "Formato de 6 colunas: SKU | Nome do Produto | Todos os Armazéns | Lobito | Mulemba | Palanca. Separe múltiplos aliases com ';' ou quebra de linha."
                : "6-column layout: SKU | Product Name | All warehouses | Lobito | Mulemba | Palanca. Separate multiple aliases with ';' or newline."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 -mt-1 -mr-1 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* File Picker */}
        <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-600">
            <div className="font-bold text-slate-800">
              {isPt ? "Selecione o ficheiro Excel de Aliases (.xls ou .xlsx)" : "Select Bulk Alias Excel File (.xls or .xlsx)"}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {isPt
                ? "Opcional: utilize 'CODIGO | Nome Alias' numa célula para guardar código ERP + nome."
                : "Optional: use 'CODE | Alias Name' inside a cell to store an external POS/ERP code alongside the alias name."}
            </div>
          </div>
          <label className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>
              {file
                ? isPt ? "Alterar Excel" : "Change Excel File"
                : isPt ? "Escolher Excel" : "Choose Excel File"}
            </span>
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
            <span>{isPt ? "A analisar aliases por armazém..." : "Parsing warehouse aliases and matching catalog products..."}</span>
          </div>
        )}

        {preview && !parsing && (
          <>
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs shrink-0">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-bold text-slate-500 uppercase">{isPt ? "Linhas Excel" : "Excel Rows"}</div>
                <div className="text-lg font-black text-slate-900">{rows.length}</div>
              </div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="text-[10px] font-bold text-emerald-700 uppercase">{isPt ? "Produtos Associados" : "Matched Products"}</div>
                <div className="text-lg font-black text-emerald-800">{matchedCount}</div>
              </div>
              <div className={`p-3 rounded-xl border ${unmatchedCount > 0 ? "bg-amber-50 border-amber-200" : "bg-slate-50 border-slate-200"}`}>
                <div className="text-[10px] font-bold text-amber-700 uppercase">{isPt ? "Por Mapear" : "Needs Mapping"}</div>
                <div className="text-lg font-black text-amber-800">{unmatchedCount}</div>
              </div>
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200">
                <div className="text-[10px] font-bold text-indigo-700 uppercase">{isPt ? "Aliases Lidos" : "Aliases Parsed"}</div>
                <div className="text-lg font-black text-indigo-800">{totalAliases}</div>
              </div>
            </div>

            {/* Merge vs Overwrite Mode Toggle */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="font-bold text-slate-700">
                  {isPt ? "Modo de Importação:" : "Import Mode:"}
                </span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-800">
                  <input
                    type="radio"
                    name="aliasImportMode"
                    value="MERGE"
                    checked={importMode === "MERGE"}
                    onChange={() => setImportMode("MERGE")}
                    className="accent-indigo-600"
                  />
                  <span>
                    {isPt
                      ? "Mesclar / Adicionar Novos (Mantém existentes, ignora células vazias)"
                      : "Merge / Add New (Keep existing, skip blank cells)"}
                  </span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-amber-800">
                  <input
                    type="radio"
                    name="aliasImportMode"
                    value="OVERWRITE"
                    checked={importMode === "OVERWRITE"}
                    onChange={() => setImportMode("OVERWRITE")}
                    className="accent-amber-600"
                  />
                  <span>
                    {isPt
                      ? "Substituir Aliases Existentes (Overwrite)"
                      : "Overwrite Existing Aliases"}
                  </span>
                </label>
              </div>
              {importMode === "OVERWRITE" && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">
                  {isPt ? "Atenção: substitui aliases dos produtos carregados" : "Caution: replaces aliases on matched rows"}
                </span>
              )}
            </div>

            {/* Mobile Alias Preview Cards (< 768px) */}
            <div className="md:hidden flex-1 min-h-0 overflow-y-auto space-y-2.5">
              {rows.map((r, idx) => (
                <div
                  key={`mob-ba-${idx}`}
                  className={`p-3 rounded-xl border space-y-2 text-xs ${
                    r.matched_product_id ? "border-slate-200 bg-white" : "border-amber-300 bg-amber-50/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 break-words">
                        #{r.row_number} • {r.raw_product_text}
                      </div>
                      <div className="text-[10px] text-slate-500">{r.match_type}</div>
                    </div>
                  </div>
                  {r.matched_product_id && r.match_type !== "MANUAL_MAP" ? (
                    <div className="p-2 rounded-lg bg-emerald-50/70 border border-emerald-200">
                      <div className="font-bold text-emerald-800">{r.matched_name}</div>
                      <div className="text-[10px] font-mono text-slate-500">{r.matched_sku} • {r.existing_alias_count} {isPt ? "existentes" : "existing"}</div>
                    </div>
                  ) : (
                    <PortalSelect
                      value={r.matched_product_id || ""}
                      onChange={(val) => handleMapProduct(idx, val)}
                      searchable={true}
                      menuMinWidth={260}
                      title={t("common.selectOption", "Select Product")}
                      options={[
                        { value: "", label: isPt ? "-- Selecionar Produto --" : "-- Select Product --" },
                        ...products.map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })),
                      ]}
                      className="w-full px-2.5 py-2 border border-amber-300 rounded-lg bg-white text-xs font-semibold text-slate-800"
                    />
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {!r.aliases || r.aliases.length === 0 ? (
                      <span className="text-slate-400 italic text-[11px]">
                        {importMode === "OVERWRITE" ? (isPt ? "Limpo (linha vazia)" : "Cleared (blank row)") : (isPt ? "Sem aliases (ignorado)" : "No aliases (skipped)")}
                      </span>
                    ) : (
                      r.aliases.map((al, aIdx) => (
                        <span
                          key={aIdx}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200"
                        >
                          <Link2 className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                          <span className="font-bold text-indigo-950">{al.warehouse_code}:</span>
                          <span>{al.external_code ? `${al.external_code} | ` : ""}{al.external_name}</span>
                        </span>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Preview Table (>= 768px) */}
            <div className="hidden md:block flex-1 min-h-0 overflow-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100 shadow-2xs">
                  <tr className="border-b border-slate-200 text-[10px] font-bold text-slate-600 uppercase">
                    <th className="py-2 px-3 w-10 text-center">#</th>
                    <th className="py-2 px-3 min-w-[200px]">{isPt ? "Detalhes do Produto Excel" : "Excel Product Details"}</th>
                    <th className="py-2 px-3 min-w-[220px]">{isPt ? "Produto Associado no Sistema" : "Matched System Product"}</th>
                    <th className="py-2 px-3 min-w-[280px]">{isPt ? "Aliases Encontrados por Armazém" : "Warehouse Aliases Found"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((r, idx) => (
                    <tr key={idx} className={r.matched_product_id ? "hover:bg-slate-50/50" : "bg-amber-50/40"}>
                      <td className="py-2 px-3 text-center font-mono text-slate-400">{r.row_number}</td>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-slate-800">{r.raw_product_text}</div>
                        <div className="text-[10px] text-slate-400 mt-0.5">{r.match_type}</div>
                      </td>
                      <td className="py-2 px-3">
                        {r.matched_product_id && r.match_type !== "MANUAL_MAP" ? (
                          <div>
                            <div className="font-bold text-emerald-700">{r.matched_name}</div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {r.matched_sku} • {r.existing_alias_count} {isPt ? "existentes" : "existing"}
                            </div>
                          </div>
                        ) : (
                          <PortalSelect
                            value={r.matched_product_id || ""}
                            onChange={(val) => handleMapProduct(idx, val)}
                            searchable={true}
                            menuMinWidth={280}
                            title={t("common.selectOption", "Select Product")}
                            options={[
                              { value: "", label: isPt ? "-- Selecionar Produto --" : "-- Select Product --" },
                              ...products.map((p) => ({ value: p.id, label: `${p.name} (${p.sku})` })),
                            ]}
                            className="w-full px-2 py-1 border border-amber-300 rounded-lg bg-white text-[11px] font-semibold text-slate-800"
                          />
                        )}
                      </td>
                      <td className="py-2 px-3">
                        {!r.aliases || r.aliases.length === 0 ? (
                          <span className="text-slate-400 italic text-[11px]">
                            {importMode === "OVERWRITE" ? (isPt ? "Limpo (linha vazia)" : "Cleared (blank row)") : (isPt ? "Sem aliases (ignorado)" : "No aliases (skipped)")}
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {r.aliases.map((al, aIdx) => (
                              <span
                                key={aIdx}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-800 border border-indigo-200"
                              >
                                <Link2 className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                <span className="font-bold text-indigo-950">{al.warehouse_code}:</span>
                                {al.external_code && (
                                  <span className="font-mono text-slate-600">{al.external_code} |</span>
                                )}
                                <span>{al.external_name}</span>
                              </span>
                            ))}
                          </div>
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
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 shrink-0">
          <button
            type="button"
            disabled={committing}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            {t("common.cancel", "Cancel")}
          </button>
          <button
            type="button"
            disabled={committing || !preview || matchedCount === 0}
            onClick={handleCommit}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>
              {committing
                ? isPt ? "A guardar..." : "Importing..."
                : isPt
                ? `Aplicar Aliases (${matchedCount} Produtos)`
                : `Import Aliases (${matchedCount} Products)`}
            </span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
