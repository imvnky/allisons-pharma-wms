import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { apiRequest } from "../services/api";
import { exportToCsv } from "../utils/exportUtils";
import ProductSearchSelect from "../components/ProductSearchSelect";
import ProductFormModal from "../components/ProductFormModal";
import {
  Ship,
  ArrowLeftRight,
  Plus,
  CheckCircle2,
  Truck,
  Calendar,
  Check,
  AlertCircle,
  X,
  Package,
  Clock,
  ArrowRight,
  ArrowLeft,
  Printer,
  FileSpreadsheet,
  Trash2,
  Plane,
  Eye,
  FileText,
  Lock
} from "lucide-react";

const createEmptyArrivalLine = () => ({
  product_id: "",
  sku: "",
  product_type: "Medicines",
  product_packaging: "",
  unit_of_measure: "",
  packaging: "",
  total_cartons: 0,
  total_units: 0,
  cartons_received: 0,
  units_received: 0,
  shortage_units: 0,
  batch_number: "",
  expiry_date: "",
  remarks: ""
});

const createEmptyTransferLine = () => ({
  product_id: "",
  sku: "",
  product_packaging: "",
  carton_packing: "",
  cartons_dispatched: 1,
  dispatched_qty: 0
});

export default function ShipmentsTransfersPage() {
  const { user, activeWarehouse } = useAuth();
  const { t } = useLanguage();
  const [tab, setTab] = useState("arrivals"); // 'arrivals' | 'transfers'
  const [viewMode, setViewMode] = useState("hub"); // 'hub' | 'add-arrival'
  const [arrivals, setArrivals] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  // Modals
  const [createTransferModal, setCreateTransferModal] = useState(false);
  const [viewTransferModal, setViewTransferModal] = useState(null);
  const [viewArrivalModal, setViewArrivalModal] = useState(null);
  const [showQuickAddModal, setShowQuickAddModal] = useState(false);

  // --- New Arrival Form State (Full-Page View) ---
  const [shipmentNumber, setShipmentNumber] = useState("");
  const [arrivalDate, setArrivalDate] = useState(new Date().toISOString().split("T")[0]);
  const [lotSize, setLotSize] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [freightType, setFreightType] = useState("CONTAINER"); // 'CONTAINER' or 'AIRLOT'
  const [containerOrAirlotNo, setContainerOrAirlotNo] = useState("");
  const [trackingBL, setTrackingBL] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [arrivalLines, setArrivalLines] = useState([createEmptyArrivalLine()]);

  // --- SCREENSHOT 1: New Transfer Form State ---
  const [destWarehouseId, setDestWarehouseId] = useState(2);
  const [transferDate, setTransferDate] = useState(new Date().toISOString().split("T")[0]);
  const [driverName, setDriverName] = useState("");
  const [vehiclePlate, setVehiclePlate] = useState("");
  const [transferNotes, setTransferNotes] = useState("");
  const [transferLines, setTransferLines] = useState([]);

  const [warehouseOptions, setWarehouseOptions] = useState([
    { id: 1, code: "MULEMBA", name: "Mulemba Warehouse (Luanda North)", city: "Luanda" },
    { id: 2, code: "PALANCA", name: "Palanca Warehouse (Luanda South)", city: "Luanda" },
    { id: 3, code: "LOBITO", name: "Lobito Warehouse (Benguela)", city: "Lobito" },
  ]);

  useEffect(() => {
    loadData();

    // Dynamically fetch active warehouses
    apiRequest("/admin/warehouses")
      .then((whs) => {
        if (whs && whs.length > 0) {
          setWarehouseOptions(whs);
          const other = whs.find((w) => w.id !== (activeWarehouse?.id || 1));
          if (other) setDestWarehouseId(other.id);
        }
      })
      .catch(console.warn);

    loadActiveProducts();
  }, [activeWarehouse, tab]);

  async function loadActiveProducts() {
    try {
      const p = await apiRequest("/products?include_inactive=false");
      setProducts(p || []);
      return p || [];
    } catch (err) {
      console.error("Failed to load active products:", err);
      return [];
    }
  }

  function computeLocalFallbackShipmentNumber(dateStr) {
    const yy = (dateStr || new Date().toISOString().split("T")[0]).slice(2, 4);
    const suffix = `/${yy}`;
    let maxSeq = 0;
    for (const a of arrivals) {
      const sNum = a.shipment_number || "";
      if (sNum.endsWith(suffix)) {
        const prefix = parseInt(sNum.split("/")[0], 10);
        if (!isNaN(prefix)) maxSeq = Math.max(maxSeq, prefix);
      }
    }
    return `${String(maxSeq + 1).padStart(2, "0")}${suffix}`;
  }

  async function fetchNextShipmentNumber(dateStr) {
    const fallback = computeLocalFallbackShipmentNumber(dateStr);
    setShipmentNumber(fallback);
    try {
      const query = dateStr ? `?arrival_date=${encodeURIComponent(dateStr)}` : "";
      const res = await apiRequest(`/shipments/arrivals/next-number${query}`);
      if (res?.shipment_number) {
        setShipmentNumber(res.shipment_number);
      }
    } catch (err) {
      console.warn("Could not fetch next shipment number, using local fallback:", err);
    }
  }

  function openAddArrivalPage() {
    const todayStr = new Date().toISOString().split("T")[0];
    setArrivalDate(todayStr);
    setLotSize("");
    setInvoiceNumber("");
    setFreightType("CONTAINER");
    setContainerOrAirlotNo("");
    setTrackingBL("");
    setSupplierName("");
    setArrivalLines([createEmptyArrivalLine()]);
    setViewMode("add-arrival");
    fetchNextShipmentNumber(todayStr);
    loadActiveProducts();
  }

  function openCreateTransferModal() {
    setTransferDate(new Date().toISOString().split("T")[0]);
    setDriverName("");
    setVehiclePlate("");
    setTransferNotes("");
    setTransferLines([createEmptyTransferLine()]);
    setCreateTransferModal(true);
    loadActiveProducts();
  }

  async function loadData() {
    setLoading(true);
    try {
      const [arr, trf] = await Promise.all([
        apiRequest("/shipments/arrivals"),
        apiRequest("/shipments/transfers")
      ]);
      setArrivals(arr || []);
      setTransfers(trf || []);
    } catch (err) {
      console.error("Failed to load shipments & transfers:", err);
    } finally {
      setLoading(false);
    }
  }

  // --- Dynamic Transfer Line Items Handlers ---
  function addTransferLine() {
    setTransferLines([...transferLines, createEmptyTransferLine()]);
  }

  function handleSelectTransferProduct(index, prod) {
    const updated = [...transferLines];
    if (!prod) {
      updated[index] = createEmptyTransferLine();
    } else {
      const packing = parseInt(prod.units_per_carton, 10) || 1;
      const cartons = parseInt(updated[index].cartons_dispatched, 10) || 0;
      updated[index] = {
        ...updated[index],
        product_id: prod.id,
        sku: prod.sku,
        product_packaging: prod.product_packaging || "",
        carton_packing: packing,
        dispatched_qty: cartons * packing
      };
    }
    setTransferLines(updated);
  }

  function updateTransferLine(index, field, value) {
    const updated = [...transferLines];
    const row = { ...updated[index], [field]: value };

    if (field === "cartons_dispatched") {
      const cartons = parseInt(value, 10) || 0;
      const packing = parseInt(row.carton_packing, 10) || 0;
      row.dispatched_qty = cartons * packing;
    }

    updated[index] = row;
    setTransferLines(updated);
  }

  function removeTransferLine(index) {
    if (transferLines.length === 1) return;
    setTransferLines(transferLines.filter((_, i) => i !== index));
  }

  // --- Dynamic Arrival Line Items Handlers ---
  function addArrivalLine() {
    setArrivalLines([...arrivalLines, createEmptyArrivalLine()]);
  }

  function buildLineFromProduct(prod, existingRow = {}) {
    const pkg = parseInt(prod.units_per_carton, 10) || 1;
    const isPromo = (prod.product_type || "Medicines") === "Promotional Articles";
    const totCtns = parseInt(existingRow.total_cartons, 10) || 0;
    const recCtns = parseInt(existingRow.cartons_received, 10) || 0;
    const totalUnits = totCtns * pkg;
    const unitsRec = recCtns * pkg;
    return {
      ...existingRow,
      product_id: prod.id,
      sku: prod.sku || "",
      product_type: prod.product_type || "Medicines",
      product_packaging: prod.product_packaging || "",
      unit_of_measure: prod.unit_of_measure || "",
      packaging: pkg,
      total_cartons: totCtns,
      total_units: totalUnits,
      cartons_received: recCtns,
      units_received: unitsRec,
      shortage_units: Math.max(0, totalUnits - unitsRec),
      batch_number: isPromo ? "" : (existingRow.batch_number || ""),
      expiry_date: isPromo ? "" : (existingRow.expiry_date || ""),
      remarks: existingRow.remarks || ""
    };
  }

  function handleSelectArrivalProduct(index, prod) {
    const updated = [...arrivalLines];
    if (!prod) {
      updated[index] = createEmptyArrivalLine();
    } else {
      updated[index] = buildLineFromProduct(prod, updated[index]);
    }
    setArrivalLines(updated);
  }

  function updateArrivalLine(index, field, value) {
    const updated = [...arrivalLines];
    const row = { ...updated[index], [field]: value };

    // Packaging stays strictly locked to selected product master ratio
    const pkg = parseInt(row.packaging, 10) || 0;
    const totCtns = parseInt(row.total_cartons, 10) || 0;
    const recCtns = parseInt(row.cartons_received, 10) || 0;

    row.total_units = totCtns * pkg;
    row.units_received = recCtns * pkg;
    row.shortage_units = Math.max(0, row.total_units - row.units_received);

    updated[index] = row;
    setArrivalLines(updated);
  }

  function removeArrivalLine(index) {
    if (arrivalLines.length === 1) return;
    setArrivalLines(arrivalLines.filter((_, i) => i !== index));
  }

  // Arrival Live Totals
  const totalManifestCartons = arrivalLines.reduce((s, r) => s + (parseInt(r.total_cartons, 10) || 0), 0);
  const totalManifestUnits = arrivalLines.reduce((s, r) => s + (parseInt(r.total_units, 10) || 0), 0);
  const totalReceivedCartons = arrivalLines.reduce((s, r) => s + (parseInt(r.cartons_received, 10) || 0), 0);
  const totalReceivedUnits = arrivalLines.reduce((s, r) => s + (parseInt(r.units_received, 10) || 0), 0);
  const totalShortageUnits = arrivalLines.reduce((s, r) => s + (parseInt(r.shortage_units, 10) || 0), 0);

  // Transfer Live Totals
  const totalTransferCartons = transferLines.reduce((s, r) => s + (parseInt(r.cartons_dispatched, 10) || 0), 0);
  const totalTransferUnits = transferLines.reduce((s, r) => s + (parseInt(r.dispatched_qty, 10) || 0), 0);

  // --- Submissions ---
  async function handleAddArrival(e) {
    e.preventDefault();

    const validLines = arrivalLines.filter((l) => l.product_id);
    if (validLines.length === 0) {
      alert(t("shipments.validationSelectProduct", "Please search and select at least one product."));
      return;
    }

    for (let i = 0; i < validLines.length; i++) {
      const line = validLines[i];
      const totCtns = parseInt(line.total_cartons, 10) || 0;
      const recCtns = parseInt(line.cartons_received, 10) || 0;
      if (totCtns <= 0 && recCtns <= 0) {
        alert(
          t(
            "shipments.validationQtyRequired",
            `Row ${i + 1}: Please enter Expected or Received carton quantity greater than 0.`,
            { row: i + 1 }
          )
        );
        return;
      }
      const isMedicine = (line.product_type || "Medicines") !== "Promotional Articles";
      if (isMedicine) {
        if (!line.batch_number || !line.batch_number.trim()) {
          alert(
            t(
              "shipments.validationBatchRequired",
              `Row ${i + 1}: Batch number is mandatory for medicines.`,
              { row: i + 1 }
            )
          );
          return;
        }
        if (!line.expiry_date) {
          alert(
            t(
              "shipments.validationExpiryRequired",
              `Row ${i + 1}: Expiry date is mandatory for medicines.`,
              { row: i + 1 }
            )
          );
          return;
        }
      }
    }

    try {
      const payload = {
        warehouse_id: activeWarehouse?.id || warehouseOptions[0]?.id,
        shipment_number: shipmentNumber,
        arrival_date: arrivalDate,
        lot_size: lotSize,
        invoice_number: invoiceNumber,
        freight_type: freightType,
        container_number: containerOrAirlotNo,
        tracking_bl_number: trackingBL,
        supplier_name: supplierName,
        received_date: arrivalDate,
        arrival_type: freightType === "CONTAINER" ? "SEA_SHIPMENT" : "AIR_FREIGHT",
        items: validLines.map((line) => {
          const isMedicine = (line.product_type || "Medicines") !== "Promotional Articles";
          return {
            product_id: parseInt(line.product_id, 10),
            packaging: parseInt(line.packaging, 10) || 1,
            total_cartons: parseInt(line.total_cartons, 10) || 0,
            total_units: parseInt(line.total_units, 10) || 0,
            cartons_received: parseInt(line.cartons_received, 10) || 0,
            units_received: parseInt(line.units_received, 10) || 0,
            shortage_units: parseInt(line.shortage_units, 10) || 0,
            batch_number: isMedicine ? line.batch_number.trim() : (line.batch_number || "").trim(),
            expiry_date: isMedicine ? line.expiry_date : null,
            remarks: line.remarks || ""
          };
        })
      };

      const res = await apiRequest("/shipments/arrivals", "POST", payload);
      alert(`Shipment Arrival [${res.shipment_number || shipmentNumber}] logged into warehouse stock!`);
      setViewMode("hub");
      loadData();
    } catch (err) {
      alert("Error adding arrival: " + err.message);
    }
  }

  async function handleCreateTransfer(e) {
    e.preventDefault();
    const validLines = transferLines.filter((l) => l.product_id);
    if (validLines.length === 0) {
      alert(t("shipments.validationSelectProduct", "Please search and select at least one product."));
      return;
    }

    try {
      const payload = {
        warehouse_id: activeWarehouse?.id || warehouseOptions[0]?.id,
        to_warehouse_id: parseInt(destWarehouseId, 10),
        transfer_date: transferDate,
        driver_name: driverName,
        vehicle_plate: vehiclePlate,
        notes: transferNotes,
        items: validLines.map((line) => ({
          product_id: parseInt(line.product_id, 10),
          carton_packing: parseInt(line.carton_packing, 10) || 1,
          cartons_dispatched: parseInt(line.cartons_dispatched, 10) || 0,
          dispatched_qty: parseInt(line.dispatched_qty, 10) || 0,
          batch_number: "BAT-TRF"
        }))
      };

      const res = await apiRequest("/shipments/transfers", "POST", payload);
      alert(`Transfer [${res.transfer_number}] dispatched successfully! Opening Printable Transfer Note.`);
      setCreateTransferModal(false);
      await loadData();

      // Open printable Transfer Paper immediately
      const destWh = warehouseOptions.find((w) => w.id === parseInt(destWarehouseId, 10));
      const newlyCreated = {
        transfer_number: res.transfer_number,
        transfer_date: transferDate,
        from_warehouse_name: activeWarehouse?.name || "Mulemba Warehouse (Luanda North)",
        to_warehouse_name: destWh?.name || "Lobito Warehouse (Benguela)",
        driver_name: driverName,
        vehicle_plate: vehiclePlate,
        notes: transferNotes,
        total_cartons: totalTransferCartons,
        total_units: totalTransferUnits,
        items: validLines.map((line) => {
          const prod = products.find((p) => p.id === parseInt(line.product_id, 10));
          return {
            product_name: prod?.name || "Pharmaceutical Item",
            sku: prod?.sku || "MED-SKU",
            carton_packing: line.carton_packing,
            cartons_dispatched: line.cartons_dispatched,
            dispatched_qty: line.dispatched_qty
          };
        })
      };
      setViewTransferModal(newlyCreated);
    } catch (err) {
      alert("Error creating transfer: " + err.message);
    }
  }

  async function handleApproveTransfer(transferId) {
    if (!confirm("Confirm physical receipt of stock and approve this transfer into your warehouse?")) return;
    try {
      await apiRequest(`/shipments/transfers/${transferId}/approve`, "POST");
      alert("Transfer approved! Stock auto-added to your Arrivals column.");
      loadData();
    } catch (err) {
      alert("Approval error: " + err.message);
    }
  }

  // --- Excel Exporters ---
  function exportArrivalManifestToExcel(arr) {
    const filename = `Shipment_Arrival_${(arr.shipment_number || "ARR").replace("/", "_")}_${arr.received_date}.csv`;
    const headers = [
      "Shipment Number",
      "Arrival Date",
      "Invoice Number",
      "Freight Mode",
      "Container / Airlot #",
      "BL / AWB #",
      "Supplier / Port",
      "Sr No",
      "Product Name",
      "SKU",
      "Packaging (Units/Ctn)",
      "Total Cartons",
      "Total Units",
      "Received Cartons",
      "Received Units",
      "Shortage Units",
      "Lot / Batch #",
      "Expiry Date",
      "Remarks"
    ];

    const rows = (arr.items || []).map((it, idx) => [
      arr.shipment_number || arr.arrival_number,
      arr.received_date,
      arr.invoice_number,
      arr.freight_type || arr.arrival_type,
      arr.container_number,
      arr.tracking_bl_number,
      arr.supplier_name,
      idx + 1,
      it.product_name,
      it.sku,
      it.packaging,
      it.total_cartons,
      it.total_units,
      it.cartons_received,
      it.units_received,
      it.shortage_units,
      it.batch_number,
      it.expiry_date,
      it.remarks || ""
    ]);

    exportToCsv(filename, headers, rows);
  }

  async function handleProductCreated(newProd) {
    // Immediately inject into local catalog state so search works instantaneously
    setProducts((prev) => {
      const exists = prev.some((p) => p.id === newProd.id);
      const next = exists ? prev.map((p) => (p.id === newProd.id ? newProd : p)) : [newProd, ...prev];
      return next.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    });

    // Also auto-assign to first empty arrival row (or append a new row if all have products)
    setArrivalLines((prev) => {
      const emptyIdx = prev.findIndex((row) => !row.product_id);
      if (emptyIdx !== -1) {
        const next = [...prev];
        next[emptyIdx] = buildLineFromProduct(newProd, next[emptyIdx]);
        return next;
      }
      return [...prev, buildLineFromProduct(newProd, createEmptyArrivalLine())];
    });

    // Background sync from server catalog
    loadActiveProducts();
  }

  function exportTransferManifestToExcel(trf) {
    const filename = `Transfer_Note_${trf.transfer_number}_${trf.transfer_date}.csv`;
    const headers = [
      "Transfer Number",
      "Transfer Date",
      "From Warehouse",
      "To Warehouse",
      "Driver Name",
      "Vehicle Plate",
      "Sr No",
      "Product Name",
      "SKU",
      "Carton Packing",
      "Quantity of Cartons",
      "Units (Cartons x Packing)",
      "Status"
    ];

    const rows = (trf.items || []).map((it, idx) => [
      trf.transfer_number,
      trf.transfer_date,
      trf.from_warehouse_name,
      trf.to_warehouse_name,
      trf.driver_name,
      trf.vehicle_plate,
      idx + 1,
      it.product_name,
      it.sku,
      it.carton_packing,
      it.cartons_dispatched,
      it.dispatched_qty,
      trf.status
    ]);

    exportToCsv(filename, headers, rows);
  }

  // Helper to extract clean branch name in CAPS for bold header
  function extractDestinationBranch(fullName) {
    if (!fullName) return "BRANCH";
    const upper = fullName.toUpperCase();
    if (upper.includes("LOBITO")) return "LOBITO";
    if (upper.includes("PALANCA")) return "PALANCA";
    if (upper.includes("MULEMBA")) return "MULEMBA";
    return fullName.replace(/\(.*?\)/g, "").trim().toUpperCase();
  }

  return (
    <div className="p-6 lg:p-8 space-y-6 max-w-[1600px] mx-auto font-sans">
      {viewMode === "hub" && (
      <>
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
              <Ship className="w-5 h-5 text-indigo-600" />
              <span>{t("shipments.title", "Arrival & Transfer Hub")}</span>
            </h1>
            <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
              {activeWarehouse?.name || "Mulemba Distribution HQ"}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {t("shipments.subtitle", "Port container & airlot verification, Bill of Lading (BL) customs clearance, and inter-branch logistics.")}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={openAddArrivalPage}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t("shipments.addArrival", "+ Add Shipment Arrival")}</span>
          </button>
          <button
            onClick={openCreateTransferModal}
            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{t("shipments.createTransfer", "+ Create Transfer")}</span>
          </button>
        </div>
      </div>

      {/* 4 PaceUI KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bento-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{t("shipments.kpiInwardShipments", "Inward Shipments")}</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{arrivals.length}</div>
            <div className="text-[11px] font-semibold text-emerald-600 mt-0.5 flex items-center gap-1">
              <span>● {t("shipments.kpiContainersLogged", "Containers & Airlots Logged")}</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600">
            <Ship className="w-5 h-5" />
          </div>
        </div>

        <div className="bento-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{t("shipments.kpiInboundCargo", "Inbound Cargo Units")}</div>
            <div className="text-2xl font-black text-slate-900 mt-1">
              {arrivals.reduce((sum, a) => sum + (a.total_units || 0), 0).toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-slate-500 mt-0.5">
              {t("shipments.kpiInboundCargoDesc", "Across all verified sea & air manifests")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
            <Package className="w-5 h-5" />
          </div>
        </div>

        <div className="bento-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{t("shipments.kpiBranchTransfers", "Branch Transfers")}</div>
            <div className="text-2xl font-black text-slate-900 mt-1">{transfers.length}</div>
            <div className="text-[11px] font-semibold text-indigo-600 mt-0.5">
              {transfers.filter((t) => t.status === "IN_TRANSIT").length} {t("shipments.statusTransit", "In Transit")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-amber-600">
            <Truck className="w-5 h-5" />
          </div>
        </div>

        <div className="bento-card p-4 flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{t("shipments.kpiShortages", "Unloaded Shortages")}</div>
            <div className="text-2xl font-black text-rose-600 mt-1">
              {arrivals.reduce((sum, a) => sum + (a.total_shortage_units || 0), 0).toLocaleString()}
            </div>
            <div className="text-[11px] font-semibold text-rose-500 mt-0.5">
              {t("shipments.kpiShortagesDesc", "Units short from manifest")}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center text-rose-600">
            <AlertCircle className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Tabs as PaceUI Pills */}
      <div className="flex items-center justify-between">
        <div className="flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold shadow-2xs">
          <button
            onClick={() => setTab("arrivals")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${tab === "arrivals"
              ? "bg-white text-indigo-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Ship className="w-3.5 h-3.5" />
            <span>{t("shipments.tabArrivals", "Shipment Arrivals Manifests")} ({arrivals.length})</span>
          </button>
          <button
            onClick={() => setTab("transfers")}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${tab === "transfers"
              ? "bg-white text-indigo-700 shadow-2xs font-bold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>{t("shipments.tabTransfers", "Inter-Warehouse Transfers & Notes")} ({transfers.length})</span>
          </button>
        </div>
      </div>

      {/* ================= TAB 1: ARRIVALS ================= */}
      {tab === "arrivals" && (
        <div className="bento-card overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Ship className="w-4 h-4 text-emerald-600" />
                <span>{t("shipments.arrivalsTitle", "Verified Sea & Air Shipment Arrivals")}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {t("shipments.arrivalsSubtitle", "Official cargo manifests with expected vs received cartons and automatic shortage calculations.")}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">{t("shipments.colsArrivals.shipmentNo", "Shipment #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.arrivalDate", "Arrival Date")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.invoiceNo", "Invoice #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.modeNumber", "Mode & Number")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.blAwb", "BL / AWB #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsArrivals.supplierPort", "Supplier / Port")}</th>
                  <th className="py-3 px-4 text-right">{t("common.cartons", "Total Cartons")}</th>
                  <th className="py-3 px-4 text-right">{t("shipments.colsArrivals.receivedUnits", "Received Units")}</th>
                  <th className="py-3 px-4 text-right">{t("shipments.colsArrivals.shortage", "Shortage")}</th>
                  <th className="py-3 px-4 text-center">{t("common.status", "Status")}</th>
                  <th className="py-3 px-4 text-right">{t("common.actions", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {arrivals.length === 0 ? (
                  <tr>
                    <td colSpan="11" className="py-8 text-center text-slate-400">
                      {t("shipments.noArrivals", "No shipment arrivals recorded yet. Click \"Add Shipment Arrival\" to log new cargo.")}
                    </td>
                  </tr>
                ) : (
                  arrivals.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-indigo-700">
                        {a.shipment_number || a.arrival_number}
                      </td>
                      <td className="py-3 px-4 text-slate-700 font-mono">{a.received_date}</td>
                      <td className="py-3 px-4 font-mono text-slate-800">{a.invoice_number || "INV-N/A"}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          {a.freight_type === "AIRLOT" ? (
                            <span className="p-1 rounded-md bg-sky-50 text-sky-700 border border-sky-200">
                              <Plane className="w-3 h-3" />
                            </span>
                          ) : (
                            <span className="p-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Ship className="w-3 h-3" />
                            </span>
                          )}
                          <span className="font-mono text-slate-900 font-semibold">
                            {a.container_number || "N/A"}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600">{a.tracking_bl_number}</td>
                      <td className="py-3 px-4 text-slate-700">{a.supplier_name}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900">
                        {a.total_cartons?.toLocaleString() || 0} ctns
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-700">
                        {a.total_units?.toLocaleString() || 0}
                      </td>
                      <td className="py-3 px-4 text-right font-mono">
                        {(a.total_shortage_units || 0) > 0 ? (
                          <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-bold">
                            -{a.total_shortage_units.toLocaleString()} units
                          </span>
                        ) : (
                          <span className="text-slate-400 font-medium">0</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                          {a.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewArrivalModal(a)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50/50 cursor-pointer"
                            title="View Full Arrival Manifest"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => exportArrivalManifestToExcel(a)}
                            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-emerald-600 hover:bg-emerald-50/50 cursor-pointer"
                            title="Export Manifest to Excel"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================= TAB 2: TRANSFERS ================= */}
      {tab === "transfers" && (
        <div className="bento-card overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Truck className="w-4 h-4 text-indigo-600" />
                <span>{t("shipments.transfersTitle", "Inter-Warehouse Consignments & Transfer Notes")}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {t("shipments.transfersSubtitle", "Logistics transfers between Luanda (Mulemba, Palanca) and Benguela (Lobito) with physical portrait transfer notes.")}
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-600 font-bold uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4">{t("shipments.colsTransfers.trn", "Transfer Note #")}</th>
                  <th className="py-3 px-4">{t("shipments.colsTransfers.date", "Initiation Date")}</th>
                  <th className="py-3 px-4">{t("shipments.colsTransfers.route", "Route")}</th>
                  <th className="py-3 px-4">{t("shipments.colsTransfers.driverVehicle", "Driver & Vehicle")}</th>
                  <th className="py-3 px-4 text-center">{t("common.items", "Items")}</th>
                  <th className="py-3 px-4 text-right">{t("common.cartons", "Total Cartons")}</th>
                  <th className="py-3 px-4 text-right">{t("shipments.colsTransfers.totalUnits", "Total Units")}</th>
                  <th className="py-3 px-4 text-center">{t("common.status", "Status")}</th>
                  <th className="py-3 px-4 text-right">{t("common.actions", "Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan="9" className="py-8 text-center text-slate-400">
                      {t("shipments.noTransfers", "No inter-warehouse transfers recorded yet. Click \"Create Transfer\" to dispatch stock.")}
                    </td>
                  </tr>
                ) : (
                  transfers.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50/60 transition-colors">
                      <td className="py-3 px-4 font-mono font-bold text-indigo-700">
                        {t.transfer_number}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-700">{t.transfer_date}</td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          <span>{t.from_warehouse_name.split(" ")[0]}</span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span className="text-indigo-600">{t.to_warehouse_name.split(" ")[0]}</span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        <div>{t.driver_name}</div>
                        <div className="text-[10px] font-mono text-slate-400">{t.vehicle_plate}</div>
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {t.items?.length || 0} medicines
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-slate-800">
                        {t.total_cartons?.toLocaleString() || 0} ctns
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-indigo-700">
                        {t.total_units?.toLocaleString() || 0}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${t.status === "APPROVED"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-amber-50 text-amber-700 border-amber-200"
                            }`}
                        >
                          {t.status === "APPROVED" ? "Delivered & Approved" : "In Transit"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setViewTransferModal(t)}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/50 flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                            title="Print Physical Transfer Paper (Portrait)"
                          >
                            <Printer className="w-3 h-3 text-indigo-600" />
                            <span>{t("common.printNote", "Print Note")}</span>
                          </button>
                          {t.is_incoming && t.status === "IN_TRANSIT" && (
                            <button
                              onClick={() => handleApproveTransfer(t.id)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 text-[11px] font-bold shadow-2xs cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>{t("common.approve", "Approve")}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </>
      )}

      {/* ================= FULL PAGE VIEW: ADD SHIPMENT ARRIVAL ================= */}
      {viewMode === "add-arrival" && (
        <div className="space-y-6 animate-fadeIn">
          {/* Top Full-Page Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/90 pb-4">
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setViewMode("hub")}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-800 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t("shipments.backToHub", "Back to Shipments & Transfers")}</span>
              </button>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
                  <Ship className="w-5 h-5 text-emerald-600" />
                  <span>{t("shipments.modalArrival.title", "Add Shipment Arrival")}</span>
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold border border-indigo-200">
                  {activeWarehouse?.name || "Mulemba Distribution HQ"}
                </span>
                {shipmentNumber && (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-mono font-bold border border-emerald-200">
                    #{shipmentNumber}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                {t("shipments.modalArrival.subtitle", "Log incoming pharmaceutical cargo manifest with expected vs received quantities.")}
              </p>
            </div>
          </div>

          <form onSubmit={handleAddArrival} className="space-y-5 text-xs">
            {/* Row 1: Shipment # / Year (Strictly Read-Only Auto-Generated) & Arrival Date & Lot Size & Invoice # */}
            <div className="bento-card p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-slate-700 font-bold mb-1 flex items-center justify-between">
                    <span>{t("shipments.modalArrival.shipmentNumYear", "Number / Year Of Shipment")}</span>
                    <span className="text-[10px] font-semibold text-indigo-600 flex items-center gap-0.5">
                      <Lock className="w-2.5 h-2.5" />
                      {t("shipments.modalArrival.autoBadge", "Auto")}
                    </span>
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={shipmentNumber}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-slate-100 text-slate-700 font-mono font-bold text-xs cursor-not-allowed select-all"
                    title={t("shipments.modalArrival.autoGeneratedTooltip", "Auto-generated sequence (Read-only)")}
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalArrival.arrivalDate", "Arrival Date")}</label>
                  <input
                    type="date"
                    required
                    value={arrivalDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      setArrivalDate(val);
                      fetchNextShipmentNumber(val);
                    }}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalArrival.lotSize", "Lot Size")}</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. 1,500 Cartons / 20 Pallets"
                    value={lotSize}
                    onChange={(e) => setLotSize(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalArrival.invoiceNumber", "Invoice Number")}</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. INV-2026-8812"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>
              </div>

              {/* Row 2: Freight Mode (Container vs Airlot) & Number & BL # */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalArrival.freightType", "Freight Type")}</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setFreightType("CONTAINER")}
                      className={`flex-1 py-2 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1 border transition-colors cursor-pointer ${freightType === "CONTAINER"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-300 shadow-2xs"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                        }`}
                    >
                      <Ship className="w-3.5 h-3.5" />
                      <span>{t("shipments.modalArrival.containerSea", "Container (Sea)")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFreightType("AIRLOT")}
                      className={`flex-1 py-2 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1 border transition-colors cursor-pointer ${freightType === "AIRLOT"
                        ? "bg-sky-50 text-sky-700 border-sky-300 shadow-2xs"
                        : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                        }`}
                    >
                      <Plane className="w-3.5 h-3.5" />
                      <span>{t("shipments.modalArrival.airlotAir", "Airlot (Air)")}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {freightType === "CONTAINER"
                      ? t("shipments.modalArrival.containerNumber", "Container Number")
                      : t("shipments.modalArrival.airlotNumber", "Airlot Number")}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={freightType === "CONTAINER" ? "MSKU-908124-7" : "AWB-074-88912"}
                    value={containerOrAirlotNo}
                    onChange={(e) => setContainerOrAirlotNo(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalArrival.blAwbNo", "BL / AWB Number")}</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. MEDU-782194"
                    value={trackingBL}
                    onChange={(e) => setTrackingBL(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Row 3: Multi-product Line Items Full-Width Card */}
            <div className="bento-card p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {t("shipments.modalArrival.cargoProducts", `Cargo Manifest Products (${arrivalLines.length} line items)`, { count: arrivalLines.length })}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t("shipments.modalArrival.cargoHelp", "Type to search products. Packaging details auto-populate as read-only; Batch & Expiry are mandatory for Medicines.")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {user?.role?.code === "SUPER_ADMIN" && (
                    <button
                      type="button"
                      onClick={() => setShowQuickAddModal(true)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 font-bold flex items-center gap-1.5 cursor-pointer"
                      title={t("shipments.modalArrival.registerSkuSubtitle", "Register an uncataloged product on the spot")}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t("shipments.modalArrival.registerSku", "+ Register New SKU")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addArrivalLine}
                    className="px-3 py-1.5 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("shipments.modalArrival.addRow", "Add Product Row")}</span>
                  </button>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse min-w-[1150px]">
                  <thead className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3 min-w-[260px]">{t("products.cols.name", "Product")}</th>
                      <th className="py-2.5 px-2.5 min-w-[170px]">{t("shipments.modalArrival.productSpecs", "SKU & Packaging (Locked)")}</th>
                      <th className="py-2.5 px-2 text-center w-20">{t("shipments.modalArrival.unitsPerCtn", "Units/Ctn")}</th>
                      <th className="py-2.5 px-2 text-right w-20">{t("common.cartons", "Total Ctns")}</th>
                      <th className="py-2.5 px-2 text-right w-20">{t("common.units", "Total Units")}</th>
                      <th className="py-2.5 px-2 text-right w-20">{t("shipments.modalArrival.recvCtns", "Recv Ctns")}</th>
                      <th className="py-2.5 px-2 text-right w-20">{t("shipments.modalArrival.recvUnits", "Recv Units")}</th>
                      <th className="py-2.5 px-2 text-right text-rose-600 w-20">{t("shipments.colsArrivals.shortage", "Shortage")}</th>
                      <th className="py-2.5 px-2 min-w-[115px]">
                        {t("alerts.colsExpiry.batchNo", "Lot / Batch")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2 min-w-[130px]">
                        {t("alerts.colsExpiry.expiryDate", "Expiry")} <span className="text-rose-500">*</span>
                      </th>
                      <th className="py-2.5 px-2 min-w-[140px]">{t("common.remarks", "Remarks")}</th>
                      <th className="py-2.5 px-2 text-center w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {arrivalLines.map((line, idx) => {
                      const hasProduct = Boolean(line.product_id);
                      const isMedicine = !hasProduct || (line.product_type || "Medicines") !== "Promotional Articles";

                      return (
                        <tr key={idx} className="hover:bg-slate-50/50 align-top">
                          <td className="py-2 px-3 min-w-[260px]">
                            <ProductSearchSelect
                              products={products}
                              value={line.product_id}
                              onChange={(prod) => handleSelectArrivalProduct(idx, prod)}
                            />
                          </td>
                          <td className="py-2 px-2.5 min-w-[170px]">
                            {hasProduct ? (
                              <div className="px-2 py-1 rounded-lg bg-slate-100 border border-slate-200/80 text-[10px] space-y-0.5 cursor-not-allowed select-none">
                                <div className="flex items-center justify-between gap-1">
                                  <span className="font-mono font-bold text-indigo-700">{line.sku}</span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold border ${
                                      isMedicine
                                        ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                        : "bg-amber-50 text-amber-700 border-amber-200"
                                    }`}
                                  >
                                    {isMedicine
                                      ? t("products.medicines", "Medicine")
                                      : t("products.promoArticles", "Promo")}
                                  </span>
                                </div>
                                <div className="text-slate-600 truncate">
                                  {line.product_packaging || line.unit_of_measure || "—"}
                                </div>
                              </div>
                            ) : (
                              <div className="px-2 py-1.5 rounded-lg bg-slate-50 border border-dashed border-slate-200 text-[10px] text-slate-400">
                                {t("shipments.modalArrival.selectProductAuto", "Auto-populated on select")}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-center">
                            <input
                              type="text"
                              readOnly
                              disabled
                              value={hasProduct ? line.packaging : "—"}
                              className="w-16 px-1.5 py-1.5 border border-slate-200 rounded-lg text-center font-mono font-bold bg-slate-100 text-slate-600 cursor-not-allowed"
                              title={t("shipments.modalArrival.packagingLockedTooltip", "Auto-populated from Product Master (Non-editable)")}
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min="0"
                              disabled={!hasProduct}
                              value={line.total_cartons}
                              onChange={(e) => updateArrivalLine(idx, "total_cartons", e.target.value)}
                              className="w-18 px-2 py-1.5 border border-slate-200 rounded-lg text-right font-mono font-bold bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-slate-800 pt-3">
                            {line.total_units?.toLocaleString() || 0}
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min="0"
                              disabled={!hasProduct}
                              value={line.cartons_received}
                              onChange={(e) => updateArrivalLine(idx, "cartons_received", e.target.value)}
                              className="w-18 px-2 py-1.5 border border-slate-200 rounded-lg text-right font-mono font-bold text-emerald-700 bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold text-emerald-700 pt-3">
                            {line.units_received?.toLocaleString() || 0}
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-bold pt-3">
                            {(line.shortage_units || 0) > 0 ? (
                              <span className="text-rose-600">-{line.shortage_units}</span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-2 px-2 min-w-[115px]">
                            {isMedicine ? (
                              <input
                                type="text"
                                required={hasProduct && isMedicine}
                                disabled={!hasProduct}
                                placeholder="e.g. BAT-26-01"
                                value={line.batch_number}
                                onChange={(e) => updateArrivalLine(idx, "batch_number", e.target.value)}
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px] bg-white disabled:bg-slate-50"
                              />
                            ) : (
                              <span className="inline-block px-2 py-1.5 text-[10px] font-semibold text-slate-400 bg-slate-50 border border-slate-200 rounded-lg w-full text-center">
                                N/A
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 min-w-[130px]">
                            {isMedicine ? (
                              <input
                                type="date"
                                required={hasProduct && isMedicine}
                                disabled={!hasProduct}
                                value={line.expiry_date}
                                onChange={(e) => updateArrivalLine(idx, "expiry_date", e.target.value)}
                                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px] bg-white disabled:bg-slate-50"
                              />
                            ) : (
                              <span className="inline-block px-2 py-1.5 text-[10px] font-semibold text-slate-400 bg-slate-50 border border-slate-200 rounded-lg w-full text-center">
                                N/A
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 min-w-[140px]">
                            <input
                              type="text"
                              placeholder={t("common.remarks", "Remarks")}
                              value={line.remarks}
                              onChange={(e) => updateArrivalLine(idx, "remarks", e.target.value)}
                              className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-[11px] bg-white"
                            />
                          </td>
                          <td className="py-2 px-2 text-center pt-2.5">
                            {arrivalLines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeArrivalLine(idx)}
                                className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Below Totals Summary Strip */}
              <div className="bg-slate-100 p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs font-bold text-slate-800">
                <div className="flex items-center gap-4">
                  <span>{t("shipments.modalArrival.summaryTotals", "Summary Totals:")}</span>
                  <span className="font-mono text-slate-900">
                    {t("shipments.modalTransfer.totalCartonsLabel", "Total Cartons:")}{" "}
                    <span className="text-indigo-600">{totalManifestCartons} {t("shipments.modalArrival.manifested", "Manifested")}</span> /{" "}
                    <span className="text-emerald-700">{totalReceivedCartons} {t("shipments.modalArrival.received", "Received")}</span>
                  </span>
                  <span className="font-mono text-slate-900">
                    {t("shipments.modalTransfer.totalUnitsLabel", "Total Units:")}{" "}
                    <span className="text-indigo-600">{totalManifestUnits.toLocaleString()}</span> /{" "}
                    <span className="text-emerald-700">{totalReceivedUnits.toLocaleString()}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-slate-600">{t("shipments.modalArrival.netShortage", "Net Shortage:")}</span>
                  <span
                    className={`px-2.5 py-1 rounded-full font-mono text-xs ${totalShortageUnits > 0
                      ? "bg-rose-100 text-rose-800 border border-rose-300 font-black"
                      : "bg-emerald-100 text-emerald-800 border border-emerald-300"
                      }`}
                  >
                    {totalShortageUnits > 0
                      ? `-${totalShortageUnits.toLocaleString()} ${t("common.units", "Units")}`
                      : `0 ${t("shipments.colsArrivals.shortage", "Shortage")}`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setViewMode("hub")}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                {t("common.cancel", "Cancel")}
              </button>
              <button
                type="submit"
                className="px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                <span>{t("shipments.modalArrival.saveArrivalBtn", "Log Shipment Arrival")}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= MODAL 2: CREATE TRANSFER (SCREENSHOT 1) ================= */}
      {createTransferModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bento-card max-w-2xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-indigo-600" />
                  <span>{t("shipments.modalTransfer.title", "Dispatch Inter-Warehouse Transfer")}</span>
                </h3>
                <p className="text-xs text-slate-500">
                  {t("shipments.modalTransfer.subtitle", "Select destination branch, initiation date, and multiple pharmaceutical products with carton quantities.")}
                </p>
              </div>
              <button onClick={() => setCreateTransferModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTransfer} className="space-y-4 text-xs">
              {/* Destination Warehouse & Initiation Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalTransfer.destWarehouse", "Destination Warehouse")}</label>
                  <select
                    value={destWarehouseId}
                    onChange={(e) => setDestWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
                  >
                    {warehouseOptions
                      .filter((w) => w.id !== (activeWarehouse?.id || 1))
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    {t("shipments.modalTransfer.transferDate", "Transfer Initiation Date")}
                  </label>
                  <input
                    type="date"
                    required
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Driver Name & Vehicle Plate */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalTransfer.driverName", "Driver Name")}</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Pedro Manuel"
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalTransfer.vehiclePlate", "Vehicle Plate")}</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. LD-44-91-AM"
                    value={vehiclePlate}
                    onChange={(e) => setVehiclePlate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white font-mono text-xs font-semibold"
                  />
                </div>
              </div>

              {/* Multi-product Line Items (Screenshot 1 requirement) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-slate-700 font-bold text-xs">
                    Products to Transfer ({transferLines.length} line items)
                  </label>
                  <button
                    type="button"
                    onClick={addTransferLine}
                    className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t("shipments.modalTransfer.addProductLine", "Add Product")}</span>
                  </button>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-slate-600 font-bold">
                      <tr>
                        <th className="py-2 px-3">{t("products.cols.name", "Product")}</th>
                        <th className="py-2 px-3 text-center">{t("shipments.modalTransfer.cartonPacking", "Carton Packing")}</th>
                        <th className="py-2 px-3 text-right">{t("shipments.modalTransfer.quantityCartons", "Quantity of Cartons")}</th>
                        <th className="py-2 px-3 text-right">{t("shipments.modalTransfer.unitsFormula", "Units (Carton Qty × Packing)")}</th>
                        <th className="py-2 px-2 text-center"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {transferLines.map((line, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 min-w-[230px]">
                            <ProductSearchSelect
                              products={products}
                              value={line.product_id}
                              onChange={(prod) => handleSelectTransferProduct(idx, prod)}
                            />
                          </td>
                          <td className="py-2 px-3 text-center">
                            <input
                              type="text"
                              readOnly
                              disabled
                              value={line.product_id ? line.carton_packing : "—"}
                              className="w-16 px-1.5 py-1 border border-slate-200 rounded-md text-center font-mono font-semibold bg-slate-100 text-slate-600 cursor-not-allowed"
                              title={t("shipments.modalArrival.packagingLockedTooltip", "Auto-populated from Product Master (Non-editable)")}
                            />
                          </td>
                          <td className="py-2 px-3 text-right">
                            <input
                              type="number"
                              min="1"
                              disabled={!line.product_id}
                              value={line.cartons_dispatched}
                              onChange={(e) => updateTransferLine(idx, "cartons_dispatched", e.target.value)}
                              className="w-20 px-1.5 py-1 border border-slate-200 rounded-md text-right font-mono font-bold bg-white disabled:bg-slate-50"
                            />
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-bold text-indigo-700">
                            {line.dispatched_qty?.toLocaleString() || 0}
                          </td>
                          <td className="py-2 px-2 text-center">
                            {transferLines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeTransferLine(idx)}
                                className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Transfer Totals Strip */}
                <div className="bg-indigo-50/60 p-3 rounded-xl border border-indigo-100 flex items-center justify-between text-xs font-bold text-indigo-900">
                  <span>{t("shipments.modalTransfer.consignmentTotals", "Transfer Consignment Totals:")}</span>
                  <div className="flex items-center gap-4 font-mono">
                    <span>
                      {t("shipments.modalTransfer.totalCartonsLabel", "Total Cartons:")} <span className="font-black">{totalTransferCartons} ctns</span>
                    </span>
                    <span>
                      {t("shipments.modalTransfer.totalUnitsLabel", "Total Units:")} <span className="font-black">{totalTransferUnits.toLocaleString()}</span>
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">{t("shipments.modalTransfer.purposeNotes", "Transfer Purpose / Notes")}</label>
                <input
                  type="text"
                  placeholder="e.g. Handover to regional depot before 17:00"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl bg-white text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateTransferModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{t("shipments.modalTransfer.dispatchBtn", "Dispatch Transfer & Generate Paper")}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= MODAL 3: PORTRAIT TRANSFER NOTE PRINT VIEW (SCREENSHOT 1) ================= */}
      {viewTransferModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bento-card max-w-3xl w-full p-6 sm:p-8 space-y-6 my-8 print-portrait-card bg-white shadow-2xl">
            {/* Action Bar (Hidden on print) */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 no-print">
              <div className="flex items-center gap-2">
                <Printer className="w-5 h-5 text-indigo-600" />
                <span className="text-sm font-bold text-slate-900">
                  {t("shipments.modalTransfer.transferPaperTitle", "Official Transfer Note Paper (Portrait Format)")}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{t("shipments.modalTransfer.printPaperBtn", "Print Transfer Paper (Portrait)")}</span>
                </button>
                <button
                  onClick={() => exportTransferManifestToExcel(viewTransferModal)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{t("common.exportExcel", "Export Excel")}</span>
                </button>
                <button
                  onClick={() => setViewTransferModal(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* PRINTABLE DOCUMENT BODY (Exact requirements from Screenshot 1) */}
            <div className="space-y-6 text-slate-900 font-sans print:p-0">
              {/* HEADER SECTION (Screenshot 1.d) */}
              <div className="border-b-2 border-slate-800 pb-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <div className="w-14 h-14 rounded-xl bg-white border border-slate-300 p-1 shrink-0 flex items-center justify-center">
                      <img src="/Logo.PNG" alt="Amaldina Logo" className="w-full h-full object-contain" />
                    </div>
                    <div>
                      <h1 className="text-xl font-black text-slate-900 tracking-tight uppercase">
                        Amaldina Comércio Geral, Lda
                      </h1>
                      <div className="text-xs font-bold text-indigo-700 tracking-wide mt-0.5">
                        Alisons WMS Division
                      </div>
                      <div className="text-[11px] text-slate-600 mt-1 space-y-0.5">
                        <div>Rua Direita de Cacuaco, Km 9, Bairro Mulemba, Luanda, Angola</div>
                        <div>NIF: 5417088921 | Tel: +244 923 112 233 | Email: logistics@alisons.co.ao</div>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-slate-500 uppercase">{t("shipments.modalTransfer.transferPaperNum", "Transfer Paper Number")}</div>
                    <div className="text-base font-black font-mono text-indigo-700 mt-0.5">
                      {viewTransferModal.transfer_number}
                    </div>
                    <div className="text-xs font-semibold text-slate-700 mt-1">
                      Date: <span className="font-mono font-bold">{viewTransferModal.transfer_date}</span>
                    </div>
                  </div>
                </div>

                {/* Clear and bold line showing Transfer Note for destination branch */}
                <div className="mt-5 p-3 rounded-lg bg-slate-100 border-2 border-slate-900 text-center">
                  <span className="text-sm sm:text-base font-black text-slate-900 tracking-wide uppercase">
                    Transfer Note for Amaldina Comercio Geral, Lda –{" "}
                    {extractDestinationBranch(viewTransferModal.to_warehouse_name)}
                  </span>
                </div>
              </div>

              {/* Logistics Details */}
              <div className="grid grid-cols-2 gap-4 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <span className="text-slate-500 font-bold block">Source Origin:</span>
                  <span className="font-bold text-slate-900">{viewTransferModal.from_warehouse_name}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-bold block">Destination Branch:</span>
                  <span className="font-bold text-indigo-700">{viewTransferModal.to_warehouse_name}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-bold block">Carrier / Driver Name:</span>
                  <span className="font-bold text-slate-900">{viewTransferModal.driver_name}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-bold block">Vehicle Registration Plate:</span>
                  <span className="font-mono font-bold text-slate-900">{viewTransferModal.vehicle_plate}</span>
                </div>
              </div>

              {/* BODY TABLE (Exact columns from Screenshot 1.d) */}
              <div>
                <table className="w-full text-left text-xs border border-slate-400 border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-400 font-bold text-slate-900">
                      <th className="py-2.5 px-3 border-r border-slate-400 text-center w-12">Sr. no</th>
                      <th className="py-2.5 px-3 border-r border-slate-400">{t("products.cols.name", "Name of Products")}</th>
                      <th className="py-2.5 px-3 border-r border-slate-400 text-center">
                        {t("shipments.modalTransfer.cartonPacking", "Carton Packing (Qty in a Carton)")}
                      </th>
                      <th className="py-2.5 px-3 border-r border-slate-400 text-right">{t("shipments.modalTransfer.quantityCartons", "Quantity of Cartons")}</th>
                      <th className="py-2.5 px-3 text-right">{t("shipments.modalTransfer.unitsFormula", "Units (Carton Qty × Packing)")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {(viewTransferModal.items || []).map((it, idx) => (
                      <tr key={idx} className="border-b border-slate-300">
                        <td className="py-2 px-3 border-r border-slate-300 text-center font-mono font-bold text-slate-700">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-300 font-bold text-slate-900">
                          {it.product_name} <span className="text-[10px] text-slate-500 font-mono">({it.sku})</span>
                        </td>
                        <td className="py-2 px-3 border-r border-slate-300 text-center font-mono text-slate-800">
                          {it.carton_packing} units/ctn
                        </td>
                        <td className="py-2 px-3 border-r border-slate-300 text-right font-mono font-bold text-slate-900">
                          {it.cartons_dispatched} ctns
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-indigo-700">
                          {it.dispatched_qty?.toLocaleString() || 0}
                        </td>
                      </tr>
                    ))}
                    {/* Summary row */}
                    <tr className="bg-slate-100/80 font-black border-t-2 border-slate-400 text-slate-900">
                      <td colSpan="3" className="py-2.5 px-3 text-right border-r border-slate-400 uppercase">
                        Total Consignment:
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono border-r border-slate-400 text-slate-900">
                        {(viewTransferModal.total_cartons || 0).toLocaleString()} ctns
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-indigo-900">
                        {(viewTransferModal.total_units || 0).toLocaleString()} units
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Sign-off & Inspection Blocks */}
              <div className="pt-6 border-t border-slate-200 grid grid-cols-2 gap-8 text-xs">
                <div className="space-y-8">
                  <div>
                    <span className="font-bold text-slate-700 block">{t("shipments.waybill.dispatchOfficer", "Dispatched & Released By:")}</span>
                    <span className="text-[11px] text-slate-500">Warehouse Dispatcher Signature</span>
                  </div>
                  <div className="border-b border-slate-400 w-4/5 pt-4"></div>
                  <div className="text-[11px] text-slate-500">Date: ________________________</div>
                </div>

                <div className="space-y-8">
                  <div>
                    <span className="font-bold text-slate-700 block">{t("shipments.waybill.receivingSupervisor", "Received & Inspected By:")}</span>
                    <span className="text-[11px] text-slate-500">
                      {extractDestinationBranch(viewTransferModal.to_warehouse_name)} Branch Supervisor
                    </span>
                  </div>
                  <div className="border-b border-slate-400 w-4/5 pt-4"></div>
                  <div className="text-[11px] text-slate-500">Date: ________________________</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL 4: VIEW FULL ARRIVAL MANIFEST ================= */}
      {viewArrivalModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bento-card max-w-4xl w-full p-6 sm:p-8 space-y-5 my-8 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Ship className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    {t("shipments.modalArrival.manifestHeader", "Shipment Arrival Manifest")} — {viewArrivalModal.shipment_number || viewArrivalModal.arrival_number}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t("shipments.modalArrival.manifestSubtitle", "Full verification ledger with manifested cartons, received count, and shortage units.")}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => exportArrivalManifestToExcel(viewArrivalModal)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{t("common.exportExcel", "Export to Excel (.csv)")}</span>
                </button>
                <button
                  onClick={() => setViewArrivalModal(null)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Manifest Header Details */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
              <div>
                <span className="text-slate-500 font-bold block">Arrival Date:</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.received_date}</span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">Invoice Number:</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.invoice_number || "N/A"}</span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">Mode & Number:</span>
                <span className="font-mono font-bold text-indigo-700">
                  {viewArrivalModal.freight_type}: {viewArrivalModal.container_number}
                </span>
              </div>
              <div>
                <span className="text-slate-500 font-bold block">BL / AWB #:</span>
                <span className="font-mono font-bold text-slate-900">{viewArrivalModal.tracking_bl_number}</span>
              </div>
            </div>

            {/* Manifest Items Table */}
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 text-slate-700 font-bold text-[11px] uppercase">
                  <tr>
                    <th className="py-2.5 px-3">Sr</th>
                    <th className="py-2.5 px-3">{t("products.cols.name", "Product Name")}</th>
                    <th className="py-2.5 px-3 text-center">{t("products.cols.packaging", "Packaging")}</th>
                    <th className="py-2.5 px-3 text-right">{t("common.cartons", "Manifest Ctns")}</th>
                    <th className="py-2.5 px-3 text-right">{t("shipments.modalArrival.recvCtns", "Received Ctns")}</th>
                    <th className="py-2.5 px-3 text-right">{t("shipments.colsArrivals.receivedUnits", "Received Units")}</th>
                    <th className="py-2.5 px-3 text-right text-rose-600">{t("shipments.colsArrivals.shortage", "Shortage")}</th>
                    <th className="py-2.5 px-3">{t("alerts.colsExpiry.batchNo", "Batch #")}</th>
                    <th className="py-2.5 px-3">{t("alerts.colsExpiry.expiryDate", "Expiry")}</th>
                    <th className="py-2.5 px-3">{t("common.remarks", "Remarks")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(viewArrivalModal.items || []).map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50">
                      <td className="py-2 px-3 text-center font-mono text-slate-500">{idx + 1}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">
                        {it.product_name} <span className="text-[10px] text-slate-400 font-mono">({it.sku})</span>
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-slate-600">{it.packaging} / ctn</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-700">{it.total_cartons}</td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                        {it.cartons_received}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                        {it.units_received?.toLocaleString() || 0}
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {(it.shortage_units || 0) > 0 ? (
                          <span className="text-rose-600">-{it.shortage_units}</span>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700">{it.batch_number || "—"}</td>
                      <td className="py-2 px-3 font-mono text-slate-600">{it.expiry_date || "—"}</td>
                      <td className="py-2 px-3 text-slate-600">{it.remarks || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Footer Summary */}
            <div className="bg-slate-100 p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs font-bold text-slate-800">
              <div>
                Total Unloaded:{" "}
                <span className="text-emerald-700">
                  {viewArrivalModal.total_units?.toLocaleString() || 0} Units ({viewArrivalModal.total_cartons || 0} Cartons)
                </span>
              </div>
              <div>
                Net Manifest Shortage:{" "}
                <span className="text-rose-600 font-black">
                  {(viewArrivalModal.total_shortage_units || 0) > 0
                    ? `-${viewArrivalModal.total_shortage_units.toLocaleString()} Units`
                    : "0 Units"}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODAL 5: SHARED ADD PRODUCT MODAL ================= */}
      <ProductFormModal
        isOpen={showQuickAddModal}
        onClose={() => setShowQuickAddModal(false)}
        onSuccess={handleProductCreated}
      />
    </div>
  );
}
